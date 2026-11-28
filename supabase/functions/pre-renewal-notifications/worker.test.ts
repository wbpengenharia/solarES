import { describe, expect, it, vi } from 'vitest';
import { buildDelivery, createHandler, notificationContent, runWorker, type Notification, type RpcClient, type WorkerConfig } from './worker';

const config: WorkerConfig = {
  jobSecret: 'a'.repeat(40), resendApiKey: 'test-key', emailFrom: 'CRM <billing@example.com>',
  webhookUrl: 'https://receiver.example.com/renewal', webhookSecret: 'webhook-test-secret',
};
const notice = (): Notification => ({
  id: 'event-1', channel: 'email', lease_token: 'token-1', first_attempt_at: new Date().toISOString(), delivery: null,
  snapshot: {
    id: 'sub-1', external_id: 'provider-sub-1', customer_email: 'customer@example.com', customer_name: 'Luca',
    plan_name: 'CRM Pro', amount_minor: 12990, currency: 'BRL', billing_interval: 'monthly',
    renews_at: '2026-10-19T01:00:00Z', timezone: 'America/Sao_Paulo',
    cancellation_url: 'https://crm.example.com/billing', renewal_policy: 'Renovação automática mensal. Cancele antes da cobrança.',
    seller_name: 'CRM Ltda.', support_email: 'support@example.com',
  },
});

function fakeDb(items: Notification[] = [notice()]) {
  const deliveries = new Map<string, unknown>();
  
  // Mock the Supabase client interface
  const supabaseClient = {
    // Mock the rpc method
    rpc: vi.fn(async (name: string, args?: Record<string, unknown>) => {
      if (name === 'enqueue_pre_renewal_notifications') return { data: items.length, error: null };
      if (name === 'claim_pre_renewal_notification') return { data: items.length ? [items.shift()] : [], error: null };
      if (name === 'prepare_pre_renewal_delivery') {
        const id = String(args?.p_id);
        if (!deliveries.has(id)) deliveries.set(id, args?.p_delivery);
        return { data: deliveries.get(id), error: null };
      }
      // Mock the configuracoes query for company data
      if (name === 'from' && args && args === 'configuracoes') {
        // Return a mock query builder that supports chaining
        const maybeSingleResult = {
          data: {
            nome_empresa: 'Solar Service',
            company_cnpj: '00.000.000/0000-00',
            company_address: 'Rua Exemplo, 123, Bairro, Cidade/Estado - CEP'
          },
          error: null
        };
        return {
          select: vi.fn().mockReturnThis(),
          maybeSingle: vi.fn().mockResolvedValue(maybeSingleResult)
        };
      }
      if (['finish_pre_renewal_notification'].includes(name)) {
        return { data: true, error: null };
      }
      return { data: true, error: null };
    }),
    // Mock the from method for direct queries
    from: vi.fn((tableName: string) => {
      if (tableName === 'configuracoes') {
        // Return a mock query builder
        const maybeSingleResult = {
          data: {
            nome_empresa: 'Solar Service',
            company_cnpj: '00.000.000/0000-00',
            company_address: 'Rua Exemplo, 123, Bairro, Cidade/Estado - CEP'
          },
          error: null
        };
        return {
          select: vi.fn().mockReturnThis(),
          maybeSingle: vi.fn().mockResolvedValue(maybeSingleResult)
        };
      }
      // For other tables, return a basic mock
      return {
        select: vi.fn().mockReturnThis(),
        maybeSingle: vi.fn().mockResolvedValue({ data: null, error: null })
      };
    })
  };
  
  return supabaseClient;
}

describe('pre-renewal worker', () => {
  it('renders the renewal in the customer timezone with price, periodicity and cancellation details', () => {
    const content = notificationContent(notice().snapshot);
    expect(content.localRenewal).toContain('18 de outubro de 2026');
    expect(content.localRenewal).toContain('22:00');
    expect(content.text).toContain('129,90');
    expect(content.text).toContain('mensal');
    expect(content.text).toContain('America/Sao_Paulo');
    expect(content.text).toContain('https://crm.example.com/billing');
    expect(content.text).toContain('support@example.com');
  });

  it('uses each currency minor unit and rejects host-dependent timestamps', () => {
    expect(notificationContent({ ...notice().snapshot, currency: 'JPY', amount_minor: 129 }).amount).toContain('129');
    expect(() => notificationContent({ ...notice().snapshot, renews_at: '2026-10-19' })).toThrow('absolute timestamp');
    expect(() => notificationContent({ ...notice().snapshot, timezone: 'Invalid/Zone' })).toThrow();
  });

  it('does not claim or send without exact cron credentials', async () => {
    const factory = vi.fn(() => fakeDb());
    const sender = vi.fn();
    const handler = createHandler(factory, config, sender);
    for (const token of ['', 'Bearer user-jwt', `Bearer ${config.jobSecret}x`]) {
      expect((await handler(new Request('https://worker.example.com', { method: 'POST', headers: { Authorization: token } }))).status).toBe(401);
    }
    expect((await handler(new Request('https://worker.example.com'))).status).toBe(405);
    expect(factory).not.toHaveBeenCalled();
    expect(sender).not.toHaveBeenCalled();
  });

  it('fails closed when the job secret is missing or too short', async () => {
    const factory = vi.fn(() => fakeDb());
    const handler = createHandler(factory, { jobSecret: 'short' });
    expect((await handler(new Request('https://worker.example.com', { method: 'POST' }))).status).toBe(503);
    expect(factory).not.toHaveBeenCalled();
  });

  it('acknowledges an email only after the provider returns a message id', async () => {
    const db = fakeDb();
    const sender = vi.fn<typeof fetch>().mockResolvedValue(new Response('{"id":"email-1"}', { status: 200 }));
    const handler = createHandler(() => db, config, sender);
    const response = await handler(new Request('https://worker.example.com', { method: 'POST', headers: { Authorization: `Bearer ${config.jobSecret}` } }));
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ sent: 1 });
    expect(sender.mock.calls[0][0]).toBe('https://api.resend.com/emails');
    expect(sender.mock.calls[0][1]).toMatchObject({ redirect: 'error', headers: { 'Idempotency-Key': 'pre-renewal/event-1' } });
    expect(db.rpc).toHaveBeenCalledWith('finish_pre_renewal_notification', expect.objectContaining({ p_outcome: 'sent', p_message_id: 'email-1' }));
  });

  it('reuses identical payload and key after an ambiguous network failure', async () => {
    const first = notice(), second = notice();
    second.lease_token = 'token-2';
    second.snapshot.amount_minor = 99999;
    const db = fakeDb([first, second]);
    const sender = vi.fn<typeof fetch>().mockRejectedValueOnce(new Error('Timeout')).mockResolvedValueOnce(new Response('{"id":"email-1"}'));
    const result = await runWorker(db, config, sender);
    expect(result).toMatchObject({ retry: 1, sent: 1 });
    expect(sender.mock.calls[0][1]?.body).toBe(sender.mock.calls[1][1]?.body);
    expect(sender.mock.calls[0][1]?.headers).toEqual(sender.mock.calls[1][1]?.headers);
  });

  it.each([408, 429, 500, 503])('retries HTTP %s', async (status) => {
    expect(await runWorker(fakeDb(), config, vi.fn(async () => new Response('', { status })))).toMatchObject({ retry: 1, sent: 0 });
  });

  it.each([400, 401, 403, 409, 422])('requires review after HTTP %s', async (status) => {
    expect(await runWorker(fakeDb(), config, vi.fn(async () => new Response('', { status })))).toMatchObject({ needs_review: 1, sent: 0 });
  });

  it('retries an ambiguous email acknowledgement', async () => {
    expect(await runWorker(fakeDb(), config, vi.fn(async () => new Response('{}')))).toMatchObject({ retry: 1, sent: 0 });
  });

  it('stops delivery after the safe provider idempotency window', async () => {
    const n = notice(); n.first_attempt_at = new Date(Date.now() - 23 * 3600_000).toISOString();
    const sender = vi.fn();
    expect(await runWorker(fakeDb([n]), config, sender)).toMatchObject({ needs_review: 1 });
    expect(sender).not.toHaveBeenCalled();
  });

  it('skips external delivery after losing its lease or cancellation', async () => {
    const db = fakeDb();
    const original = db.rpc.getMockImplementation()!;
    db.rpc.mockImplementation(async (name, args) => name === 'prepare_pre_renewal_delivery' ? { data: null, error: null } : original(name, args));
    const sender = vi.fn();
    expect(await runWorker(db, config, sender)).toMatchObject({ skipped: 1 });
    expect(sender).not.toHaveBeenCalled();
  });

  it('does not swallow a database acknowledgement failure after a successful send', async () => {
    const db = fakeDb();
    const original = db.rpc.getMockImplementation()!;
    db.rpc.mockImplementation(async (name, args) => name === 'finish_pre_renewal_notification' ? { data: null, error: 'database down' } : original(name, args));
    const sender = vi.fn(async () => new Response('{"id":"email-1"}'));
    await expect(runWorker(db as RpcClient, config, sender)).rejects.toThrow('Database operation failed');
    expect(sender).toHaveBeenCalledTimes(1);
  });

  it('delivers a stable webhook event with an authenticated receiver contract', async () => {
    const n = notice(); n.channel = 'webhook';
    const sender = vi.fn<typeof fetch>().mockResolvedValue(new Response(null, { status: 204 }));
    expect(await runWorker(fakeDb([n]), config, sender)).toMatchObject({ sent: 1 });
    expect(sender.mock.calls[0][0]).toBe(config.webhookUrl);
    const init = sender.mock.calls[0][1]!;
    expect(init.headers).toMatchObject({ Authorization: `Bearer ${config.webhookSecret}`, 'Idempotency-Key': 'pre-renewal/event-1' });
    expect(JSON.parse(String(init.body))).toMatchObject({ id: n.id, type: 'subscription.pre_renewal', data: { timezone: 'America/Sao_Paulo', amount_minor: 12990 } });
  });

  it('rejects unsafe webhook endpoints and missing transport configuration', () => {
    const n = notice(); n.channel = 'webhook';
    expect(() => buildDelivery(n, { ...config, webhookUrl: 'http://localhost/hook' })).toThrow('HTTPS');
    expect(() => buildDelivery(n, { ...config, webhookUrl: 'https://user:pass@example.com/hook' })).toThrow('HTTPS');
    expect(() => buildDelivery(notice(), { jobSecret: config.jobSecret })).toThrow('not configured');
  });

  it('does not send anything when the outbox is empty', async () => {
    const sender = vi.fn();
    expect(await runWorker(fakeDb([]), config, sender)).toMatchObject({ claimed: 0, sent: 0 });
    expect(sender).not.toHaveBeenCalled();
  });
});
