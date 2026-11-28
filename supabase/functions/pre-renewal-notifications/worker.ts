export interface SubscriptionSnapshot {
  id: string;
  external_id: string;
  customer_email: string;
  customer_name: string;
  plan_name: string;
  amount_minor: number;
  currency: string;
  billing_interval: 'monthly' | 'quarterly' | 'semiannual' | 'annual';
  renews_at: string;
  timezone: string;
  cancellation_url: string;
  renewal_policy: string;
  seller_name: string;
  support_email: string;
}

export interface Notification {
  id: string;
  channel: 'email' | 'webhook';
  lease_token: string;
  first_attempt_at: string;
  snapshot: SubscriptionSnapshot;
  delivery: Delivery | null;
}

export interface Delivery {
  url: string;
  body: Record<string, unknown>;
}

export interface RpcClient {
  rpc(name: string, args?: Record<string, unknown>): PromiseLike<{
    data: unknown;
    error: unknown;
  }>;
}

export interface WorkerConfig {
  jobSecret: string;
  resendApiKey?: string;
  emailFrom?: string;
  webhookUrl?: string;
  webhookSecret?: string;
  companyName?: string;
  companyCNPJ?: string | null;
  companyAddress?: string | null;
}

const intervals = { monthly: 'mensal', quarterly: 'trimestral', semiannual: 'semestral', annual: 'anual' };

export function notificationContent(s: SubscriptionSnapshot, companyName: string, companyCNPJ: string | null, companyAddress: string | null) {
  // All billing instants must include an offset. Never interpret dates in the host timezone.
  if (!/(Z|[+-]\d{2}:\d{2})$/.test(s.renews_at) || !Number.isFinite(Date.parse(s.renews_at))) {
    throw new Error('Renewal must be an absolute timestamp');
  }
  const formatter = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: s.currency });
  const decimals = formatter.resolvedOptions().maximumFractionDigits;
  const amount = formatter.format(s.amount_minor / 10 ** decimals);
  const localRenewal = new Intl.DateTimeFormat('pt-BR', {
    timeZone: s.timezone, dateStyle: 'long', timeStyle: 'short',
  }).format(new Date(s.renews_at));
  const subject = `Aviso de renovação: ${s.plan_name}`;
  const textLines = [
    `Olá, ${s.customer_name}.`,
    `Sua assinatura ${s.plan_name}, de ${s.seller_name}, tem renovação automática prevista para ${localRenewal} (${s.timezone}).`,
    `Valor da próxima cobrança: ${amount} (${s.currency}). Periodicidade: ${intervals[s.billing_interval]}.`,
    `Política de renovação: ${s.renewal_policy}`,
    `Para gerenciar ou cancelar antes da próxima cobrança: ${s.cancellation_url}`,
    `Dúvidas e atendimento: ${s.support_email}.`,
    'Este é um aviso transacional sobre sua assinatura.',
    '',
    `Você recebeu este e-mail porque está cadastrado em ${companyName}.`,
    companyCNPJ ? `CNPJ: ${companyCNPJ}` : '',
    companyAddress ? `Endereço: ${companyAddress}` : '',
    '',
    'Se não deseja mais receber estes e-mails, pode cancelar a inscrição a qualquer momento:',
    s.cancellation_url
  ];
  // Filter out empty lines
  const text = textLines.filter(line => line !== '').join('\n\n');
  return { subject, text, localRenewal, amount };
}

function httpsUrl(value: string): string {
  const url = new URL(value);
  if (url.protocol !== 'https:' || url.username || url.password) throw new Error('HTTPS URL required');
  return url.href;
}

export function buildDelivery(n: Notification, config: WorkerConfig): Delivery {
  const content = notificationContent(n.snapshot, config.companyName ?? 'Solar Service', config.companyCNPJ ?? null, config.companyAddress ?? null);
  if (n.channel === 'email') {
    if (!config.resendApiKey || !config.emailFrom) throw new Error('Email transport is not configured');
    return {
      url: 'https://api.resend.com/emails',
      body: { from: config.emailFrom, to: [n.snapshot.customer_email], subject: content.subject, text: content.text },
    };
  }
  if (!config.webhookUrl || !config.webhookSecret) throw new Error('Webhook transport is not configured');
  return {
    url: httpsUrl(config.webhookUrl),
    body: {
      id: n.id,
      type: 'subscription.pre_renewal',
      data: {
        subscription_id: n.snapshot.id,
        external_id: n.snapshot.external_id,
        customer_email: n.snapshot.customer_email,
        renews_at: n.snapshot.renews_at,
        timezone: n.snapshot.timezone,
        plan_name: n.snapshot.plan_name,
        amount_minor: n.snapshot.amount_minor,
        currency: n.snapshot.currency,
        billing_interval: n.snapshot.billing_interval,
        cancellation_url: n.snapshot.cancellation_url,
        renewal_policy: n.snapshot.renewal_policy,
        ...content,
      },
    },
  };
}

async function rpc<T>(db: RpcClient, name: string, args?: Record<string, unknown>): Promise<T> {
  const { data, error } = await db.rpc(name, args);
  if (error) throw new Error(`Database operation failed: ${name}`);
  return data as T;
}

export async function runWorker(db: RpcClient, config: WorkerConfig, fetcher: typeof fetch = fetch) {
  const enqueued = await rpc<number>(db, 'enqueue_pre_renewal_notifications');
  const result = { enqueued, claimed: 0, sent: 0, retry: 0, needs_review: 0, skipped: 0 };
  const deadline = Date.now() + 85_000;
  for (let i = 0; i < 8 && Date.now() < deadline; i++) {
    const [n] = await rpc<Notification[]>(db, 'claim_pre_renewal_notification');
    if (!n) break;
    result.claimed++;
    let outcome: 'sent' | 'retry' | 'needs_review' = 'needs_review';
    let messageId: string | null = null;
    let error: string | null = null;
    let delivery: Delivery;
    try {
      // Freeze the exact payload for provider idempotency even across config changes/restarts.
      const candidate = n.delivery ?? buildDelivery(n, config);
      const prepared = await rpc<Delivery | null>(db, 'prepare_pre_renewal_delivery', {
        p_id: n.id, p_token: n.lease_token, p_delivery: candidate,
      });
      if (!prepared) {
        result.skipped++;
        continue; // Lost lease or subscription canceled: no external request.
      }
      delivery = prepared;
      // Secrets are never stored in the outbox. Endpoint changes require reconciliation.
      if (n.channel === 'email') {
        if (!config.resendApiKey || delivery.url !== 'https://api.resend.com/emails') {
          throw new Error('Email transport configuration changed');
        }
      } else if (!config.webhookSecret || !config.webhookUrl || delivery.url !== httpsUrl(config.webhookUrl)) {
        throw new Error('Webhook transport configuration changed');
      }
      if (Date.now() - Date.parse(n.first_attempt_at) >= 23 * 60 * 60 * 1000) {
        throw new Error('Idempotency window exhausted; reconcile delivery');
      }
    } catch (e) {
      // Database failures must stop the invocation; never disguise lost state as transport errors.
      if (e instanceof Error && e.message.startsWith('Database operation failed:')) throw e;
      error = e instanceof Error ? e.message : 'Invalid delivery configuration';
      await rpc<boolean>(db, 'finish_pre_renewal_notification', {
        p_id: n.id, p_token: n.lease_token, p_outcome: outcome, p_error: error,
      }).then((finished) => { if (!finished) throw new Error('Notification lease lost'); });
      result.needs_review++;
      continue;
    }

    try {
      const response = await fetcher(delivery.url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Idempotency-Key': `pre-renewal/${n.id}`,
          Authorization: `Bearer ${n.channel === 'email' ? config.resendApiKey : config.webhookSecret}`,
        },
        body: JSON.stringify(delivery.body),
        redirect: 'error',
        signal: AbortSignal.timeout(10_000),
      });
      if (response.ok) {
        if (n.channel === 'email') {
          const body: unknown = await response.json();
          if (!body || typeof body !== 'object' || !('id' in body) || typeof body.id !== 'string' || !body.id) {
            throw new Error('Email provider acknowledgement missing');
          }
          messageId = body.id;
        } else {
          // Receiver must acknowledge durable acceptance and deduplicate the event id.
          await response.body?.cancel();
          messageId = n.id;
        }
        outcome = 'sent';
      } else {
        await response.body?.cancel();
        outcome = response.status === 408 || response.status === 429 || response.status >= 500 ? 'retry' : 'needs_review';
        error = `Transport HTTP ${response.status}`; // Do not persist provider bodies/PII/secrets.
      }
    } catch {
      outcome = 'retry';
      error = 'Transport failure or ambiguous acknowledgement';
    }
    // A successful send with a failed DB acknowledgement keeps its lease and exact payload;
    // the next worker safely retries the same provider idempotency key.
    const finished = await rpc<boolean>(db, 'finish_pre_renewal_notification', {
      p_id: n.id, p_token: n.lease_token, p_outcome: outcome, p_message_id: messageId, p_error: error,
    });
    if (!finished) throw new Error('Notification lease lost');
    result[outcome]++;
  }
  return result;
}

export function createHandler(
  dbFactory: () => RpcClient,
  config: WorkerConfig,
  fetcher: typeof fetch = fetch,
) {
  return async (request: Request): Promise<Response> => {
    if (request.method !== 'POST') return Response.json({ error: 'Method not allowed' }, { status: 405, headers: { Allow: 'POST' } });
    if (!config.jobSecret || config.jobSecret.length < 32) return Response.json({ error: 'Job secret is not configured' }, { status: 503 });
    const provided = request.headers.get('Authorization') ?? '';
    const expected = `Bearer ${config.jobSecret}`;
    // Compare digest bytes, with no prefix-dependent short circuit.
    const encoder = new TextEncoder();
    const [left, right] = await Promise.all([
      crypto.subtle.digest('SHA-256', encoder.encode(provided)),
      crypto.subtle.digest('SHA-256', encoder.encode(expected)),
    ]);
    const a = new Uint8Array(left), b = new Uint8Array(right);
    let difference = 0;
    for (let i = 0; i < a.length; i++) difference |= a[i] ^ b[i];
    if (difference !== 0) return Response.json({ error: 'Unauthorized' }, { status: 401 });
    try {
      // Fetch company data from database to include in email footer
      const db = dbFactory();
      const { data: companyData } = await db.from('configuracoes').select('nome_empresa, company_cnpj, company_address').maybeSingle();
      
      // Merge company data with existing config
      const enrichedConfig = {
        ...config,
        companyName: companyData?.nome_empresa ?? 'Solar Service',
        companyCNPJ: companyData?.company_cnpj ?? null,
        companyAddress: companyData?.company_address ?? null,
      };
      
      return Response.json(await runWorker(db, enrichedConfig, fetcher));
    } catch {
      console.error('Pre-renewal worker failed; inspect the durable outbox and database RPCs');
      return Response.json({ error: 'Pre-renewal worker failed' }, { status: 500 });
    }
  };
}
