import type { QuarantineJob } from './copyright.ts';

export interface QuarantineStorage {
  move(bucket: string, source: string, destination: string): Promise<void>;
  finish(quarantineId: string): Promise<void>;
  failed(quarantineId: string): Promise<void>;
}

/** Recovery also covers a process crash after move but before database finalization. */
export async function secureQuarantine(job: QuarantineJob, storage: QuarantineStorage): Promise<boolean> {
  if (job.status === 'secured') return true;
  try { await storage.move(job.bucket_id, job.object_path, job.evidence_path); }
  catch { /* A retry may find that the previous worker already moved the object. */ }
  try {
    // SQL checks original absence and private destination presence before committing.
    await storage.finish(job.quarantine_id);
    return true;
  } catch {
    try { await storage.failed(job.quarantine_id); }
    catch { console.error('Copyright recovery audit unavailable'); }
    return false;
  }
}
