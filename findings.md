# WhiteLableCRM - Risk Surface Findings

## Pre-renewal backend (2026-10-12)
- Backend is Supabase Edge Functions/PostgreSQL; no recurring billing subscription model or email provider exists yet. Push subscriptions are unrelated.
- Use a service-only billing model and durable outbox; payment integrations must upsert authoritative renewal instants, cancellation state and customer contact information.
- Seven days is the requested product notification policy, not a universal statutory pre-renewal deadline. CDC/Decreto transparency requires clear charge/period/cancellation information.
- Resend idempotency keys expire after 24 hours. Freeze delivery payloads and stop automatic retries before that window expires; ambiguous deliveries require reconciliation.

## Risk 1 - Auth/Cadastro de Usuário
PRESENT: 20 files contain auth/register/signup/login terms.

## Risk 2 - Front-ends Web com fontes externas
PRESENT: 2 files link to fonts.googleapis.com or fonts.gstatic.com.

## Risk 3 - Analytics, session replay ou telemetria
Initial keyword result was a documentation false positive. Audit on 2026-10-12 found no active telemetry SDK, script, tag manager, initialization or provider key in tracked application sources, HTML, public assets or dependencies. Dashboard "Telemetry Status" refers to CRM operational status, not session recording.

No external recorder has been added. Optional telemetry is disabled unless App receives an explicit TelemetryProvider. The single lazy entry point requires a versioned, provider-specific opt-in; missing, malformed, expired or inaccessible consent never starts the loader. Revocation stops recording and PostHog capture, including when loading is in flight and across tabs. No identity, form values, automatic events, console logs, canvas or network-body capture is enabled.

SESSION_RECORDING_OPTIONS fixes maskAllInputs: true, blockClass: 'pii-mask', all text masking and selectors covering raw inputs, textareas, selects, contenteditable and data-sensitive. The HTML body and root block all CRM content, including dynamic forms, portals, PII in tables, images and signatures; shared Input/Textarea also carry suppression classes. Blocking the entire CRM is deliberate: replay will not expose customer screens. Masking is recorder-side redaction, not modification of user-entered values.

The React consent banner is mounted only when a provider is configured. It offers equally styled accept/refuse actions, an always available privacy control, revocation and the deployment's privacy policy link. Consent is not inferred from login, continued browsing, registration or parental consent.

Deployment-injected scripts (hosting/CDN/Tag Manager) and remote project settings cannot be verified from this checkout. PostHog/rrweb option names must not be passed to Hotjar/Clarity as if their APIs were interchangeable; those providers remain disabled until a separately verified consent-aware adapter is supplied.

## Risk 4 - Módulos de disparo de e-mail e landing pages de captação
PRESENT: 1 files contain nodemailer, resend, sendgrid, smtp.

## Risk 5 - Apps SaaS com checkout recorrente / assinaturas
PRESENT: 5 files contain stripe, mercadopago, asaas, subscription, recurring.

## Risk 6 - Plataformas com upload ou compartilhamento de conteúdo por usuários
PRESENT: 2 files contain upload, filepicker, dropzone.

## Copyright pipeline findings - 2026-10-12 (Codex)
- Supabase Edge Functions + PostgreSQL + Storage are the existing backend. User content lives in documentos-clientes, assinaturas, contratos and assets; Storage owner_id identifies the uploader.
- Public buckets bypass read RLS; already-issued signed URLs require removing the original object through the Storage API. Do not mutate Storage metadata to simulate physical removal.
- Existing notificacoes provides durable in-app delivery and realtime updates. Insert it with the notice and audit entry in one transaction; preserve delivery evidence separately from editable notifications.
- Marco Civil Art. 19(2) treats copyright separately; Art. 20 requires reasons and defense information, with legal/judicial exceptions. LDA Arts. 29, 46, 102 and 105 inform human review, not automatic infringement findings. Official sources will be recorded in the backend runbook.
- Local QMD is unusable (Node ABI mismatch); Obsidian CLI cannot find a running instance. Vault guidance was read directly. No relevant Codex memory entry found.
