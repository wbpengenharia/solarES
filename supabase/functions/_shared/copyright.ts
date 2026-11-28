import { parseContentReference, type ContentReference } from './content-reference.ts';

export interface FormalNotice {
  content_url: string;
  claimant_name: string;
  claimant_email: string;
  rights_holder: string;
  claimant_capacity: 'owner' | 'authorized_agent';
  work_description: string;
  infringement_description: string;
  ownership_evidence: string;
  signature: string;
  good_faith: true;
  accuracy_declaration: true;
}

export interface QuarantineJob {
  notice_id: string;
  quarantine_id: string;
  bucket_id: string;
  object_path: string;
  evidence_path: string;
  status: 'pending_move' | 'secured';
  duplicate: boolean;
}

export class IntakeError extends Error {
  constructor(public status: number, message: string) { super(message); }
}

export interface CopyrightBackend {
  authorize(request: Request, captchaToken: string | undefined): Promise<boolean>;
  receive(key: string, reference: ContentReference, notice: FormalNotice): Promise<QuarantineJob>;
  secure(job: QuarantineJob): Promise<boolean>;
}

const headers = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Access-Control-Allow-Headers': 'authorization, apikey, content-type, x-client-info, idempotency-key',
  'Cache-Control': 'no-store',
  'Content-Type': 'application/json; charset=utf-8',
};
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const limits: Record<string, [number, number]> = {
  content_url: [1, 4096], claimant_name: [2, 200], claimant_email: [3, 254],
  rights_holder: [2, 200], work_description: [10, 4000],
  infringement_description: [10, 4000], ownership_evidence: [10, 8000], signature: [2, 200],
};

export function validateNotice(body: unknown, supabaseUrl: string): {
  notice: FormalNotice; reference: ContentReference; captchaToken?: string;
} {
  if (!body || typeof body !== 'object' || Array.isArray(body)) throw new IntakeError(422, 'Expected a formal notice object');
  const input = body as Record<string, unknown>;
  const allowed = new Set([...Object.keys(limits), 'claimant_capacity', 'good_faith', 'accuracy_declaration', 'captcha_token']);
  if (Object.keys(input).some(key => !allowed.has(key))) throw new IntakeError(422, 'Unknown notice field');
  const normalized: Record<string, unknown> = {};
  for (const [name, [min, max]] of Object.entries(limits)) {
    const value = input[name];
    if (typeof value !== 'string' || value.trim().length < min || value.trim().length > max
      || /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(value)) throw new IntakeError(422, `Invalid ${name}`);
    normalized[name] = value.trim();
  }
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalized.claimant_email as string)) throw new IntakeError(422, 'Invalid claimant_email');
  if (input.claimant_capacity !== 'owner' && input.claimant_capacity !== 'authorized_agent') throw new IntakeError(422, 'Declare your capacity to represent the rights holder');
  if (input.good_faith !== true || input.accuracy_declaration !== true) throw new IntakeError(422, 'Formal declarations must be accepted');
  if (input.captcha_token !== undefined && (typeof input.captcha_token !== 'string' || input.captcha_token.length > 2048)) throw new IntakeError(422, 'Invalid captcha_token');
  let reference: ContentReference;
  try { reference = parseContentReference(normalized.content_url as string, supabaseUrl); }
  catch { throw new IntakeError(422, 'Identify an exact content URL hosted by this platform'); }
  // Do not retain signed download tokens or CAPTCHA secrets in the immutable notice.
  return { reference, captchaToken: input.captcha_token as string | undefined, notice: {
    ...normalized, content_url: reference.canonicalUrl, claimant_capacity: input.claimant_capacity,
    good_faith: true, accuracy_declaration: true,
  } as FormalNotice };
}

async function readBody(request: Request): Promise<unknown> {
  const max = 32 * 1024;
  if (Number(request.headers.get('content-length')) > max) throw new IntakeError(413, 'Notice exceeds 32 KiB');
  const reader = request.body?.getReader();
  if (!reader) throw new IntakeError(400, 'Missing JSON body');
  let length = 0;
  const chunks: Uint8Array[] = [];
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      length += value.byteLength;
      if (length > max) { await reader.cancel(); throw new IntakeError(413, 'Notice exceeds 32 KiB'); }
      chunks.push(value);
    }
  } finally { reader.releaseLock(); }
  const bytes = new Uint8Array(length);
  let offset = 0;
  for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
  try { return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes)); }
  catch { throw new IntakeError(400, 'Invalid JSON'); }
}

export function copyrightReportHandler(backend: CopyrightBackend, supabaseUrl: string) {
  return async (request: Request): Promise<Response> => {
    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers });
    const respond = (status: number, body: unknown, extra: Record<string, string> = {}) =>
      new Response(JSON.stringify(body), { status, headers: { ...headers, ...extra } });
    if (request.method !== 'POST') return respond(405, { error: 'Use POST' }, { Allow: 'POST, OPTIONS' });
    try {
      if (request.headers.get('content-type')?.split(';')[0].trim().toLowerCase() !== 'application/json') throw new IntakeError(415, 'Use application/json');
      const key = request.headers.get('idempotency-key');
      if (!key || !uuid.test(key)) throw new IntakeError(422, 'Supply a UUID Idempotency-Key');
      const { notice, reference, captchaToken } = validateNotice(await readBody(request), supabaseUrl);
      if (!await backend.authorize(request, captchaToken)) throw new IntakeError(401, 'Use a verified account or complete the CAPTCHA');
      const job = await backend.receive(key, reference, notice);
      if (!await backend.secure(job)) return respond(503, {
        notice_id: job.notice_id, status: 'pending_move',
        error: 'Notice recorded and access blocked; physical quarantine needs recovery. Retry with the same Idempotency-Key.',
      }, { 'Retry-After': '30' });
      return respond(job.duplicate ? 200 : 201, { notice_id: job.notice_id, status: 'quarantined', provisional: true });
    } catch (error) {
      if (error instanceof IntakeError) return respond(error.status, { error: error.message });
      // Never expose claimant data, JWTs or database messages in error responses/logs.
      console.error('Copyright intake failed');
      return respond(503, { error: 'Unable to complete intake. Retry with the same Idempotency-Key.' }, { 'Retry-After': '30' });
    }
  };
}
