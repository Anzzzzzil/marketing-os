# MARKETING OS

Social media command center for Instagram, Facebook Pages and YouTube: content planning, team tasks, targets, a unified comment inbox and a Claude marketing assistant.

**Status: Phase 1 (Foundation) complete.** Everything shown on screen is clearly labelled sample data until Supabase and the social platforms are connected.

## What's in Phase 1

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
apps/api/            Node + Fastify API (permissions, later: OAuth, Claude, publishing)
packages/shared/     Roles, permissions, task workflow, navigation - shared by web and API
supabase/migrations/ Database tables + security policies
supabase/seed.sql    Demo workspace and brand profile
supabase/tests/      Database security check (runs on an in-memory Postgres)
```

## Run it on your PC

Needs **Node.js 22.12 or newer** (check with `node -v`).

```bash
npm install
copy .env.example .env      # Windows   (macOS/Linux: cp .env.example .env)
npm run dev                 # web app  -> http://localhost:5173
npm run dev:api             # API      -> http://localhost:8787/api/health   (second terminal)
```

With the default `.env` you are in demo mode: choose any sample team member on the sign-in screen to see that role's view.

## Checks

```bash
npm run typecheck   # TypeScript, all packages
npm run lint        # ESLint
npm run test        # unit + API + UI tests (Vitest)
npm run test:db     # database security rules (in-memory Postgres)
npm run check       # all of the above
```

## Connecting Supabase (when ready)

1. Create a project at supabase.com.
2. Install the Supabase CLI, then link and push the schema:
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

Task workflow: Assigned → In Progress → Submitted → Approved / Needs Revision → Completed (plus Blocked). Only the assignee or a manager can move a task; only the reviewer or a manager can approve or request revisions. Every status change is written to `task_activity` and `audit_logs` by the database.

## Roadmap

| Phase | Scope |
|---|---|
| 1. Foundation | ✅ This release |
| 2. Team operations | Tasks board, assignments, comments, uploads, notifications |
| 3. Content planning | Content Studio, calendar, media library, platform variants |
| 4. Targets & reports | Company/platform/employee targets, manual metrics, exports |
| 5. Claude assistant | Ideas, captions, scripts, task proposals - drafts only |
| 6. Social connections | Meta + YouTube OAuth, connection health |
| 7. Inbox & replies | Unified comments, labels, templates, approved replies |
| 8. Publishing & analytics | Scheduled publishing, retries, live metrics |
| 9. Hardening | Rate limits, monitoring, backups, accessibility audit, deployment |
