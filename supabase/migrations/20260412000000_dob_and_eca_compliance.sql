-- Migration: 20260412000000_dob_and_eca_compliance.sql
-- Compliance with ECA Digital and LGPD Art. 14 (Protection of Minors and Date of Birth validation)

-- 1. Extend profiles table with DOB, age and minor self-declaration fields
ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS data_nascimento date;
ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS idade integer;
ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS autodeclaracao_menor boolean DEFAULT false;

-- 2. Update handle_new_user trigger function to ingest and persist ECA & LGPD Art. 14 metadata
CREATE OR REPLACE FUNCTION public.handle_new_user()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  user_count integer;
  assigned_role app_role;
  raw_dob text;
  birth_date date;
  user_age integer;
  is_minor_decl boolean;
BEGIN
  -- Extract DOB from metadata
  raw_dob := NEW.raw_user_meta_data->>'data_nascimento';
  IF raw_dob IS NOT NULL AND raw_dob ~ '^\d{4}-\d{2}-\d{2}$' THEN
    BEGIN
      birth_date := raw_dob::date;
      -- Deterministic age calculation: age in completed years
      user_age := DATE_PART('year', AGE(CURRENT_DATE, birth_date))::integer;
    EXCEPTION WHEN OTHERS THEN
      birth_date := NULL;
      user_age := NULL;
    END;
  END IF;

  is_minor_decl := COALESCE((NEW.raw_user_meta_data->>'autodeclaracao_menor')::boolean, false);

  -- Create profile with legal compliance metadata
  INSERT INTO public.profiles (id, nome, email, data_nascimento, idade, autodeclaracao_menor)
  VALUES (
    NEW.id,
    COALESCE(NEW.raw_user_meta_data->>'nome', ''),
    NEW.email,
    birth_date,
    user_age,
    is_minor_decl
  );
  
  -- Determine role: first user is master, rest are viewer (pending assignment)
  SELECT COUNT(*) INTO user_count FROM public.profiles;
  IF user_count <= 1 THEN
    assigned_role := 'master';
  ELSE
    assigned_role := 'viewer';
  END IF;
  
  INSERT INTO public.user_roles (user_id, role) VALUES (NEW.id, assigned_role);
  
  -- Auto-create vendedor entry linked to user
  INSERT INTO public.vendedores (nome, email, user_id)
  VALUES (
    COALESCE(NEW.raw_user_meta_data->>'nome', NEW.email),
    NEW.email,
    NEW.id
  );
  
  RETURN NEW;
END;
$function$;
