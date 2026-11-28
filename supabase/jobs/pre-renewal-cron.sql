-- Run explicitly AFTER deploying the worker and setting Supabase Vault secrets.
-- Requires pg_cron, pg_net and Supabase Vault enabled in the target project.
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM vault.decrypted_secrets WHERE name = 'pre_renewal_project_url')
     OR NOT EXISTS (SELECT 1 FROM vault.decrypted_secrets WHERE name = 'pre_renewal_job_secret') THEN
    RAISE EXCEPTION 'Configure pre_renewal_project_url and pre_renewal_job_secret in Supabase Vault first';
  END IF;
END;
$$;

-- A named schedule is replaced on reinstallation, preventing duplicate cron jobs.
SELECT cron.schedule('pre-renewal-notifications', '*/5 * * * *', $job$
  SELECT net.http_post(
    url := (SELECT decrypted_secret FROM vault.decrypted_secrets WHERE name = 'pre_renewal_project_url')
           || '/functions/v1/pre-renewal-notifications',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'Authorization', 'Bearer ' || (SELECT decrypted_secret FROM vault.decrypted_secrets WHERE name = 'pre_renewal_job_secret')
    ),
    body := '{}'::jsonb,
    timeout_milliseconds := 100000
  );
$job$);
