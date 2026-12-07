# MARKETING OS - development summary

Social media command center (Instagram, Facebook Pages, YouTube) built from
`Marketing_OS_App_Flow_and_Claude_Prompt.pdf`. Keep this file short; read it
before exploring the repo.

## Stack and layout
- npm workspaces, Node >= 22.12. `npm run dev` (API :8787 + web :5173), `npm run check`
  (typecheck, lint, vitest, `test:db`), `npm run build` (web + bundle secret scan).
- `packages/shared` - roles/permissions (single source of truth), zod schemas, models,
  platform rules, metric catalogue, target/report engines. Used by API and web.
- `apps/api` - Fastify 5. `routes/*` check membership + permission (`auth/guard.ts`);
  `lib/types.ts` DataStore interface with two stores: `demo-store` (in-memory, DEMO_MODE)
  and `supabase-store` (runs as the user's JWT so RLS applies). Feature modules are spread
  into each store (`demo-content`, `demo-targets`, `supabase-content`, `supabase-targets`...).
- `apps/web` - React 19 + Vite + Tailwind v4 + TanStack Query. Pages lazy-loaded in `app/App.tsx`.
  UI kit in `components/ui`. Tests run the real API in-process (`test/setup.ts`).
- `supabase/migrations` - RLS, triggers, audit. `supabase/tests/rls-check.mjs` runs every
  migration in PGlite and checks policies per role.

## Rules
- Permissions enforced 3 times: UI, API, database. Demo data always labelled "(sample)".
- Migrations are additive; name them `YYYYMMDD` (today, never future) + sequence.
- AI output is always a draft; nothing is created/sent without human confirmation + permission.
- Follow the `tokenlow` skill: targeted reads, targeted tests, full check before reporting.

## Phases
| Phase | Status |
|---|---|
| 1 Foundation, 2 Team ops, 3 Content planning, 4 Targets & reports | Done, pushed (2050c7b) |
| 5 Claude assistant (M1-M6) | M1 built (awaiting review); M2-M6 pending |
| 5B AI Marketing Strategy stage 1 (separate module) | Next after 5 |
| 6 Social OAuth, 6B competitor analysis, 7 Inbox, 8 Publishing + analytics, 8B performance recommendations, 9 Hardening | Planned |

## Decisions
- 2026-12-07: Phase 3/4 migrations renamed from future dates (20261208/09) to
  `20261207000003_content_planning.sql` / `20261207000004_targets_reporting.sql`
  (contents unchanged; never applied to a live Supabase project). Phase 5 = `20261207000005`.
- AI models via env: `ANTHROPIC_MODEL_DRAFT` (claude-sonnet-5-5), `ANTHROPIC_MODEL_STRATEGY`
  (claude-opus-5-5). Key server-only. English + Malayalam output.
- AI budget: atomic reservation (row lock on `ai_settings`) before each call, settle after;
  timeouts keep the reservation (usage uncertain). Pricing rates are server config only.
- Service-role key used only by `ai-ledger` for `ai_reserve`/`ai_settle` (executable by
  service_role only; actor re-validated in SQL).
- `NODE_ENV` removed from `.env.example`; vite build ignores it (`apps/web/vite.config.ts`).

## Phase 5 M1 map
- shared `ai-model.ts` (brand schema, generation types, budget/cost helpers, code-point counts); `ai:manage` permission.
- API `src/ai/`: `config.ts` (env, pricing), `provider.ts` + `anthropic-provider.ts` / `demo-provider.ts` / `fake-provider.ts`,
  `rate-limiter.ts`, `prompt.ts` (BASE_SYSTEM, dataBlock), `service.ts` (rate limit -> reserve -> call -> validate -> settle).
  Stores: `lib/demo-ai.ts`, `lib/supabase-ai.ts`. Routes: `routes/ai.ts` (`/brand-profile`, `/ai/status|settings|usage|test|generations`).
- Web: `features/settings/BrandProfileCard.tsx`, `AiSettingsCard.tsx`, `lib/ai-queries.ts`. Settings page is lazy-loaded.
- `scripts/check-bundle-secrets.mjs` runs in `npm run build`.

## Known limits / pending
- AI rate limiter is in-memory (single server). Replace via `RateLimiter` interface (Redis/DB) in Phase 9.
- PGlite can't run truly concurrent transactions; re-test budget concurrency on real Postgres when Supabase is live.
- Supabase mode is tested against PGlite stubs only, not a live project.
