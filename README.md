# KIBO KPI Studio v2

Marketing and design KPI platform for the KIBO group: Vue 3, Pinia, Supabase (database, auth, Edge Functions, cron) and Cloudflare Workers static assets. It has an agentic layer with a master and workers, running on Claude through OpenRouter.

**New here?** Follow [docs/GUIDE.md](docs/GUIDE.md): install, run locally, set up Supabase, the AI agent and Cloudflare, then deploy and keep developing. Every table and SQL function is listed in [docs/supabase-setup.txt](docs/supabase-setup.txt).

```
src/
  domain/        KPI engine (pure JS, shared with the Edge Functions)
  stores/        Pinia: data, filters, ui, agent, report, auth, toasts
  lib/           repo (Supabase or local), agentContext (UI → agent snapshot), uiTools, sse, chartTheme
  components/    layout, ui, charts (ChartCard draggable + "Insight"), agent (dock, composer, trace, action cards, task tray), report
  pages/         Dashboard, Report, Entry, Data, Social, Design, Team, Entity, Trends, Settings, Login, Shared report
supabase/
  migrations/    core schema + RLS + audit/undo · agent tables + queue · reports + cron
  functions/     agent-master (orchestrator, SSE) · agent-worker (queue) · agent-actions (apply/reject/undo) · _shared
```

## Agent architecture

```
Browser (Pinia)                          Supabase Edge Functions                 Postgres
───────────────                          ───────────────────────                 ────────
agentContext → ui snapshot ─┐
composer / dock / Ctrl K ───┼─ POST ──▶ agent-master (Opus)  ── user JWT ──▶  RLS-protected tables
"Insight" + dragged charts ─┘   SSE ◀── text · step · action · task · ui
uiTools ◀── ui events (navigate, filters, focus, prefill)
                                         │ tasks_delegate
                                         ▼
                                  agent_tasks (queue) ── trigger/pg_net ──▶ agent-worker (Sonnet)
                                         ▲   claim (lease 90 s) → step → checkpoint → … → finish
                                         │   heartbeat every 20 s extends the lease
                                         └── pg_cron 1 min: reap expired leases → re-queue (resume from checkpoint)
ActionCard ── apply / reject / undo ──▶ agent-actions ──▶ change_log (before/after) → undo_action()
```

- **The context stays with the master.** It holds the conversation, the live UI state (page, filters, visible charts, dragged attachments, pending actions, running tasks), the user's permissions and the admin policy.
- **Workers get a self-contained brief** and a tool allow-list. They never see the conversation, and they cannot delegate further.
- **The buffer is the checkpoint.** After every step the worker saves its messages and step number to `agent_tasks.checkpoint`. If a worker crashes or times out, its lease expires and `reap_tasks()` re-queues the task. The next worker then resumes from the last checkpoint instead of starting over. Transient failures retry with exponential backoff, up to `max_attempts`.
- **Writes are never blind:**
  1. Each write tool first computes a before/after preview, which is stored in `agent_actions`.
  2. The admin policy for that tool (per role or default) decides what happens next: `auto` applies it at once, `confirm` waits for the user to click Apply, and `disabled` blocks it.
  3. Every applied change is recorded in `change_log` with its `updated_via = action id`, so `undo_action()` can restore everything that action changed.
- **Tools** (see `supabase/functions/_shared/tools.ts`):
  - Read: `kpi_catalog`, `kpi_query`, `kpi_compare`, `kpi_trend`, `records_find`, `data_quality_check`, `team_overview`, `report_get`, `activity_log`
  - Write: `records_upsert`, `records_bulk_upsert`, `records_delete`, `targets_set`, `member_targets_set`, `members_upsert`, `entities_upsert`, `settings_update`, `report_section_update`, `report_version_save`, `report_schedule_set`, `report_share_create`
  - UI (run in the browser): `ui_navigate`, `ui_set_filters`, `ui_focus`, `ui_open_entry`, `ui_open_report`
  - Orchestration: `tasks_delegate`, `tasks_status`, `actions_undo`

## Run locally (no keys needed)

```
npm install
npm run dev
```

Without `VITE_SUPABASE_*` the app runs in **local mode**: data lives in this browser, and the dashboard offers a "Charger une démo" (load demo data) button. The agent needs the cloud setup below.

**Font:** the UI text font, Aeonik, is a commercial font and is not in the repository. Put your licensed copy at `public/fonts/Aeonik-Regular.ttf` before `npm run dev` or a deploy; without it the app falls back to the system sans-serif.

## Cloud setup

1. Fill in `.env`.
2. Push the schema and deploy the functions:
   ```
   npx supabase login --token $SUPABASE_ACCESS_TOKEN
   npx supabase link --project-ref $SUPABASE_PROJECT_REF -p $SUPABASE_DB_PASSWORD
   npx supabase db push
   npx supabase secrets set OPENROUTER_API_KEY=… CRON_SECRET=… AGENT_MASTER_MODEL=… AGENT_WORKER_MODEL=… APP_PUBLIC_URL=…
   npm run fn:deploy
   ```
3. Let the database wake the workers. Run this in the SQL editor:
   ```sql
   insert into private.config values ('functions_url','https://<ref>.supabase.co/functions/v1'), ('cron_secret','<CRON_SECRET>')
   on conflict (key) do update set value = excluded.value;
   ```
4. Optional: migrate the legacy single-row data. Run `select public.import_legacy_state('<kpi_state.data json>'::jsonb);` as the service role, or use Import → `.json` in the app.
5. Deploy the frontend: `npm run deploy`. It builds, then serves `dist/` as Cloudflare Workers static assets in SPA mode (the current home of Cloudflare Pages). Run `npx wrangler login` once first. Live site: https://kibo-kpi-studio.kibo-kpi-studio.workers.dev

The first account created becomes Administrateur. Later accounts start as Lecteur (viewer) until an admin assigns them a role in Réglages → Rôles & accès.
