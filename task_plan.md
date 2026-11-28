# BLAST Protocol - Task Plan

## 6 Fronts of Compliance

### Risco 1 — Verificação de Idade no Cadastro (ECA Digital & LGPD Art. 14)
- [x] Audit all projects for user registration/auth flows.
- [x] Implement date of birth collection with age calculation.
- [x] Block under 18 without parental consent (13-17 with verifiable consent).
- [x] Add unit tests for edge cases.

### Risco 2 — Fontes Self-Hosted (LGPD / Transferência Internacional de IP)
- [ ] Identify external Google Fonts links.
- [ ] Download woff2 files locally.
- [ ] Replace with @font-face rules.
- [ ] Verify build succeeds.

### Risco 3 — Telemetria & Gravação de Sessão (LGPD Art. 7 e 18)
- [x] Detect telemetry SDKs (no active provider; previous result was a documentation false positive).
- [x] Enforce maskAllInputs: true, blockClass: 'pii-mask', and block CRM DOM including portals.
- [x] Add lazy SDK entry point gated by provider-specific opt-in and revocation.
- [x] Add consent banner integration (display only for a configured provider).
- [ ] Verify consent races, masking, revocation, build and existing tests.

### Risco 4 — Compliance em E-mails de Marketing (CDC, Marco Civil e LGPD)
- [ ] Create standardized email footer component.
- [ ] Include 1-click unsubscribe, CNPJ, Razão Social, endereço físico.
- [ ] Replace all marketing email templates.

### Risco 5 — Transparência em Assinaturas Recorrentes (CDC Art. 31, 49 e Dec. 7.962/2013)
- [ ] Front: display price, periodicity, renewal/cancellation policy near CTA.
- [ ] Backend: idempotent job for pre-renewal notification (7 days).
- [ ] Handle timezone, prevent duplicate sends.

### Pre-renewal backend implementation (2026-10-12)
- [ ] Add service-only recurring subscription storage and durable notification outbox.
- [ ] Implement atomic claims, per-cycle uniqueness, leases and bounded retries.
- [ ] Add authenticated Edge Function with webhook/email delivery and timezone-aware notices.
- [ ] Provide opt-in cron installation and deployment/integration instructions.
- [ ] Verify worker tests, SQL behavior, build and record the delivery in Obsidian.

### Risco 6 — Canal de Denúncia de Direitos Autorais & Notice-and-Takedown (Marco Civil Art. 19/20 e LDA 9.610/98)
- [ ] Public page /copyright-report with form (URL, titularity, proof, contact).
- [ ] Backend quarantine pipeline with immutable audit log.
- [ ] Immediate content quarantine upon formal notice.

## Copyright backend pipeline - 2026-10-12 (Codex)
- [ ] Validate formal notices and canonical local Storage URLs; protect public intake against abuse.
- [ ] Add transactional, serialized notice intake, append-only SHA-256 audit chain, restrictive RLS and durable uploader notification.
- [ ] Move original objects into private evidence storage synchronously; provide idempotent recovery.
- [ ] Preserve app access to non-quarantined files after making content buckets private.
- [ ] Verify API failure paths and database enforcement empirically; document legal scope and deployment gates.
- [ ] Append delivery and verification results to the Obsidian logbook.
