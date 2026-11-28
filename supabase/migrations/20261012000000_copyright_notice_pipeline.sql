-- Copyright intake is a provisional platform measure, not a finding of infringement.
-- Physical objects are moved only through the Storage API by the Edge worker.
BEGIN;

CREATE TABLE public.copyright_notices (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  request_key uuid NOT NULL UNIQUE,
  request_hash text NOT NULL,
  notice jsonb NOT NULL,
  bucket_id text NOT NULL CHECK (bucket_id IN ('documentos-clientes', 'assinaturas', 'contratos', 'assets')),
  object_path text NOT NULL,
  received_at timestamptz NOT NULL DEFAULT clock_timestamp()
);

CREATE TABLE public.copyright_quarantines (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  bucket_id text NOT NULL,
  object_path text NOT NULL,
  original_object_id uuid NOT NULL,
  uploader_id uuid,
  object_metadata jsonb NOT NULL,
  first_notice_id uuid NOT NULL REFERENCES public.copyright_notices(id),
  evidence_path text NOT NULL UNIQUE,
  status text NOT NULL DEFAULT 'pending_move' CHECK (status IN ('pending_move', 'secured')),
  secured_at timestamptz,
  attempts integer NOT NULL DEFAULT 0,
  last_error text,
  UNIQUE (bucket_id, object_path)
);

-- No foreign keys to auth.users/Storage: account/object deletion must not erase evidence.
CREATE TABLE public.copyright_audit_log (
  sequence bigint PRIMARY KEY,
  notice_id uuid NOT NULL REFERENCES public.copyright_notices(id),
  event text NOT NULL,
  occurred_at timestamptz NOT NULL,
  payload jsonb NOT NULL,
  previous_hash text NOT NULL CHECK (previous_hash ~ '^[a-f0-9]{64}$'),
  entry_hash text NOT NULL CHECK (entry_hash ~ '^[a-f0-9]{64}$')
);

ALTER TABLE public.copyright_notices ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.copyright_quarantines ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.copyright_audit_log ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.copyright_notices, public.copyright_quarantines, public.copyright_audit_log FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT ON public.copyright_notices, public.copyright_quarantines, public.copyright_audit_log TO service_role;

CREATE FUNCTION public.copyright_reject_mutation() RETURNS trigger
LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  RAISE EXCEPTION 'Copyright evidence is append-only' USING ERRCODE = '42501';
END;
$$;
CREATE TRIGGER copyright_notices_immutable BEFORE UPDATE OR DELETE OR TRUNCATE
ON public.copyright_notices FOR EACH STATEMENT EXECUTE FUNCTION public.copyright_reject_mutation();
CREATE TRIGGER copyright_audit_immutable BEFORE UPDATE OR DELETE OR TRUNCATE
ON public.copyright_audit_log FOR EACH STATEMENT EXECUTE FUNCTION public.copyright_reject_mutation();

CREATE FUNCTION public.copyright_append_event(p_notice_id uuid, p_event text, p_data jsonb)
RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' SET timezone = 'UTC' AS $$
DECLARE
  v_sequence bigint;
  v_previous text;
  v_hash text;
  v_time timestamptz := clock_timestamp();
  v_payload jsonb;
BEGIN
  -- One lock for ALL appenders and intake; concurrent notices cannot fork the chain.
  PERFORM pg_catalog.pg_advisory_xact_lock(19610, 1920);
  SELECT sequence + 1, entry_hash INTO v_sequence, v_previous
    FROM public.copyright_audit_log ORDER BY sequence DESC LIMIT 1;
  v_sequence := coalesce(v_sequence, 1);
  v_previous := coalesce(v_previous, repeat('0', 64));
  v_payload := jsonb_build_object('version', 1, 'sequence', v_sequence,
    'notice_id', p_notice_id, 'event', p_event, 'occurred_at', v_time, 'data', p_data);
  v_hash := encode(sha256(convert_to(v_previous || E'\n' || v_payload::text, 'UTF8')), 'hex');
  INSERT INTO public.copyright_audit_log VALUES
    (v_sequence, p_notice_id, p_event, v_time, v_payload, v_previous, v_hash);
  RETURN v_hash;
END;
$$;
REVOKE ALL ON FUNCTION public.copyright_append_event(uuid, text, jsonb) FROM PUBLIC, anon, authenticated, service_role;

CREATE FUNCTION public.copyright_is_quarantined(p_bucket text, p_path text)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT EXISTS (SELECT 1 FROM public.copyright_quarantines
    WHERE bucket_id = p_bucket AND object_path = p_path);
$$;
REVOKE ALL ON FUNCTION public.copyright_is_quarantined(text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.copyright_is_quarantined(text, text) TO anon, authenticated, service_role;

-- Content buckets must be private BEFORE enabling intake. Public downloads bypass RLS.
UPDATE storage.buckets SET public = false
WHERE id IN ('documentos-clientes', 'assinaturas', 'contratos', 'assets');
INSERT INTO storage.buckets (id, name, public) VALUES ('copyright-evidence', 'copyright-evidence', false)
ON CONFLICT (id) DO UPDATE SET public = false;

-- Restrictive policies intersect every existing permissive policy, including FOR ALL.
CREATE POLICY copyright_storage_read ON storage.objects AS RESTRICTIVE FOR SELECT TO anon, authenticated
USING (bucket_id <> 'copyright-evidence'
  AND NOT public.copyright_is_quarantined(bucket_id, name)
  AND (bucket_id NOT IN ('documentos-clientes', 'assinaturas', 'contratos') OR auth.role() = 'authenticated'));
CREATE POLICY copyright_storage_insert ON storage.objects AS RESTRICTIVE FOR INSERT TO anon, authenticated
WITH CHECK (bucket_id <> 'copyright-evidence' AND NOT public.copyright_is_quarantined(bucket_id, name));
CREATE POLICY copyright_storage_update ON storage.objects AS RESTRICTIVE FOR UPDATE TO anon, authenticated
USING (bucket_id <> 'copyright-evidence' AND NOT public.copyright_is_quarantined(bucket_id, name))
WITH CHECK (bucket_id <> 'copyright-evidence' AND NOT public.copyright_is_quarantined(bucket_id, name));
CREATE POLICY copyright_storage_delete ON storage.objects AS RESTRICTIVE FOR DELETE TO anon, authenticated
USING (bucket_id <> 'copyright-evidence' AND NOT public.copyright_is_quarantined(bucket_id, name));

-- Also enforce the tombstone below RLS: pre-issued signed upload tokens and
-- privileged application uploads must not recreate a blocked original path.
CREATE FUNCTION public.copyright_guard_storage_write() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF public.copyright_is_quarantined(NEW.bucket_id, NEW.name) THEN
    RAISE EXCEPTION 'Content path is quarantined' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER copyright_storage_tombstone BEFORE INSERT OR UPDATE ON storage.objects
FOR EACH ROW EXECUTE FUNCTION public.copyright_guard_storage_write();

-- Keep identifiers as canonical URLs, without expiring signatures, in CRM records.
-- URL encoding is decoded in the Edge boundary; SQL decodes percent-encoded UTF-8
-- so existing references to names containing spaces/accented characters also match.
CREATE FUNCTION public.copyright_url_is_blocked(p_url text)
RETURNS boolean LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_parts text[];
  v_encoded text;
  v_bytes bytea := ''::bytea;
  v_i integer := 1;
BEGIN
  v_parts := regexp_match(p_url, '/storage/v1/(?:object|render/image)/(?:public|sign|authenticated)/([^/]+)/([^?#]+)');
  IF v_parts IS NULL THEN RETURN false; END IF;
  v_encoded := v_parts[2];
  WHILE v_i <= length(v_encoded) LOOP
    IF substring(v_encoded, v_i, 1) = '%' THEN
      v_bytes := v_bytes || decode(substring(v_encoded, v_i + 1, 2), 'hex');
      v_i := v_i + 3;
    ELSE
      v_bytes := v_bytes || convert_to(substring(v_encoded, v_i, 1), 'UTF8');
      v_i := v_i + 1;
    END IF;
  END LOOP;
  RETURN public.copyright_is_quarantined(v_parts[1], convert_from(v_bytes, 'UTF8'));
EXCEPTION WHEN invalid_parameter_value OR character_not_in_repertoire THEN
  RETURN true; -- malformed stored reference: fail closed
END;
$$;
REVOKE ALL ON FUNCTION public.copyright_url_is_blocked(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.copyright_url_is_blocked(text) TO anon, authenticated, service_role;
CREATE POLICY copyright_documents_read ON public.documentos_cliente AS RESTRICTIVE FOR SELECT TO authenticated
USING (NOT public.copyright_url_is_blocked(url)
  AND NOT public.copyright_url_is_blocked(assinatura_cliente_url)
  AND NOT public.copyright_url_is_blocked(assinatura_tecnico_url));
CREATE POLICY copyright_templates_read ON public.templates_contrato AS RESTRICTIVE FOR SELECT TO authenticated
USING (NOT public.copyright_url_is_blocked(url));

CREATE FUNCTION public.copyright_receive_notice(
  p_request_key uuid, p_bucket text, p_path text, p_notice jsonb, p_appeal_email text
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_notice public.copyright_notices;
  v_quarantine public.copyright_quarantines;
  v_object storage.objects;
  v_hash text;
  v_uploader uuid;
  v_notification uuid;
  v_notification_payload jsonb;
BEGIN
  -- Defense in depth: privileged RPC is never available directly to reporters.
  IF p_bucket NOT IN ('documentos-clientes', 'assinaturas', 'contratos', 'assets')
    OR p_path IS NULL OR length(p_path) NOT BETWEEN 1 AND 1024
    OR p_notice IS NULL OR jsonb_typeof(p_notice) <> 'object'
    OR NOT (p_notice @> '{"good_faith":true,"accuracy_declaration":true}'::jsonb)
    OR coalesce(length(p_notice->>'claimant_name'), 0) < 2
    OR coalesce(length(p_notice->>'claimant_email'), 0) < 3
    OR coalesce(length(p_notice->>'rights_holder'), 0) < 2
    OR coalesce(length(p_notice->>'work_description'), 0) < 10
    OR coalesce(length(p_notice->>'infringement_description'), 0) < 10
    OR coalesce(length(p_notice->>'ownership_evidence'), 0) < 10
    OR coalesce(length(p_notice->>'signature'), 0) < 2
    OR p_appeal_email IS NULL OR position('@' IN p_appeal_email) < 2 THEN
    RAISE EXCEPTION 'Invalid formal notice' USING ERRCODE = '22023';
  END IF;
  PERFORM pg_catalog.pg_advisory_xact_lock(19610, 1920);
  v_hash := encode(sha256(convert_to(jsonb_build_object(
    'bucket', p_bucket, 'path', p_path, 'notice', p_notice)::text, 'UTF8')), 'hex');
  SELECT * INTO v_notice FROM public.copyright_notices WHERE request_key = p_request_key;
  IF FOUND THEN
    IF v_notice.request_hash <> v_hash THEN
      RAISE EXCEPTION 'Idempotency key already used for a different notice' USING ERRCODE = '23505';
    END IF;
    SELECT * INTO STRICT v_quarantine FROM public.copyright_quarantines
      WHERE bucket_id = p_bucket AND object_path = p_path;
    RETURN jsonb_build_object('notice_id', v_notice.id, 'quarantine_id', v_quarantine.id,
      'bucket_id', p_bucket, 'object_path', p_path, 'evidence_path', v_quarantine.evidence_path,
      'status', v_quarantine.status, 'duplicate', true);
  END IF;
  SELECT * INTO v_quarantine FROM public.copyright_quarantines
    WHERE bucket_id = p_bucket AND object_path = p_path;
  IF NOT FOUND THEN
    SELECT * INTO v_object FROM storage.objects WHERE bucket_id = p_bucket AND name = p_path FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Content not found' USING ERRCODE = 'P0002'; END IF;
    -- The uploader comes exclusively from Storage ownership; never from the request.
    SELECT id INTO v_uploader FROM auth.users WHERE id::text = coalesce(v_object.owner_id, v_object.owner::text);
  ELSE
    v_uploader := v_quarantine.uploader_id;
  END IF;
  INSERT INTO public.copyright_notices (request_key, request_hash, notice, bucket_id, object_path)
    VALUES (p_request_key, v_hash, p_notice, p_bucket, p_path) RETURNING * INTO v_notice;
  PERFORM public.copyright_append_event(v_notice.id, 'notice_received',
    jsonb_build_object('notice', p_notice, 'request_hash', v_hash, 'bucket_id', p_bucket, 'object_path', p_path));
  IF v_quarantine.id IS NULL THEN
    INSERT INTO public.copyright_quarantines (bucket_id, object_path, original_object_id,
      uploader_id, object_metadata, first_notice_id, evidence_path)
    VALUES (p_bucket, p_path, v_object.id, v_uploader, coalesce(v_object.metadata, '{}'::jsonb),
      v_notice.id, v_notice.id::text || '/' || v_object.id::text)
    RETURNING * INTO v_quarantine;
    PERFORM public.copyright_append_event(v_notice.id, 'access_blocked', to_jsonb(v_quarantine));
  END IF;
  v_notification_payload := jsonb_build_object(
    'notice_id', v_notice.id, 'quarantine_id', v_quarantine.id,
    'content_url', p_notice->>'content_url', 'claimant_name', p_notice->>'claimant_name',
    'rights_holder', p_notice->>'rights_holder', 'work_description', p_notice->>'work_description',
    'infringement_description', p_notice->>'infringement_description',
    'ownership_evidence', p_notice->>'ownership_evidence', 'received_at', v_notice.received_at,
    'appeal_email', p_appeal_email, 'legal_basis', 'Marco Civil art. 19 §2º e art. 20; Lei 9.610/98',
    'provisional', true);
  IF v_uploader IS NOT NULL THEN
    INSERT INTO public.notificacoes (user_id, titulo, mensagem, tipo, metadata)
    VALUES (v_uploader, 'Conteúdo indisponível: denúncia de direitos autorais',
      'Recebemos uma notificação formal de ' || (p_notice->>'claimant_name') ||
      ' sobre a obra: ' || (p_notice->>'work_description') || '. Motivo: ' ||
      (p_notice->>'infringement_description') || '. O conteúdo foi bloqueado provisoriamente e preservado.' ||
      ' A medida não declara que houve infração. Para contestar, apresentar licença, autoria ou uso permitido,' ||
      ' envie o protocolo ' || v_notice.id::text || ' e suas provas para ' || p_appeal_email ||
      '. Você pode exercer contraditório e ampla defesa em juízo.',
      'copyright', v_notification_payload) RETURNING id INTO v_notification;
    PERFORM public.copyright_append_event(v_notice.id, 'uploader_notified',
      jsonb_build_object('channel', 'in_app', 'user_id', v_uploader,
        'notification_id', v_notification, 'notification', v_notification_payload));
  ELSE
    -- Legacy uploads lacking ownership are still blocked; alert staff and retain the gap.
    INSERT INTO public.notificacoes (user_id, titulo, mensagem, tipo, metadata)
    SELECT u.id, 'Denúncia: identificar responsável pelo upload',
      'Conteúdo bloqueado. Identifique e comunique o uploader do protocolo ' || v_notice.id::text,
      'copyright', v_notification_payload
    FROM auth.users u WHERE public.has_role(u.id, 'admin'::public.app_role) OR public.is_master(u.id);
    PERFORM public.copyright_append_event(v_notice.id, 'uploader_contact_unavailable', v_notification_payload);
  END IF;
  RETURN jsonb_build_object('notice_id', v_notice.id, 'quarantine_id', v_quarantine.id,
    'bucket_id', p_bucket, 'object_path', p_path, 'evidence_path', v_quarantine.evidence_path,
    'status', v_quarantine.status, 'duplicate', false);
END;
$$;
REVOKE ALL ON FUNCTION public.copyright_receive_notice(uuid, text, text, jsonb, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.copyright_receive_notice(uuid, text, text, jsonb, text) TO service_role;

CREATE FUNCTION public.copyright_finish_quarantine(p_quarantine_id uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_q public.copyright_quarantines;
BEGIN
  PERFORM pg_catalog.pg_advisory_xact_lock(19610, 1920);
  SELECT * INTO STRICT v_q FROM public.copyright_quarantines WHERE id = p_quarantine_id FOR UPDATE;
  IF v_q.status = 'secured' THEN RETURN; END IF;
  IF EXISTS (SELECT 1 FROM storage.objects WHERE bucket_id = v_q.bucket_id AND name = v_q.object_path)
    OR NOT EXISTS (SELECT 1 FROM storage.objects WHERE bucket_id = 'copyright-evidence' AND name = v_q.evidence_path)
    OR EXISTS (SELECT 1 FROM storage.buckets WHERE id = 'copyright-evidence' AND public) THEN
    RAISE EXCEPTION 'Physical quarantine not verified' USING ERRCODE = '55000';
  END IF;
  UPDATE public.copyright_quarantines SET status = 'secured', secured_at = clock_timestamp(),
    attempts = attempts + 1, last_error = NULL WHERE id = v_q.id;
  PERFORM public.copyright_append_event(v_q.first_notice_id, 'evidence_secured',
    jsonb_build_object('quarantine_id', v_q.id, 'evidence_path', v_q.evidence_path));
END;
$$;
REVOKE ALL ON FUNCTION public.copyright_finish_quarantine(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.copyright_finish_quarantine(uuid) TO service_role;

CREATE FUNCTION public.copyright_quarantine_failed(p_quarantine_id uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_q public.copyright_quarantines;
BEGIN
  PERFORM pg_catalog.pg_advisory_xact_lock(19610, 1920);
  SELECT * INTO STRICT v_q FROM public.copyright_quarantines WHERE id = p_quarantine_id FOR UPDATE;
  IF v_q.status = 'secured' THEN RETURN; END IF;
  UPDATE public.copyright_quarantines SET attempts = attempts + 1,
    last_error = 'storage_move_or_verification_failed' WHERE id = v_q.id;
  PERFORM public.copyright_append_event(v_q.first_notice_id, 'evidence_move_failed',
    jsonb_build_object('quarantine_id', v_q.id, 'attempt', v_q.attempts + 1));
END;
$$;
REVOKE ALL ON FUNCTION public.copyright_quarantine_failed(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.copyright_quarantine_failed(uuid) TO service_role;

-- Verification includes chain order, sequence gaps, payload/column agreement and hashes.
CREATE FUNCTION public.copyright_verify_audit_chain()
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT NOT EXISTS (
    SELECT 1 FROM (
      SELECT *, row_number() OVER (ORDER BY sequence) AS expected_sequence,
        lag(entry_hash, 1, repeat('0', 64)) OVER (ORDER BY sequence) AS expected_previous
      FROM public.copyright_audit_log
    ) a WHERE sequence <> expected_sequence OR previous_hash <> expected_previous
      OR payload->>'sequence' <> sequence::text OR payload->>'notice_id' <> notice_id::text
      OR payload->>'event' <> event OR (payload->>'occurred_at')::timestamptz <> occurred_at
      OR entry_hash <> encode(sha256(convert_to(previous_hash || E'\n' || payload::text, 'UTF8')), 'hex')
  );
$$;
REVOKE ALL ON FUNCTION public.copyright_verify_audit_chain() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.copyright_verify_audit_chain() TO service_role;

COMMIT;
