# KIBO KPI Studio — the complete guide

From an empty computer to a running copy on your machine, your own Supabase backend, the AI agent, and a public deployment on Cloudflare. Then how to keep developing day to day.

It is written for every level: each step says **what to do**, **how to check it worked**, and **what to do if it didn't**. If you already know a step (installing Node, cloning a repo…), skip it.

---

## Contents

1. [What you are setting up](#1-what-you-are-setting-up)
2. [Install the tools](#2-install-the-tools)
3. [Get the code](#3-get-the-code)
4. [Run it locally, no account needed (local mode)](#4-run-it-locally-no-account-needed-local-mode)
5. [Create the accounts](#5-create-the-accounts)
6. [Set up Supabase (database, login, server functions)](#6-set-up-supabase)
7. [Connect the AI agent (OpenRouter + Claude)](#7-connect-the-ai-agent)
8. [Run locally against your Supabase](#8-run-locally-against-your-supabase)
9. [Deploy the website on Cloudflare](#9-deploy-the-website-on-cloudflare)
10. [Day-to-day development](#10-day-to-day-development)
11. [Command cheat sheet](#11-command-cheat-sheet)
12. [Troubleshooting](#12-troubleshooting)
13. [Project map](#13-project-map)
14. [Security checklist](#14-security-checklist)

---

## 1. What you are setting up

```
 Browser (Vue 3 app)  ──────────────►  Supabase
   served by Cloudflare                  ├─ Postgres database (tables, security rules, undo log)
   (static files only)                   ├─ Auth (email + password accounts)
                                         ├─ Edge Functions (server code, Deno)
                                         │    agent-master  ──►  OpenRouter ──► Claude Opus
                                         │    agent-worker  ──►  OpenRouter ──► Claude Sonnet
                                         │    agent-actions (apply / reject / undo agent changes)
                                         └─ Cron jobs (pg_cron) that wake workers and run scheduled reports
```

| Piece | What it does | Cost |
|---|---|---|
| **Vue app** (`src/`) | The whole interface: dashboard, data entry, report, settings, agent panel | free |
| **Supabase** | Stores the data, handles accounts, runs the agent's server code | free plan is enough |
| **OpenRouter** | Gives access to Claude (the only AI provider used) | pay per use (see *Réglages › Consommation IA* in the app) |
| **Cloudflare** | Hosts the built website | free plan is enough |

You can stop at any level:

- **Level 1, local mode** (sections 2–4, ~15 min): the app runs on your PC, data stays in your browser, no agent. Perfect for UI work.
- **Level 2, own backend** (sections 5–8, ~45 min): real database, accounts, the AI agent.
- **Level 3, online** (section 9, ~15 min): a public URL for your team.

---

## 2. Install the tools

You need **Node.js 20 or newer** (22 LTS recommended), **Git**, and a code editor.

### Windows

1. **Node.js**: download the *LTS* installer from <https://nodejs.org> and run it with the default options.
2. **Git**: download from <https://git-scm.com/download/win> and run it with the default options. It also installs *Git Bash*, a terminal.
3. **Editor**: [Visual Studio Code](https://code.visualstudio.com) and its **Vue - Official** extension.

### macOS

```bash
# with Homebrew (https://brew.sh)
brew install node git
```
Or use the installers from nodejs.org and git-scm.com.

### Linux (Debian / Ubuntu)

```bash
curl -fsSL https://deb.nodesource.com/setup_22.x | sudo -E bash -
sudo apt-get install -y nodejs git
```

### Check

Open a **new** terminal (on Windows: *PowerShell*, *Command Prompt* or *Git Bash*) and run:

```bash
node -v     # v20.x or higher
npm -v      # 10.x or higher
git --version
```

> **Windows, PowerShell blocks `npx` or `npm`?** If you see *“running scripts is disabled on this system”*, either:
> - type `npx.cmd` / `npm.cmd` instead of `npx` / `npm` (works everywhere, nothing to change), or
> - use *Command Prompt* or *Git Bash* instead of PowerShell, or
> - allow local scripts for your user only: `Set-ExecutionPolicy -Scope CurrentUser RemoteSigned` (a security setting: your choice).

---

## 3. Get the code

```bash
git clone https://github.com/delat04/kibo.git
cd kibo
npm install
```

`npm install` downloads every dependency, including the **Supabase CLI** and **Wrangler** (the Cloudflare CLI). You never install those separately: you run them with `npx supabase …` and `npx wrangler …`.

**Check:** a `node_modules/` folder now exists and the command ended without `ERR!`.

### The Aeonik font (optional but recommended)

The interface text font, **Aeonik**, is a commercial font, so it is **not in the repository**. If you have a licensed copy, put it here:

```
public/fonts/Aeonik-Regular.ttf
```

Without it everything works and the text falls back to the system sans-serif. The number font (JetBrains Mono) and the report font (Gilda Display) are installed by `npm install`.

---

## 4. Run it locally, no account needed (local mode)

```bash
npm run dev
```

Open <http://localhost:5173>.

With no Supabase settings, the app runs in **local mode**:
- you are signed in automatically as an admin,
- data is saved **in this browser only** (clearing site data erases it),
- the dashboard offers **“Charger une démo”** to load sample data,
- the AI agent is not available (it needs the server, section 6).

**Check:** the dashboard opens with no error in the terminal. Stop the server with `Ctrl + C`.

Code changes appear instantly in the browser (hot reload). You can already develop the whole interface at this level.

---

## 5. Create the accounts

| Service | Sign up | What you need from it |
|---|---|---|
| **Supabase** | <https://supabase.com> (free plan) | a project (section 6) |
| **OpenRouter** | <https://openrouter.ai> | an API key + credits, or your own Anthropic key (section 7) |
| **Cloudflare** | <https://dash.cloudflare.com/sign-up> (free plan) | nothing to configure by hand: the CLI does it (section 9) |
| **GitHub** (to contribute) | <https://github.com> | access to the repository |

---

## 6. Set up Supabase

### 6.1 Create the project

1. On <https://supabase.com/dashboard>: **New project**.
2. Pick a name (e.g. `kibo-kpi-studio`), a **database password** (save it in your password manager), and the region closest to your users (e.g. *West EU (Paris)*).
3. Wait about 2 minutes until the project is ready.

Collect three values:

| Value | Where in the dashboard |
|---|---|
| **Project ref** (20 letters) | *Project Settings › General › Project ID*, also visible in the URL: `supabase.com/dashboard/project/<ref>` |
| **Project URL** | `https://<ref>.supabase.co` |
| **anon / publishable key** | *Project Settings › API Keys* (the *anon* or *publishable* key: it is public by design) |

> Never put the **service_role / secret** key in the frontend or in a `VITE_*` variable. The app does not need it on your PC: Supabase gives it to the Edge Functions automatically.

### 6.2 Create your `.env`

Copy the template:

```bash
# macOS / Linux / Git Bash
cp .env.example .env
# Windows PowerShell
Copy-Item .env.example .env
```

Open `.env` and fill in at least:

```ini
VITE_SUPABASE_URL=https://<ref>.supabase.co
VITE_SUPABASE_ANON_KEY=<anon or publishable key>
SUPABASE_PROJECT_REF=<ref>
```

Generate a random **CRON_SECRET** (used so only your database can wake the agent workers) and put it in `.env` too:

```bash
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
```

```ini
CRON_SECRET=<the 64 characters printed>
```

> `.env` is ignored by Git: it never leaves your PC. Keep comments on their **own line**, never after a value (`KEY=value   # note` can be read as part of the value by some tools).

### 6.3 Connect the Supabase CLI to your project

```bash
npx supabase login
```
A browser window opens: approve the access. (No browser? `npx supabase login --no-browser` prints a link to open yourself.)

```bash
npx supabase link --project-ref <ref>
```
It asks for the **database password** from 6.1.

**Check:** `npx supabase projects list` shows your project with a `●` in front of it.

### 6.4 Create the tables, security rules and cron jobs

```bash
npx supabase db push
```

This runs the 6 files of `supabase/migrations/` in order: every table, the row-level security rules, the undo/audit log, the agent task queue, the report tables, and the cron jobs. Answer `Y` when asked.

**Check:** in the dashboard, *Table Editor* lists `records`, `entities`, `agent_tasks`, `report_docs`… (24 tables in total).

> Prefer clicking to typing? The same SQL is in [`docs/supabase-setup.txt`](supabase-setup.txt), part 3: paste each file's block into *SQL Editor › New query* and run them **in order**. That file also has an index of every table and function.

### 6.5 Give the server functions their secrets

Supabase already provides `SUPABASE_URL`, `SUPABASE_ANON_KEY` and `SUPABASE_SERVICE_ROLE_KEY` to the functions. You add the others (get the OpenRouter key in section 7 first, or come back here):

```bash
npx supabase secrets set OPENROUTER_API_KEY=<openrouter key> CRON_SECRET=<same as in .env> APP_PUBLIC_URL=http://localhost:5173 AGENT_MASTER_MODEL=anthropic/claude-opus-5.5 AGENT_WORKER_MODEL=anthropic/claude-sonnet-5.5
```

`APP_PUBLIC_URL` is your website address: keep `http://localhost:5173` for now and update it after section 9.

**Check:** `npx supabase secrets list` shows the five names (values are hidden).

### 6.6 Deploy the server functions

```bash
npm run fn:deploy
```

This copies the KPI engine (`src/domain`) into the functions, then deploys `agent-master`, `agent-worker` and `agent-actions`. No Docker needed.

**Check:** *Edge Functions* in the dashboard lists the three functions.

### 6.7 Let the database wake the workers

In *SQL Editor*, run (replace both values):

```sql
insert into private.config values
  ('functions_url', 'https://<ref>.supabase.co/functions/v1'),
  ('cron_secret',   '<same CRON_SECRET>')
on conflict (key) do update set value = excluded.value;
```

Without this, the agent still answers questions, but background tasks only run when started by hand and scheduled reports never run.

### 6.8 Login settings

In *Authentication › URL Configuration*:
- **Site URL**: `http://localhost:5173` for now (your Cloudflare URL after section 9),
- **Redirect URLs**: add `http://localhost:5173` (and your Cloudflare URL later).

Accounts use email + password. By default Supabase sends a confirmation email (the built-in mailer allows only a few emails per hour). For a development project you can turn off *Authentication › Sign In / Providers › Email › Confirm email*. For real use, keep it on and configure your own SMTP (*Authentication › Emails › SMTP Settings*).

---

## 7. Connect the AI agent

The agent uses **Claude only**, through **OpenRouter**: **Claude Opus** for the conversation and **Claude Sonnet** for background tasks.

1. Sign in at <https://openrouter.ai>.
2. *Keys › Create key*: copy the key (`sk-or-v1-…`). Optionally give it a spending limit.
3. Pay for usage, either way:
   - **Credits**: *Credits › Add credits*, or
   - **Your own Anthropic key (BYOK)**: *Settings › Integrations › Anthropic*. Claude usage is then billed by Anthropic on your key.
4. Put the key in the function secrets (6.5) and redeploy nothing: secrets apply immediately.

The app only ever calls Anthropic through OpenRouter, with no fallback to other providers. Every call's tokens and cost appear in **Réglages › Consommation IA**, together with your OpenRouter balance (admins).

---

## 8. Run locally against your Supabase

```bash
npm run dev
```

Open <http://localhost:5173>. Because `.env` now has `VITE_SUPABASE_*`, the app shows the **login page** instead of local mode.

1. **Create your account** (*Créer un compte*). **The first account becomes Administrateur.** Later accounts start as *Lecteur* (viewer) until an admin gives them a role in *Réglages › Rôles & accès*.
2. **Import data**: sidebar › *Import / export* › *Importer*, with a KIBO Excel workbook (`.xlsx`) or a `.json` backup exported from the app. Or start typing in *Saisie*.
3. **Test the agent**: click **IA** (top right) or type in the dashboard box, e.g. *“Quel est le taux d’engagement moyen ce mois-ci ?”*. You should see the steps (tools) run, then the answer.
4. **Test a background task**: ask *“Analyse en arrière-plan l’évolution de la portée sur 6 mois”*. A task appears in the task tray (*Tâches*) and completes within a minute.

> Want local mode again with a cloud `.env`? Create `.env.local` with `VITE_SUPABASE_URL=` and `VITE_SUPABASE_ANON_KEY=` left empty: it overrides `.env` on your PC only.

---

## 9. Deploy the website on Cloudflare

The website is just static files (`dist/`), served by **Cloudflare Workers static assets** (the successor of Cloudflare Pages) as a single-page app. The settings are in `wrangler.jsonc`.

### 9.1 Log in once

```bash
npx wrangler login
```
Approve in the browser. **Check:** `npx wrangler whoami` prints your account.

### 9.2 Deploy

```bash
npm run deploy
```

This builds the app **with the values of your `.env`** (so `VITE_SUPABASE_*` must be set) and uploads it. The first time, Cloudflare may ask you to choose a `workers.dev` subdomain. At the end you get the URL:

```
https://kibo-kpi-studio.<your-subdomain>.workers.dev
```

The site name comes from `"name"` in `wrangler.jsonc`: change it before the first deploy if you want another address.

### 9.3 Point the backend at the new URL

1. Function secret, used for share links:
   ```bash
   npx supabase secrets set APP_PUBLIC_URL=https://kibo-kpi-studio.<your-subdomain>.workers.dev
   ```
2. Supabase *Authentication › URL Configuration*: set **Site URL** to that address and add it to **Redirect URLs** (keep `http://localhost:5173` for development).
3. In `.env`, set `APP_PUBLIC_URL` to the same address (for your own reference).

**Check:** open the URL, sign in, open a report, and check *Partager* creates a link that opens in a private window.

### 9.4 Optional: your own domain

Cloudflare dashboard › *Workers & Pages* › `kibo-kpi-studio` › *Settings › Domains & Routes › Add › Custom domain* (the domain must be on Cloudflare). Then repeat 9.3 with that domain.

### 9.5 Deploy without logging in (CI)

Create an API token (*My Profile › API Tokens › Create Token › “Edit Cloudflare Workers” template*), then set `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID` as environment variables where the deploy runs. `npx wrangler deploy` uses them automatically.

---

## 10. Day-to-day development

### Start working

```bash
git pull                     # get the latest changes
npm install                  # only if package.json changed
git checkout -b my-change    # work on a branch, not on main
npm run dev
```

### Where to change what

| You want to change… | Edit | Then |
|---|---|---|
| A page, a component, styles | `src/pages`, `src/components`, `src/styles` | nothing: hot reload |
| KPI formulas, fields, report content | `src/domain/*.js` | **`npm run fn:deploy`** so the agent uses the same code (it copies `src/domain` into `supabase/functions/_shared/domain`) |
| The database (new column, table, rule) | a **new** migration (below) | `npx supabase db push` |
| Agent tools, prompts, server logic | `supabase/functions/**` | `npm run fn:deploy` |
| Which tools write automatically | in the app: *Réglages › Agent IA* | nothing |

### Change the database: always with a new migration

Never edit an existing migration that has already been pushed. Create a new one:

```bash
npx supabase migration new add_something
```

It creates `supabase/migrations/<timestamp>_add_something.sql`. Write your SQL there. For a new table, follow the existing ones: `enable row level security`, policies using `public.has_perm('…')`, and `grant` statements for `authenticated` and `service_role` (see `20261125000004_grants.sql`). Then:

```bash
npx supabase db push
npx supabase migration list      # local and remote columns must match
```

### Agent tools in brief

All tools are declared in `supabase/functions/_shared/tools.ts`:
- **read** tools run freely,
- **write** tools create a *proposal* the user applies (or that applies automatically if the admin set that tool to *Auto*); everything is undoable,
- **ui** tools act in the browser (navigate, filter, configure the dashboard…): their browser side is in `src/lib/uiTools.js`.

A new write tool also needs a line in `src/lib/agentTools.js` (so it shows up in *Réglages › Agent IA*) and, if it should be automatic by default, a row in `agent_tool_policies` (in a migration).

### Ship a change

```bash
npm run build                # catches template / import errors
git add -A
git commit -m "Describe the change"
git push -u origin my-change # then open a pull request on GitHub
```

After merging into `main`, deploy what changed:

```bash
npx supabase db push         # if you added a migration
npm run fn:deploy            # if you changed src/domain or supabase/functions
npm run deploy               # if you changed the frontend
```

Order matters when a change spans several parts: **database first, then functions, then frontend**.

### Logs

- Server functions: Supabase dashboard › *Edge Functions* › a function › *Logs*.
- Background tasks: the `agent_task_events` table, or the task tray in the app.
- Website: `npx wrangler tail` streams Cloudflare logs (rarely needed: the site is static).
- Browser: DevTools console (`F12`).

---

## 11. Command cheat sheet

| Command | What it does |
|---|---|
| `npm install` | Install dependencies (also the Supabase and Cloudflare CLIs) |
| `npm run dev` | Start the app at http://localhost:5173 with hot reload |
| `npm run build` | Build the production files into `dist/` |
| `npm run preview` | Serve `dist/` locally to test the production build |
| `npm run sync:domain` | Copy `src/domain` into the server functions |
| `npm run fn:deploy` | Sync the domain + deploy the 3 server functions |
| `npm run deploy` | Build + deploy the website on Cloudflare |
| `npm run db:push` | Same as `npx supabase db push` |
| `npx supabase login` / `link --project-ref <ref>` | Connect the CLI to your project |
| `npx supabase db push` | Apply new migrations to the database |
| `npx supabase migration new <name>` | Create an empty migration file |
| `npx supabase migration list` | Compare local and remote migrations |
| `npx supabase secrets set KEY=value` / `secrets list` | Manage server function secrets |
| `npx wrangler login` / `whoami` | Connect the Cloudflare CLI |
| `npx wrangler tail` | Live logs of the deployed site |

---

## 12. Troubleshooting

| Symptom | Cause and fix |
|---|---|
| *“running scripts is disabled on this system”* (Windows) | PowerShell policy. Use `npx.cmd` / `npm.cmd`, or Command Prompt / Git Bash. See section 2. |
| `npm install` fails with `ERESOLVE` | Use the committed `package-lock.json`: run `npm ci` instead. Check `node -v` is 20+. |
| The app shows local mode although I set Supabase | `.env` must be at the project root, the names must start with `VITE_`, and you must **restart** `npm run dev` after editing it. Also check you have no `.env.local` overriding it. |
| Login works but pages are empty or show *“permission denied for table …”* | The grants migration did not run: `npx supabase migration list` must show all 6 migrations on both sides. Run `npx supabase db push`. |
| Your account is *Lecteur* and can’t edit | Only the **first** account becomes admin. An admin changes roles in *Réglages › Rôles & accès*. If you have no admin, in *SQL Editor*: `update public.profiles set role_id = (select id from public.roles where name = 'Administrateur') where email = '<your email>';` |
| No confirmation email arrives | The built-in mailer is rate limited. Wait, configure SMTP, or turn off *Confirm email* for development (6.8). |
| The agent reply shows an error in red | *“L’agent nécessite la connexion Supabase…”*: `VITE_SUPABASE_*` missing (section 8). `OpenRouter 401`: wrong key in the secrets (6.5). `OpenRouter 402`: no credits left (section 7). Anything else: check the functions are deployed (6.6) and read *Edge Functions › agent-master › Logs*. |
| Background tasks stay *en file* (queued) | `private.config` is missing or wrong (6.7), or `CRON_SECRET` differs between the secret and `private.config`. A `401 unauthorised` in *agent-worker* logs confirms it. |
| A secret set with `secrets set --env-file` doesn’t work | Inline comments after a value are read as part of it. Set secrets with explicit `KEY=value` (6.5). |
| Agent results differ from the dashboard numbers | `src/domain` changed but the functions weren’t redeployed: `npm run fn:deploy`. |
| `npm run deploy` site shows a blank page | It was built without `VITE_SUPABASE_*`, or with wrong values: fix `.env`, deploy again. Open DevTools (`F12`) for the error. |
| Sign-up email links open `localhost` in production | Set *Site URL* and *Redirect URLs* to your Cloudflare URL (9.3). |
| The Supabase project is “paused” | Free projects pause after a week without activity. *Restore* it from the dashboard. |
| Fonts look different from the design | Aeonik is missing: see section 3. |

---

## 13. Project map

```
src/
  domain/          KPI engine: fields, 50 KPIs, aggregation, trends, Excel import, report model
                   (pure JS, shared with the server functions)
  stores/          Pinia state: data, filters, ui, auth, agent, report, prefs, toasts
  lib/             supabase client, data repository (cloud or local), agent context and UI tools,
                   SSE client, chart theme
  components/      layout (shell, sidebar, top bar, filters, command palette ⌘K, dashboard customizer)
                   ui · charts · entry (guided Saisie) · report (WYSIWYG template) · agent · settings
  pages/           Dashboard, Saisie, Rapport, Données, Social, Design, Équipe, Entité, Tendances,
                   Réglages, Login, shared report
  styles/          design tokens (KIBO palette, golden-ratio type scale), base, components
supabase/
  migrations/      the database, in 6 files (run in order)
  functions/       agent-master · agent-worker · agent-actions · _shared (LLM client, tools, engine…)
  config.toml      function settings (agent-worker has no JWT check: it uses CRON_SECRET)
docs/
  GUIDE.md         this guide
  supabase-setup.txt   every table, function and cron job + the full SQL
public/            static files (_headers, favicon, fonts/)
wrangler.jsonc     Cloudflare deployment settings
.env.example       template of every setting
```

---

## 14. Security checklist

- `.env` and `.env.local` are never committed (they are in `.gitignore`). Check with `git status` before every commit.
- Only **public** values go in `VITE_*` variables: they end up in the browser. The service_role key and the OpenRouter key never do.
- The OpenRouter key and `CRON_SECRET` live only in Supabase function secrets (and your `.env`).
- Every table has row-level security: what a user sees and edits depends on their role, for the agent too (it acts with the user's rights).
- Give OpenRouter keys a spending limit, and watch *Réglages › Consommation IA*.
- If a key leaks: revoke it at the provider, create a new one, `npx supabase secrets set …` again.
- Share links (*Partager*) are public to anyone who has them: give them an expiry date and revoke them when done.
