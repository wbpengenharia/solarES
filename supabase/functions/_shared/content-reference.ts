export const contentBuckets = ['documentos-clientes', 'assinaturas', 'contratos', 'assets'] as const;
export type ContentBucket = typeof contentBuckets[number];
export interface ContentReference { bucket: ContentBucket; path: string; canonicalUrl: string }

export function validObjectPath(path: string): boolean {
  return path.length > 0 && path.length <= 1024 && !/[\\\x00-\x1f\x7f]/.test(path)
    && path.split('/').every(part => part !== '' && part !== '.' && part !== '..');
}

/** Resolve only this project's Storage; never fetch a reporter-controlled URL. */
export function parseContentReference(input: string, supabaseUrl: string): ContentReference {
  const base = new URL(supabaseUrl);
  const url = new URL(input);
  if (url.origin !== base.origin || url.username || url.password || url.hash
    || !['http:', 'https:'].includes(url.protocol)) throw new Error('Unsupported content URL');
  const match = url.pathname.match(/^\/storage\/v1\/(?:object|render\/image)\/(?:public|authenticated|sign)\/([^/]+)\/(.+)$/);
  if (!match) throw new Error('Expected a local Storage object URL');
  const bucket = decodeURIComponent(match[1]) as ContentBucket;
  const path = decodeURIComponent(match[2]);
  // Reject traversal before URL normalizes raw dot segments, too.
  if (!contentBuckets.includes(bucket) || !validObjectPath(path)
    || /\/(?:\.|%2e){1,2}(?:\/|%2f|$)/i.test(input)) throw new Error('Unsupported content path');
  return { bucket, path, canonicalUrl: `${base.origin}/storage/v1/object/public/${bucket}/${path.split('/').map(encodeURIComponent).join('/')}` };
}
