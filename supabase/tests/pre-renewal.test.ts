import { readFileSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

// Execute the actual migration in PostgreSQL/WASM, including RLS and PL/pgSQL.
// Hosted pg_cron/pg_net deployment is separately validated on the target project.
describe('pre-renewal PostgreSQL outbox', () => {
  let db: PGlite;
  const now = '2026-10-12T12:00:00Z';
  const insert = async (overrides: Record<string, unknown> = {}) => {
    const values = {
      external_id: crypto.randomUUID(), customer_email: 'customer@example.com', customer_name: 'Luca',
      plan_name: 'Pro', amount_minor: 12990, billing_interval: 'monthly', renews_at: '2026-10-19T12:00:00Z',
      timezone: 'America/Sao_Paulo', cancellation_url: 'https://crm.example.com/billing',
      renewal_policy: 'Renovação mensal automática; cancele antes da próxima cobrança.',
      seller_name: 'CRM Ltda.', support_email: 'support@example.com', ...overrides,
    };
    const keys = Object.keys(values);
    const result = await db.query<{ id: string }>(
      `INSERT INTO public.billing_subscriptions (${keys.join(',')}) VALUES (${keys.map((_, i) => `$${i + 1}`).join(',')}) RETURNING id`,
      Object.values(values),
    );
    return result.rows[0].id;
  };
  const enqueue = async (at = now) => (await db.query<{ count: number }>(
    'SELECT public.enqueue_pre_renewal_notifications($1) AS count', [at],
  )).rows[0].count;
  const claim = async (at = now) => (await db.query<{ id: string; lease_token: string; status: string; attempts: number; first_attempt_at: Date }>(
    'SELECT * FROM public.claim_pre_renewal_notification($1)', [at],
  )).rows;
  const status = async () => (await db.query<{ status: string }>('SELECT status FROM public.pre_renewal_notifications ORDER BY created_at')).rows.map((r) => r.status);

  beforeAll(async () => {
    db = new PGlite();
    await db.exec('CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role BYPASSRLS;');
    await db.exec(readFileSync(new URL('../migrations/20261012000000_pre_renewal_notifications.sql', import.meta.url), 'utf8'));
  }, 30_000);
  beforeEach(async () => { await db.exec('TRUNCATE public.pre_renewal_notifications, public.billing_subscriptions'); });
  afterAll(async () => { await db?.close(); });

  it('includes exactly the next seven days and excludes due-now, overdue, inactive and opted-out subscriptions', async () => {
    await insert(); // Inclusive upper boundary.
    await insert({ renews_at: '2026-10-12T12:00:01Z' });
    await insert({ renews_at: '2026-10-12T12:00:00Z' });
    await insert({ renews_at: '2026-10-11T12:00:00Z' });
    await insert({ renews_at: '2026-10-19T12:00:01Z' });
    for (const s of ['paused', 'canceled', 'expired']) await insert({ status: s });
    await insert({ auto_renew: false });
    await insert({ cancel_at_period_end: true });
    expect(await enqueue()).toBe(2);
  });

  it('uses calendar days in the IANA timezone across spring-forward and fall-back', async () => {
    await insert({ timezone: 'America/New_York', renews_at: '2026-03-09T13:00:00Z' });
    await insert({ timezone: 'America/New_York', renews_at: '2026-03-09T13:00:01Z' });
    expect(await enqueue('2026-03-02T14:00:00Z')).toBe(1); // 167 hours = seven local days.
    await db.exec('TRUNCATE public.pre_renewal_notifications, public.billing_subscriptions');
    await insert({ timezone: 'America/New_York', renews_at: '2026-11-02T14:00:00Z' });
    await insert({ timezone: 'America/New_York', renews_at: '2026-11-02T14:00:01Z' });
    expect(await enqueue('2026-10-26T13:00:00Z')).toBe(1); // 169 hours = seven local days.
  });

  it('is unaffected by the database session timezone and handles leap-day/month transitions', async () => {
    await insert({ timezone: 'Pacific/Auckland', renews_at: '2028-03-05T12:00:00Z' });
    await db.exec("SET TIME ZONE 'Pacific/Honolulu'");
    expect(await enqueue('2028-02-27T12:00:00Z')).toBe(1);
    await db.exec("SET TIME ZONE 'Asia/Tokyo'");
    expect(await enqueue('2028-02-27T12:00:00Z')).toBe(0);
    await db.exec("SET TIME ZONE 'UTC'");
  });

  it('deduplicates overlapping enqueue runs and creates a new event for the next cycle', async () => {
    const id = await insert();
    expect(await Promise.all([enqueue(), enqueue(), enqueue()])).toEqual([1, 0, 0]);
    await db.query("UPDATE public.billing_subscriptions SET renews_at = '2026-11-19T12:00:00Z' WHERE id = $1", [id]);
    expect(await enqueue('2026-11-12T12:00:00Z')).toBe(1);
    expect(await status()).toHaveLength(2);
  });

  it('prevents two workers from claiming the same unexpired lease and recovers a crashed worker', async () => {
    await insert(); await enqueue();
    const runs = await Promise.all([claim(), claim()]);
    expect(runs.map((r) => r.length)).toEqual([1, 0]);
    const first = runs[0][0];
    expect(await claim('2026-10-12T12:01:59Z')).toEqual([]);
    const [retry] = await claim('2026-10-12T12:02:00Z');
    expect(retry.id).toBe(first.id);
    expect(retry.lease_token).not.toBe(first.lease_token);
    expect(retry.attempts).toBe(2);
    const stale = await db.query<{ finished: boolean }>(
      "SELECT public.finish_pre_renewal_notification($1, $2, 'sent') AS finished", [first.id, first.lease_token],
    );
    expect(stale.rows[0].finished).toBe(false);
  });

  it('never claims a sent notification again', async () => {
    await insert(); await enqueue();
    const [n] = await claim();
    await db.query("SELECT public.finish_pre_renewal_notification($1, $2, 'sent', 'provider-id')", [n.id, n.lease_token]);
    expect(await enqueue()).toBe(0);
    expect(await claim('2026-10-12T15:00:00Z')).toEqual([]);
    expect(await status()).toEqual(['sent']);
  });

  it.each([{ status: 'canceled' }, { auto_renew: false }, { cancel_at_period_end: true }, { renews_at: '2026-11-19T12:00:00Z' }])(
    'cancels queued notices when the authoritative subscription changes: %s', async (change) => {
      const id = await insert(); await enqueue();
      const key = Object.keys(change)[0];
      await db.query(`UPDATE public.billing_subscriptions SET ${key} = $1 WHERE id = $2`, [Object.values(change)[0], id]);
      expect(await claim()).toEqual([]);
      expect(await status()).toEqual(['canceled']);
    },
  );

  it('cancels an expired renewal even if retry was pending', async () => {
    await insert(); await enqueue();
    expect(await claim('2026-10-19T12:00:00Z')).toEqual([]);
    expect(await status()).toEqual(['canceled']);
  });

  it('backs off failed attempts instead of immediately reclaiming them', async () => {
    const current = new Date().toISOString();
    await insert({ renews_at: new Date(Date.now() + 86400_000).toISOString() });
    await enqueue(current);
    const [n] = await claim(current);
    await db.query("SELECT public.finish_pre_renewal_notification($1, $2, 'retry', NULL, 'Transport HTTP 503')", [n.id, n.lease_token]);
    expect(await claim(current)).toEqual([]);
    expect(await claim(new Date(Date.now() + 61_000).toISOString())).toHaveLength(1);
  });

  it.each(['window', 'attempts'])('requires review when the %s retry bound is exhausted', async (bound) => {
    await insert(); await enqueue();
    await claim();
    if (bound === 'attempts') await db.exec('UPDATE public.pre_renewal_notifications SET attempts = 8');
    expect(await claim(bound === 'window' ? '2026-10-13T11:00:00Z' : '2026-10-12T12:02:00Z')).toEqual([]);
    expect(await status()).toEqual(['needs_review']);
  });

  it('freezes the transport body and refuses prepare after cancellation or lease loss', async () => {
    const current = new Date().toISOString();
    const id = await insert({ renews_at: new Date(Date.now() + 86400_000).toISOString() });
    await enqueue(current);
    const [n] = await claim(current);
    const prepare = async (token: string, payload: unknown) => (await db.query<{ delivery: unknown }>(
      'SELECT public.prepare_pre_renewal_delivery($1, $2, $3) AS delivery', [n.id, token, JSON.stringify(payload)],
    )).rows[0].delivery;
    expect(await prepare(n.lease_token, { body: 'original' })).toEqual({ body: 'original' });
    expect(await prepare(n.lease_token, { body: 'changed' })).toEqual({ body: 'original' });
    expect(await prepare(crypto.randomUUID(), { body: 'wrong-token' })).toBeNull();
    await db.query("UPDATE public.billing_subscriptions SET status = 'canceled' WHERE id = $1", [id]);
    expect(await prepare(n.lease_token, { body: 'canceled' })).toBeNull();
  });

  it('rejects invalid timezone names and invalid amounts', async () => {
    await expect(insert({ timezone: 'Invalid/Zone' })).rejects.toThrow('IANA');
    await expect(insert({ timezone: 'EST' })).rejects.toThrow('IANA');
    await expect(insert({ amount_minor: -1 })).rejects.toThrow();
  });

  it('denies browser roles table access and queue RPC execution', async () => {
    for (const role of ['anon', 'authenticated']) {
      await db.exec(`SET ROLE ${role}`);
      await expect(db.query('SELECT * FROM public.billing_subscriptions')).rejects.toThrow('permission denied');
      await expect(db.query('SELECT public.enqueue_pre_renewal_notifications()')).rejects.toThrow('permission denied');
      await expect(db.query('SELECT public.claim_pre_renewal_notification()')).rejects.toThrow('permission denied');
      await db.exec('RESET ROLE');
    }
    await insert();
    await db.exec('SET ROLE service_role');
    expect(await enqueue()).toBe(1);
    expect(await claim()).toHaveLength(1);
    await db.exec('RESET ROLE');
  });
});
