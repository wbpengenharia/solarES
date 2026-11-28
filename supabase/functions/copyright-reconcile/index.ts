import { createCopyrightBackend } from '../_shared/copyright-adapter.ts';
import type { QuarantineJob } from '../_shared/copyright.ts';

// Invoke from the deployment's scheduler with its service-role credential.
Deno.serve(async request => {
  const headers = { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' };
  if (request.method !== 'POST') return new Response(null, { status: 405, headers });
  try {
    const { backend, admin, serviceKey } = createCopyrightBackend();
    if (request.headers.get('authorization') !== `Bearer ${serviceKey}`) return new Response(null, { status: 401, headers });
    const { data, error } = await admin.from('copyright_quarantines').select('*')
      .eq('status', 'pending_move').order('first_notice_id').limit(25);
    if (error) throw error;
    let secured = 0;
    for (const row of data ?? []) {
      if (await backend.secure({ ...row, quarantine_id: row.id } as QuarantineJob)) secured++;
    }
    const failed = (data?.length ?? 0) - secured;
    return new Response(JSON.stringify({ secured, failed }), { status: failed ? 503 : 200, headers });
  } catch {
    return new Response(JSON.stringify({ error: 'Recovery unavailable' }), { status: 503, headers });
  }
});
