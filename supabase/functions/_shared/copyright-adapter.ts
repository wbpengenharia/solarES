import { createClient } from 'npm:@supabase/supabase-js@2.98.0';
import { IntakeError, type CopyrightBackend, type QuarantineJob } from './copyright.ts';
import { secureQuarantine, type QuarantineStorage } from './copyright-storage.ts';

function required(name: string): string {
  const value = Deno.env.get(name);
  if (!value) throw new Error(`Missing ${name}`);
  return value;
}

export function createCopyrightBackend() {
  const url = required('SUPABASE_URL');
  const anonKey = required('SUPABASE_ANON_KEY');
  const serviceKey = required('SUPABASE_SERVICE_ROLE_KEY');
  const appealEmail = required('COPYRIGHT_APPEAL_EMAIL');
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(appealEmail)) throw new Error('Invalid appeal email');
  const admin = createClient(url, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });
  const storage: QuarantineStorage = {
    async move(bucket, source, destination) {
      const { error } = await admin.storage.from(bucket).move(source, destination, { destinationBucket: 'copyright-evidence' });
      if (error) throw error;
    },
    async finish(id) {
      const { error } = await admin.rpc('copyright_finish_quarantine', { p_quarantine_id: id });
      if (error) throw error;
    },
    async failed(id) {
      const { error } = await admin.rpc('copyright_quarantine_failed', { p_quarantine_id: id });
      if (error) throw error;
    },
  };
  const backend: CopyrightBackend = {
    async authorize(request, captchaToken) {
      if (Deno.env.get('COPYRIGHT_INTAKE_ENABLED') !== 'true') throw new IntakeError(503, 'Copyright intake is not enabled');
      const token = request.headers.get('authorization')?.match(/^Bearer (.+)$/i)?.[1];
      if (token && token !== anonKey) {
        const { data, error } = await admin.auth.getUser(token);
        if (!error && data.user?.email_confirmed_at && !data.user.is_anonymous) return true;
      }
      const secret = Deno.env.get('COPYRIGHT_TURNSTILE_SECRET');
      const hostname = Deno.env.get('COPYRIGHT_TURNSTILE_HOSTNAME');
      if (!secret || !hostname || !captchaToken) return false;
      const result = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', {
        method: 'POST', body: new URLSearchParams({ secret, response: captchaToken }),
        signal: AbortSignal.timeout(10_000),
      });
      if (!result.ok) throw new IntakeError(503, 'CAPTCHA verification unavailable');
      const verification = await result.json();
      return verification.success === true && verification.hostname === hostname && verification.action === 'copyright-report';
    },
    async receive(key, reference, notice) {
      const { data, error } = await admin.rpc('copyright_receive_notice', {
        p_request_key: key, p_bucket: reference.bucket, p_path: reference.path,
        p_notice: notice, p_appeal_email: appealEmail,
      });
      if (error?.code === 'P0002') throw new IntakeError(404, 'Content not found');
      if (error?.code === '23505') throw new IntakeError(409, 'Idempotency-Key already belongs to another notice');
      if (error) throw error;
      return data as QuarantineJob;
    },
    secure: job => secureQuarantine(job, storage),
  };
  return { backend, admin, url, serviceKey };
}
