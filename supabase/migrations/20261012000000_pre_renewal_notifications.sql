-- Backend-owned billing data. Payment webhooks must keep this projection current.
CREATE TABLE public.billing_subscriptions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  external_id text NOT NULL UNIQUE,
  customer_email text NOT NULL CHECK (customer_email ~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$'),
  customer_name text NOT NULL,
  plan_name text NOT NULL,
  amount_minor bigint NOT NULL CHECK (amount_minor >= 0 AND amount_minor <= 9007199254740991),
  currency text NOT NULL DEFAULT 'BRL' CHECK (currency ~ '^[A-Z]{3}$'),
  billing_interval text NOT NULL CHECK (billing_interval IN ('monthly', 'quarterly', 'semiannual', 'annual')),
  renews_at timestamptz NOT NULL CHECK (isfinite(renews_at)),
  timezone text NOT NULL DEFAULT 'America/Sao_Paulo',
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'paused', 'canceled', 'expired')),
  auto_renew boolean NOT NULL DEFAULT true,
  cancel_at_period_end boolean NOT NULL DEFAULT false,
  notification_channel text NOT NULL DEFAULT 'email' CHECK (notification_channel IN ('email', 'webhook')),
  cancellation_url text NOT NULL CHECK (cancellation_url ~ '^https://[^[:space:]]+$'),
  renewal_policy text NOT NULL CHECK (length(trim(renewal_policy)) > 0),
  seller_name text NOT NULL CHECK (length(trim(seller_name)) > 0),
  support_email text NOT NULL CHECK (support_email ~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$'),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE FUNCTION public.validate_billing_subscription() RETURNS trigger
LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_timezone_names WHERE name = NEW.timezone)
     OR NEW.timezone NOT LIKE '%/%' AND NEW.timezone <> 'UTC' THEN
    RAISE EXCEPTION 'timezone must be an IANA timezone name';
  END IF;
  NEW.updated_at := now();
  RETURN NEW;
END;
$$;
CREATE TRIGGER validate_billing_subscription BEFORE INSERT OR UPDATE
ON public.billing_subscriptions FOR EACH ROW EXECUTE FUNCTION public.validate_billing_subscription();

CREATE INDEX billing_subscriptions_due ON public.billing_subscriptions (renews_at)
WHERE status = 'active' AND auto_renew AND NOT cancel_at_period_end;

CREATE TABLE public.pre_renewal_notifications (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  subscription_id uuid NOT NULL REFERENCES public.billing_subscriptions(id) ON DELETE RESTRICT,
  renews_at timestamptz NOT NULL,
  channel text NOT NULL CHECK (channel IN ('email', 'webhook')),
  snapshot jsonb NOT NULL,
  -- Exact transport payload/endpoint are frozen before the first network attempt.
  delivery jsonb,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'processing', 'sent', 'canceled', 'needs_review')),
  attempts integer NOT NULL DEFAULT 0,
  next_attempt_at timestamptz NOT NULL DEFAULT now(),
  first_attempt_at timestamptz,
  lease_token uuid,
  lease_until timestamptz,
  sent_at timestamptz,
  provider_message_id text,
  last_error text,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (subscription_id, renews_at)
);
CREATE INDEX pre_renewal_notifications_pending ON public.pre_renewal_notifications (next_attempt_at)
WHERE status IN ('pending', 'processing');

ALTER TABLE public.billing_subscriptions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.pre_renewal_notifications ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.billing_subscriptions, public.pre_renewal_notifications FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.billing_subscriptions, public.pre_renewal_notifications TO service_role;

-- PostgreSQL uses the subscription's local wall clock for seven calendar days,
-- including DST changes; renews_at is always an absolute timestamptz instant.
CREATE FUNCTION public.enqueue_pre_renewal_notifications(p_now timestamptz DEFAULT now())
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE inserted integer;
BEGIN
  INSERT INTO public.pre_renewal_notifications (subscription_id, renews_at, channel, snapshot, next_attempt_at)
  SELECT s.id, s.renews_at, s.notification_channel,
    to_jsonb(s) - 'created_at' - 'updated_at', p_now
  FROM public.billing_subscriptions s
  WHERE s.status = 'active' AND s.auto_renew AND NOT s.cancel_at_period_end
    AND s.renews_at > p_now
    AND s.renews_at <= ((p_now AT TIME ZONE s.timezone) + interval '7 days') AT TIME ZONE s.timezone
  ON CONFLICT (subscription_id, renews_at) DO NOTHING;
  GET DIAGNOSTICS inserted = ROW_COUNT;
  RETURN inserted;
END;
$$;

-- Claim one at a time so no item waits behind a batch beyond its lease.
CREATE FUNCTION public.claim_pre_renewal_notification(p_now timestamptz DEFAULT now())
RETURNS SETOF public.pre_renewal_notifications
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  UPDATE public.pre_renewal_notifications n
  SET status = 'canceled', lease_token = NULL, lease_until = NULL,
      last_error = 'Subscription no longer eligible'
  WHERE n.status IN ('pending', 'processing')
    AND (n.lease_until IS NULL OR n.lease_until <= p_now)
    AND NOT EXISTS (
      SELECT 1 FROM public.billing_subscriptions s
      WHERE s.id = n.subscription_id AND s.status = 'active' AND s.auto_renew
        AND NOT s.cancel_at_period_end AND s.renews_at = n.renews_at AND s.renews_at > p_now
    );

  -- Never retry an ambiguous delivery beyond the provider's deduplication TTL.
  UPDATE public.pre_renewal_notifications n
  SET status = 'needs_review', lease_token = NULL, lease_until = NULL,
      last_error = 'Retry limit or idempotency window exhausted; reconcile delivery'
  WHERE n.status IN ('pending', 'processing')
    AND (n.lease_until IS NULL OR n.lease_until <= p_now)
    AND (n.attempts >= 8 OR n.first_attempt_at <= p_now - interval '23 hours');

  RETURN QUERY
  WITH candidate AS (
    SELECT n.id FROM public.pre_renewal_notifications n
    WHERE n.status IN ('pending', 'processing') AND n.next_attempt_at <= p_now
      AND (n.lease_until IS NULL OR n.lease_until <= p_now)
    ORDER BY n.next_attempt_at, n.id
    FOR UPDATE SKIP LOCKED LIMIT 1
  )
  UPDATE public.pre_renewal_notifications n
  SET status = 'processing', attempts = n.attempts + 1,
      first_attempt_at = coalesce(n.first_attempt_at, p_now),
      lease_token = gen_random_uuid(), lease_until = p_now + interval '2 minutes'
  FROM candidate c WHERE n.id = c.id RETURNING n.*;
END;
$$;

CREATE FUNCTION public.prepare_pre_renewal_delivery(p_id uuid, p_token uuid, p_delivery jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE result jsonb;
BEGIN
  UPDATE public.pre_renewal_notifications n SET delivery = coalesce(n.delivery, p_delivery)
  WHERE n.id = p_id AND n.lease_token = p_token AND n.status = 'processing'
    AND n.lease_until > now()
    AND EXISTS (SELECT 1 FROM public.billing_subscriptions s WHERE s.id = n.subscription_id
      AND s.status = 'active' AND s.auto_renew AND NOT s.cancel_at_period_end
      AND s.renews_at = n.renews_at AND s.renews_at > now())
  RETURNING n.delivery INTO result;
  RETURN result;
END;
$$;

CREATE FUNCTION public.finish_pre_renewal_notification(
  p_id uuid, p_token uuid, p_outcome text, p_message_id text DEFAULT NULL, p_error text DEFAULT NULL
) RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE changed integer;
BEGIN
  IF p_outcome NOT IN ('sent', 'retry', 'needs_review') THEN
    RAISE EXCEPTION 'Invalid delivery outcome';
  END IF;
  UPDATE public.pre_renewal_notifications n SET
    status = CASE WHEN p_outcome = 'retry' THEN 'pending' ELSE p_outcome END,
    sent_at = CASE WHEN p_outcome = 'sent' THEN now() ELSE n.sent_at END,
    provider_message_id = coalesce(p_message_id, n.provider_message_id),
    last_error = left(p_error, 500),
    next_attempt_at = now() + make_interval(secs => least(3600, 60 * power(2, n.attempts - 1))::integer),
    lease_token = NULL, lease_until = NULL
  WHERE n.id = p_id AND n.lease_token = p_token AND n.status = 'processing';
  GET DIAGNOSTICS changed = ROW_COUNT;
  RETURN changed = 1;
END;
$$;

REVOKE ALL ON FUNCTION public.validate_billing_subscription() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.enqueue_pre_renewal_notifications(timestamptz) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.claim_pre_renewal_notification(timestamptz) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.prepare_pre_renewal_delivery(uuid, uuid, jsonb) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.finish_pre_renewal_notification(uuid, uuid, text, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.enqueue_pre_renewal_notifications(timestamptz) TO service_role;
GRANT EXECUTE ON FUNCTION public.claim_pre_renewal_notification(timestamptz) TO service_role;
GRANT EXECUTE ON FUNCTION public.prepare_pre_renewal_delivery(uuid, uuid, jsonb) TO service_role;
GRANT EXECUTE ON FUNCTION public.finish_pre_renewal_notification(uuid, uuid, text, text, text) TO service_role;
