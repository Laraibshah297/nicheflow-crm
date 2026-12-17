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

## Production

```bash
cp .env.production.example .env.production   # fill in every value
docker compose -f docker-compose.prod.yml --env-file .env.production up -d --build
```

Put an https proxy (Caddy, nginx, a load balancer) in front of port 3000. Vercel works too
(`vercel.json` declares the crons). The server refuses to start while a required secret is
missing. Health: `GET /api/health`. Full runbook and launch checklist:
[`docs/06-DEPLOYMENT-AND-TESTING.md`](./docs/06-DEPLOYMENT-AND-TESTING.md).
