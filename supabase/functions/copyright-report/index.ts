import { copyrightReportHandler } from '../_shared/copyright.ts';
import { createCopyrightBackend } from '../_shared/copyright-adapter.ts';

Deno.serve(async request => {
  try {
    const { backend, url } = createCopyrightBackend();
    return await copyrightReportHandler(backend, url)(request);
  } catch {
    return new Response(JSON.stringify({ error: 'Copyright intake is not configured' }), {
      status: 503, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
    });
  }
});
