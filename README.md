# MARKETING OS

Social media command center for Instagram, Facebook Pages and YouTube: content planning, team tasks, targets, a unified comment inbox and a Claude marketing assistant.

**Status: Phases 1-4 complete; Phase 5 (Claude assistant) in progress - milestones M1 (AI foundation) and M2 (AI content drafting) built.** See `CLAUDE.md` for the development summary. Social and analytics numbers are clearly labelled sample data until Supabase and the social platforms are connected.

## Phase 5 - Claude assistant (in progress)
M1 (AI foundation) adds:
- **Brand profile** in Settings (voice, languages EN/ML, audience, products, approved facts, prohibited claims, CTAs, hashtags). Everyone reads it; managers edit.
- **AI providers**: Anthropic (when `ANTHROPIC_API_KEY` is set), a labelled **demo** provider (no network) and a test fake. Models come from `ANTHROPIC_MODEL_DRAFT` / `ANTHROPIC_MODEL_STRATEGY`.
- **Budgets**: each request reserves its worst-case tokens atomically before calling Claude and settles actual usage after. Timed-out requests keep their reservation (usage uncertain). Model prices are server configuration only.
- **Safety**: the key stays on the server (`npm run build` scans the browser bundle and fails on leaks); untrusted text is passed as data, never instructions; Claude has no tools; every AI result is a draft.
- **Limits**: the rate limiter is in-memory (single API server). Automated checks help reviewers but cannot catch every invented fact.
- **Migrations**: Phase 3/4 files were renamed from future dates to `20261207000003` / `20261207000004` (contents unchanged); Phase 5 is `20261207000005`.

M2 (AI content drafting) adds **AI Studio** (`/ai`):
- **Ideas, captions (hook, body, CTA, hashtags), Reel concepts and timed scripts, YouTube titles/descriptions/tags, and adapting text** for another platform. Tones and styles, 1-5 variations (3-10 ideas), English or Malayalam per request.
- **Review before use**: every variation shows platform checks and **claim flags** (prices, offers, warranties, delivery promises, absolute claims, testimonials, prohibited claims, unverified figures; English and Malayalam). Flags must be ticked and confirmed for the exact text; editing resets confirmations. A draft with no flags is never called safe.
- **Edit, regenerate (with feedback or in the other language) and history.** Regenerating creates a new linked draft and leaves the original untouched.
- **Use in Content Studio** creates a **Draft** (new content, or a Draft you can edit) from the server's stored, checked text in one transaction, once per draft. It never publishes, schedules, assigns or notifies. Content and versions from AI carry a permanent **AI-drafted** marker.
- Social Media Executives can draft and copy but not create content. Designers, editors and viewers don't see AI Studio.
- **YouTube tags** are now saved on YouTube platform versions (500 characters in total), separate from hashtags. Malayalam hashtags (e.g. `#കേരളം`) now count and save correctly.
- Migration `20261207000006_ai_drafting.sql`: all its SECURITY DEFINER functions use an empty `search_path` with explicit EXECUTE grants (service role, or signed-in users, never `anon`/`PUBLIC`).

## What's in Phase 2 - Team operations

- **Tasks & Team** page with three views: a **Board** (one column per status, scrolls sideways on phones), a **List** (table on desktop, cards on phones) and **Workload** (managers only)
- Filters: search, status, assignee, priority, platform, "assigned to me only" - kept in the URL so filtered views can be bookmarked
- **Create and edit tasks** (managers): title, brief, acceptance criteria, assignee, reviewer, collaborators, platform, priority, start/due dates, planned effort
- **Task page** with status buttons that only show the moves *you* are allowed to make: Start work → Submit for review → Approve / Request changes → Mark complete, plus Blocked / Unblock
- **Change requests need a note**, which goes to the assignee and into the discussion
- **Proof of work**: upload files up to 25 MB (images, video, PDF, Office, ZIP, text) or add links (Drive, Canva…); files open through 60-second single-use links
- **Discussion** thread and a full **history** of every change
- **Progress** slider for the assignee (a guide only - status is what counts)
- **Notifications** bell: assigned to you, submitted for your review, changes requested, approved, new comments
- **Workload** view: open, overdue, in review, blocked, planned hours, completed, on-time rate (by first submission) and revisions per person - deliberately no combined score or ranking
- Overview now counts overdue tasks and pending approvals from the live task list

Rules enforced on the server **and** in the database: only managers create, edit or reassign tasks; only the assignee (or a manager) moves their task forward; only the reviewer (or a manager) approves or requests changes; people only see tasks they're part of; everyone on a task must be a member of the workspace; viewers can't be given tasks; history, notifications and counters are written by the database and can't be faked by a client.

## What's in Phase 1 - Foundation

- App shell: dark sidebar, workspace switcher, date range, responsive mobile menu
- Sign-in: demo mode (pick a sample team member) or real Supabase email login
- Role-aware navigation: each of the 7 roles sees only the modules it may use; blocked pages stay blocked even when typed into the address bar
- Overview dashboard: KPIs, alerts, team workload / my tasks, target pulse, upcoming content, recent activity - every number tagged with its source
- Settings: workspace details, members, and a table of what each role can do
- API server with permission checks on every request and an audit trail for task status changes
- Database schema with row-level security, task workflow rules enforced inside Postgres, and automatic audit logging
- Placeholder pages for the modules built in later phases (marked P2-P8 in the sidebar)

## Project layout

```
apps/web/            React + Vite + TypeScript + Tailwind (the app people use)
apps/api/            Node + Fastify API: permissions, tasks, files, notifications (later: OAuth, Claude, publishing)
packages/shared/     Roles, permissions, task workflow + validation, demo directory - shared by web and API
supabase/migrations/ Database tables + security policies
supabase/seed.sql    Demo workspace and brand profile
supabase/tests/      Database security check (runs on an in-memory Postgres)
```

## Run it on your PC

Needs **Node.js 22.12 or newer** (check with `node -v`).

```bash
npm install
copy .env.example .env      # Windows   (macOS/Linux: cp .env.example .env)
npm run dev                 # starts the API and the web app together -> http://localhost:5173
```

With the default `.env` you are in demo mode: choose any sample team member on the sign-in screen to see that role's view. Demo data lives in the API's memory, so it resets each time you restart `npm run dev`.

To run them separately: `npm run dev:api` and `npm run dev:web` in two terminals.

## Checks

```bash
npm run typecheck   # TypeScript, all packages
npm run lint        # ESLint
npm run test        # shared logic, API and UI tests (Vitest) - the UI tests run against the real API code
npm run test:db     # database security rules (in-memory Postgres)
npm run check       # all of the above
```

## Connecting Supabase (when ready)

1. Create a project at supabase.com.
2. Install the Supabase CLI, then link and push the schema (this also creates the private `task-files` storage bucket):
   ```bash
   npx supabase login
   npx supabase link --project-ref <your-project-ref>
   npx supabase db push
   ```
3. In `.env` set `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY`, `SUPABASE_URL`, `SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`, and `DEMO_MODE=false`.
4. Sign up in the app, then make yourself a Super Admin of a workspace (see the comment at the top of `supabase/seed.sql`, or call `select public.create_workspace('My brand');` while signed in).

The **service role key** bypasses all security rules. It must only ever live on the API server - never in a `VITE_` variable.

## Security model

Permissions are enforced in three independent places:

1. **Web app** hides what a role can't use (convenience only).
2. **API** looks up the user's role on every request and checks it against `packages/shared/src/roles.ts`.
3. **Database** row-level security and triggers apply the same rules even if someone bypasses the API.

Task workflow: Assigned → In Progress → Submitted → Approved / Needs Revision → Completed (plus Blocked). Only the assignee or a manager can move a task; only the reviewer or a manager can approve or request revisions. Every status change is written to `task_activity` and `audit_logs` by the database, and notifications are created by database triggers. Task files live in a private storage bucket readable only by people on the task.

Known limits for now: email/push notifications and automatic due-date reminders arrive with the background worker (Phase 8); in-app notifications refresh every 30 seconds.

## Roadmap

| Phase | Scope |
|---|---|
| 1. Foundation | ✅ Done |
| 2. Team operations | ✅ Done |
| 3. Content planning | Content Studio, calendar, media library, platform variants |
| 4. Targets & reports | Company/platform/employee targets, manual metrics, exports |
| 5. Claude assistant | Ideas, captions, scripts, task proposals - drafts only |
| 6. Social connections | Meta + YouTube OAuth, connection health |
| 7. Inbox & replies | Unified comments, labels, templates, approved replies |
| 8. Publishing & analytics | Scheduled publishing, retries, live metrics |
| 9. Hardening | Rate limits, monitoring, backups, accessibility audit, deployment |
