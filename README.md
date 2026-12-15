# NicheFlow CRM

Multi-tenant, config-driven CRM: choose a niche during onboarding and the workspace adapts its
terminology, pipelines, custom fields, KPIs and automations.

- Agent/contributor rules: [`CLAUDE.md`](./CLAUDE.md)
- Docs: [`docs/`](./docs) — PRD, architecture, database schema, niche blueprints, API & webhooks, deployment & testing

## Quick start

```bash
cp .env.example .env      # then fill AUTH_SECRET / ENCRYPTION_KEY / CRON_SECRET
npm install
npm run db:up             # Postgres 16 via docker compose
npm run db:migrate
npm run db:seed           # one demo workspace per niche (password: demo12345)
npm run dev
```

Checks: `npm run typecheck && npm run lint && npm run test && npm run build`.
