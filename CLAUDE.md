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
| 5 Claude assistant (M1-M6) | M1 committed (956acb1); M2 built (awaiting review); M3-M6 pending |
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

## Phase 5 M2 map (AI content drafting)
- shared `ai-drafts.ts` (features, tones/styles, request/apply/ack schemas, model output schemas, payload building,
  `canonicalPayload`), `claims.ts` (EN+ML claims checker; never says "safe"). `HASHTAG_WORD` includes `\p{M}` (Malayalam fix);
  YouTube `tags` on variants (`youtubeTagsLength`, 500 max). `AiGeneration` gained request/parent/edit/review/applied fields.
- API `ai/drafts.ts` (prompts per feature), `ai/context.ts` (brand, content, campaign, recent titles), `ai/review.ts`
  (payload + SHA-256 hash + flags + checks per variation). Routes `routes/ai-drafts.ts`: POST `/ai/drafts`,
  `/ai/generations/:id/regenerate|acknowledge|apply`, PATCH `/ai/generations/:id`. Store methods `aiSaveEdit` (ledger),
  `aiAcknowledge`, `aiApply` (user JWT); demo apply is synchronous via `demo-content` `aiInternals`.
- DB `20261207000006_ai_drafting.sql`: review_state, ai_flag_acknowledgements, ai_generation_id marker (trigger-protected,
  unique), recreated ai_reserve/ai_settle, ai_save_edit (service role), ai_acknowledge_flags / ai_apply_generation
  (authenticated, auth.uid()). Coded refusals raise `MOS:<code>:...` -> `AiDraftError`.
- Web `features/ai/*` (AiStudioPage, DraftForm, DraftResults, UseInContentDialog, GenerationHistory, ai-ui); AI-drafted
  chips in Studio/content pages; "Draft with AI" on Draft content; tags field in VariantEditor.
- `toOutputSchema` strips min/max length/items keywords the structured-output API rejects (kept in descriptions; zod still enforces).

## Decisions (M2)
- Apply copies the stored review payload only; client sends variation + hash + destination. Acknowledgements are per
  person, per variation, per hash; edits reset the generation's own acks; regenerating never touches the parent's.
- Strict Draft-only: AI text goes to new Draft content or existing content in Draft status (not Needs Revision).
- 2026-12-07: "Reopen for changes" = Approved -> Needs Revision (managers only, note required, owner notified, revision
  count +1). Approved -> In Production removed (migration `20261207000007_reopen_to_needs_revision.sql`).
- One language per request. Ideas apply as new content only (title + brief).

## Known limits / pending
- AI rate limiter is in-memory (single server). Replace via `RateLimiter` interface (Redis/DB) in Phase 9.
- PGlite can't run truly concurrent transactions; re-test budget concurrency on real Postgres when Supabase is live.
- Supabase mode is tested against PGlite stubs only, not a live project.
- Older (Phase 1-4, M1) SECURITY DEFINER functions pin `search_path = public` (checked); only M2 ones use `''`.
- Main bundle is ~494 kB (limit 500 kB); next large shared addition may need code splitting.
- Ideas tab can link content but AI text for existing content only fills platform versions (brief untouched).
