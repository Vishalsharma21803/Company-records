# Company Records

A private job-application tracker: every job, its stage, the tailored resume PDF, referral contacts with a ready-to-send message, recruiter emails from Gmail, and a full timeline, all on one screen.

Built with **Next.js 15 · TypeScript · Tailwind CSS v4 · Supabase Postgres**, deployed on **Vercel**. See [PLAN.md](PLAN.md) for the architecture and test plan.

## Features
- **Home (Today):** stats, a "needs attention" strip (due follow-ups, referrals to ask, unmatched emails), and a searchable, filterable table. Each row has **Apply ↗**, **Resume ⬇** and **Referral 👤** (person + message + Copy), plus inline stage and follow-up date.
- **Side panel:** edit everything; resumes (view, download, upload); referrals (copy, status); emails; job description; timeline.
- **Board:** kanban with drag and drop between stages.
- **Add job:** paste a link from any platform (LinkedIn, Naukri, Indeed, Wellfound, career sites…); the platform is auto-detected and duplicates are blocked.
- **Export:** one ZIP with CSVs of every table and all resume PDFs.
- **Settings → Job scraping:** pick Treg (default) or Bright Data for each job board, switch boards and extra sources on or off, and choose the Treg key. The dot scraper reads this (`app_settings.scraper`) at the start of every run and writes Bright Data status and Treg balances back (`app_settings.scraper_health`). A board set to Bright Data never switches to Treg on its own; if Bright Data is down it is skipped and reported. The Sources page labels each board with its current provider.
- Nothing is hard-deleted (archive + restore), and every change is written to the timeline.

## More than one person, each with their own AI
- **Accounts:** the owner keeps the login in the environment variables. **Settings → People** makes one-time invite links. Every other person gets a private database schema, and a query without a signed-in person fails instead of reading somebody's data.
- **Own keys only:** nobody but the owner can use the server's AI keys, Gmail, Slack link or dot queue.
- **Search rules:** Settings → Search rules (roles, skills, places, pay, limits), with history and undo. The person's AI can change them too. No PR needed.
- **AI connection:** `/api/mcp` with a token from Settings → Connect your AI. The [job-hunt plugin](plugins/job-hunt/README.md) runs the search on the person's own computer from Claude Code, Codex or Antigravity.
- **Instruction box:** write what you want done in the dashboard; your AI picks it up.

Design, decisions and test results: [docs/platform-plan.md](docs/platform-plan.md).

### Turning it on (once)
As the database owner: apply `db/migrations/013_platform_features.sql` to the tracker schema, then run `node scripts/platform-migrate.mjs`. Run that script again after any later table change, so private workspaces get it too. Until this is done the dashboard works as before and the new Settings sections say they aren't set up.

## Environment variables
| Name | Purpose |
|---|---|
| `DATABASE_URL` | Server-only Supabase **transaction pooler** URI (port 6543). Use the Production target in Vercel. |
| `PREVIEW_DATABASE_URL` | Optional separate test database URI for Vercel Preview, with `DB_SCHEMA` set to a `test*` schema. Previews without both settings return HTTP 503. |
| `APP_USERNAME` / `APP_PASSWORD` | Dashboard login |
| `SESSION_SECRET` | Random string used to sign the session cookie |
| `DB_SCHEMA` | Optional; defaults to `public` (tests use `test`) |

## Development
```bash
npm install
cp .env.example .env.local   # fill in values
npm run dev
```

## Database
`db/schema.sql` is idempotent. `worker/seed.py <schema>` applies it and seeds data.

The dashboard and workers connect to PostgreSQL directly. The project URL and role names identify the database, while the connection string contains its password. Share source without `.env.local`, deployment exports, or database backups. The Python workers use `DATABASE_URL` from their environment or the ignored `.env.local`.

Apply `db/migrations/008_server_only_access.sql` after the earlier migrations with the tracker schema first on the PostgreSQL search path. It enables row-level security and revokes Data API access to the tracker tables and event sequence. The dashboard connection and the dedicated answer queue role retain their existing access. For new tables, apply the same access restrictions when creating them.

For the production Vercel connection, apply `db/migrations/009_dashboard_role.sql`, then set a unique password and enable login for `company_records_app` outside the repo. Configure Vercel with that role's pooler URI. Keep the owner connection separate for migrations and test fixture setup.

### Rules v4 discovery, outreach and spend (`010_discovery_v4.sql`)

Apply `db/migrations/010_discovery_v4.sql` (additive: new nullable job and contact columns, plus `scrape_runs` and `treg_spend`, server-only like the other tables; on `public` it also grants the dashboard role). The scraper on dot fills the new fields:

- **Jobs:** discovery `source`, `apply_route`, `requisition_key`, open status with evidence and check time, fit status, experience status with the quoted JD line, skills matched/total, structured `verify_reasons`, the original hiring post (`lead_url`) and mirror links (`also_on`). Rows imported before v4 keep working: the UI falls back to the `[Verify …]` title tags.
- **Contacts** (`referrals`): `kind` (referral, recruiter, hiring manager, post author), work email and its verification status, evidence, email subject, alumni/tenure and a follow-up date. Marking a contact sent sets the follow-up five business days later (IST); a reply clears it.
- **Sources page** (`/sources`): daily target (15–25 verified fits), per-source scorecard with cost per verified fit, outreach funnel, Treg spend by account and workstream (missing charges are counted as unknown, never as $0) and recent runs.

`worker/db.py` pins the schema with a transaction-local `set_config` at the start of every transaction instead of a session `SET`, because the Supabase transaction pooler can reuse a server session across clients.

## Tests
```bash
npm run build
npx playwright test          # 19 end-to-end tests against an isolated `test` schema (reseeded each run)
python worker/tests/test_gmail_rules.py
npm run test:plugin          # the plugin's search engine: no network, no keys
npm run test:platform        # accounts, data separation, AI tools and new screens on a `test_plat` schema
```

## Worker (runs outside Vercel)
- `worker/gmail_sync.py`: read-only Gmail IMAP sync. Matches recruiter emails to companies, classifies them (application received, assessment, interview, rejection, offer) and moves the stage forward. Idempotent.
- `worker/daily_summary.py`: Slack-ready digest of follow-ups due, new emails, and applications with no reply.

## Dashboard workflow update

- Home’s **New emails** card opens matched and unmatched job mail. **Check Gmail** is an explicit, authenticated, read-only action. It uses Gmail’s stable message ID for deduplication, does not mark Gmail messages as read, and never sends email. Linking an unmatched email changes only its association, not the job stage.
- Set `GMAIL_ADDRESS`, `GMAIL_APP_PASSWORD`, and `SLACK_THREAD_URL` as server-only environment variables. After the new version is live and Gmail is verified, turn off the old Gmail polling schedule. The separate Slack follow-up summary does not read Gmail.
- Before rolling out, apply `db/migrations/002-workflow.sql` in the deployed schema. This preserves all existing records. Run `worker/backfill_listing_salary.py` to preview, then `--apply` to fill missing salaries from the existing scrape.
- On the next **user-requested** scrape, collect explicitly posted salary with currency, pay period and source URL where available. Store it in `jobs.salary_text` and `jobs.salary_source_url`; leave both empty if unverified. For shortlisted jobs, look for a verified current employee, attach their LinkedIn profile and write a short personalized draft in `referrals`. Leave unverified matches empty. Do not send drafts or schedule scraping.

## Test database isolation

Use a dedicated database for tests when available. Reset requires an explicit test-prefixed schema, qualifies every table name, and does not cascade. Worker and web database connections use only the selected schema and PostgreSQL’s system catalog, with no fallback to production. Never run a reset against the production schema.

### Written answers on the dot computer

Settings → AI for written answers → **dot computer · Antigravity** uses the Antigravity CLI already signed in on dot. Gemini remains the initial setting and the automatic fallback for Antigravity. Claude, OpenAI and OpenCode continue to use their API-key options. No CLI subscription credentials are copied to Vercel or the extension.

On dot, apply `db/migrations/005_dot_answer_queue.sql` to the dashboard schema. The worker (`worker/dot_answers.mjs`) answers with **Claude Code** (default), **Codex** or **Antigravity**, using the CLIs' own sign-ins on the dot computer, the same way dot answers in Slack. Each CLI runs with no tools, MCP servers, settings or memory files, in an empty temp folder, without app credentials in its environment. Codex uses its own sign-in folder (`~/.dot-answers/codex`, set up with `CODEX_HOME=~/.dot-answers/codex codex login --device-auth`), so another Codex login on the machine is never used. If the chosen engine fails, the worker tries Claude, then Antigravity, within the time left; Codex runs only when chosen. If no worker picks a request up within 4 s, the dashboard falls back to Gemini (`GEMINI_FALLBACKS` in `src/lib/settings.ts`) and says which AI answered.

Run the worker with `DOT_QUEUE_SCHEMA` set explicitly, `DOT_QUEUE_DATABASE_URL` pointing to a role with only queue-table access, a dedicated `DOT_QUEUE_SECRET` matching the app, and `NODE_EXTRA_CA_CERTS` set to the Supabase root CA. On dot this is handled by a supervisor script that restarts it within 5 s if it exits. `node worker/dot_answers.mjs --smoke[=claude|codex|antigravity]` checks one engine without the database. Never commit the environment file.

There is no inbound endpoint on dot. The dashboard encrypts each batch in the database, and deletes it after reading it or falling back. Expired batches are not processed. The worker never receives application-page cookies or the extension token and does not pass database credentials to the CLI. The shortest explicit character limit wins, otherwise the default is 500. Answers outside the limit, unsupported claims and invalid dropdown choices are left for review.

### Email triage (what needs attention)

Apply `db/migrations/006_email_triage.sql`. **Check Gmail** imports message text and sorts clear receipts and updates. Dot's supervised `worker/email_triage.mjs` process reviews the remaining messages with Antigravity and uses Gemini as backup. The worker needs its own server-side `DATABASE_URL`, `TRIAGE_SCHEMA` and the Supabase CA. Run `dot_workers.sh ensure` on dot to start both the triage and answer workers. The inbox shows when the triage heartbeat is stale and keeps failed messages available for review. The worker may advance the linked job stage and never writes to Gmail. Tests: `node --test worker/tests/email_triage.test.mjs`.

For a live integration test with fixture data, build the app, then run `DOT_LIVE_TEST=1 E2E_DB_SCHEMA=test_dot_answers npx playwright test e2e/dot-queue.spec.ts` with the test environment and Gemini key configured. This makes one Claude (on dot) and one Gemini request.
