import { supabase, supabaseUrl } from '@/integrations/supabase/client';
import { parseContentReference } from '../../supabase/functions/_shared/content-reference';

function localReference(url: string) {
  try { return parseContentReference(url, supabaseUrl); }
  catch {
    // A malformed LOCAL Storage reference must never fall back to public fetch.
    if (url.startsWith(`${new URL(supabaseUrl).origin}/storage/`)) throw new Error('Referência de conteúdo inválida');
    return null;
  }
}

/** Preserve durable canonical URLs in the database. Read private files with RLS,
 * without minting download tokens that can outlive a copyright block. */
export async function fetchContent(url: string): Promise<Response> {
  const reference = localReference(url);
  if (!reference) return fetch(url, { cache: 'no-store' });
  const { data, error } = await supabase.storage.from(reference.bucket).download(reference.path);
  if (error || !data) throw new Error('Conteúdo indisponível');
  return new Response(data, { headers: { 'Content-Type': data.type } });
}

export function brandingUrl(url: string | null): string | null {
  if (!url) return null;
  const reference = localReference(url);
  if (reference?.bucket !== 'assets') return url;
  return `${supabaseUrl}/functions/v1/content-asset?path=${encodeURIComponent(reference.path)}`;
}

export async function resolveContentUrl(url: string): Promise<string> {
  if (!localReference(url)) return url;
  return URL.createObjectURL(await (await fetchContent(url)).blob());
}

export function releaseContentUrl(url: string) {
  if (url.startsWith('blob:')) URL.revokeObjectURL(url);
}

export async function openContent(url: string): Promise<void> {
  // Open synchronously so the browser's popup blocker doesn't reject the click.
  const popup = window.open('', '_blank');
  if (!popup) return;
  popup.opener = null;
  try {
    const resolved = await resolveContentUrl(url);
    popup.location.href = resolved;
    if (resolved !== url) setTimeout(() => releaseContentUrl(resolved), 60_000);
  } catch (error) { popup.close(); throw error; }
}

/** Print views need byte URLs, too. Release their temporary blobs on close. */
export async function resolvePrintContent(urls: string[], printWindow: Window): Promise<string[]> {
  const resolved: string[] = [];
  try {
    for (const url of urls) resolved.push(url ? await resolveContentUrl(url) : '');
  } catch (error) {
    resolved.forEach(releaseContentUrl);
    printWindow.close();
    throw error;
  }
  const cleanup = () => resolved.forEach(releaseContentUrl);
  printWindow.addEventListener('afterprint', cleanup, { once: true });
  printWindow.addEventListener('beforeunload', cleanup, { once: true });
  return resolved;
}
