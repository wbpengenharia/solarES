import { createClient } from 'npm:@supabase/supabase-js@2.98.0';
import { validObjectPath } from '../_shared/content-reference.ts';

// Branding was public before the migration. This anonymous, non-caching gateway
// preserves it while re-checking RLS on EVERY read; no signed URL is issued.
Deno.serve(async request => {
  const headers = { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'Access-Control-Allow-Origin': '*' };
  if (request.method !== 'GET' && request.method !== 'HEAD') return new Response(null, { status: 405, headers });
  const path = new URL(request.url).searchParams.get('path') ?? '';
  if (!validObjectPath(path)) return new Response(null, { status: 400, headers });
  const client = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_ANON_KEY')!,
    { auth: { persistSession: false, autoRefreshToken: false } });
  const { data, error } = await client.storage.from('assets').download(path);
  if (error || !data) return new Response(null, { status: 404, headers });
  // Do not render active HTML/SVG uploads in the application's origin.
  const type = /^image\/(png|jpeg|webp|gif|avif|x-icon)$/.test(data.type) ? data.type : 'application/octet-stream';
  return new Response(request.method === 'HEAD' ? null : data, { headers: { ...headers, 'Content-Type': type } });
});
