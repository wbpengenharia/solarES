import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.98.0';
import { createHandler } from './worker.ts';

Deno.serve(createHandler(
  () => createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, {
    auth: { autoRefreshToken: false, persistSession: false },
  }),
  {
    jobSecret: Deno.env.get('PRE_RENEWAL_JOB_SECRET') ?? '',
    resendApiKey: Deno.env.get('RESEND_API_KEY'),
    emailFrom: Deno.env.get('PRE_RENEWAL_EMAIL_FROM'),
    webhookUrl: Deno.env.get('PRE_RENEWAL_WEBHOOK_URL'),
    webhookSecret: Deno.env.get('PRE_RENEWAL_WEBHOOK_SECRET'),
  },
));
