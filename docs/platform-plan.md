# Platform plan

Status: v2 (26 Dec 2026), after prototypes. The change log at the end says what they changed.

## Goal
Anyone invited can sign up, connect their own AI (Claude Code, Codex or Antigravity) and run a job search that is as strict as
the one dot runs for the owner, in any field. dot is not involved. Nobody can see anybody else's data, and nobody uses anybody else's keys.

## Parts
1. **Dashboard (Vercel + Supabase).** Accounts, one private database schema per user, Settings for every rule, instruction box, MCP endpoint.
2. **Plugin (runs on the user's computer).** One local MCP server + one skill, packaged for the three CLIs. It passes dashboard tools
   through and adds the search tools. Keys stay on that computer.
3. **Search engine (inside the plugin).** Job boards through Treg or Bright Data, free company boards, rules read from the user's Settings.

## Decisions
| Topic | Decision | Why |
|---|---|---|
| Data separation | One Postgres schema per user. No user context = the query fails | The app already isolates tests this way; the owner's data does not move |
| Login | Owner keeps the current login. Others sign up with a one-time invite code; scrypt password hash | No outside account service needed |
| Rules | One validated JSON document per user (`search_rules`), edited in Settings or by the user's AI, with history and undo | No PR to change a rule |
| Who decides fit | Code does the checks that must never be skipped (closed, duplicate, scam, location, experience, avoid words). The AI judges what is left and must give a reason | Works for any field; hard-coded stacks do not |
| Ready | The server refuses `ready` without proof the job is open, whatever the AI says | Same bar as today |
| Secrets | A non-owner never falls back to server environment keys, the owner's Gmail or the dot queue | Cost and privacy |
| Spending | Daily limit checked before every paid call, on the user's computer | A stop, not a report |
| Bright Data | One browser session at a time; no session header needed | Parallel pages got mixed up |
| Owner's current scraper | Not replaced. Only gets the Bright Data fix and the daily stop | His daily results must not change |

## Order
A. Database + tenant context → B. accounts → C. rules + setup + Settings UI → D. MCP endpoint → E. search engine → F. plugin → G. tests → PR.

## Tests that must pass
- Every API route and page runs inside a tenant context (checked by a test that reads the source).
- User B gets 404/empty for every one of user A's ids, through the UI API, the extension token and MCP.
- With no user context a query throws.
- A non-owner with no keys gets a clear message, never the owner's keys.
- Existing Playwright suite still passes.
- Replay of the 19 Dec run: at least 90% of the jobs that were accepted are kept.
- Sample people: Java developer, marketer, data analyst. Right jobs kept, wrong jobs dropped.
- Real installs in Claude Code, Codex and Antigravity.

## Change log: what the prototypes changed (v1 → v2)
| Prototype | Result | Change to the plan |
|---|---|---|
| 600 mixed queries over 6 private schemas through the live pooler | 600 right, 0 wrong. 45 of 60 connections in use | At most 2 connections per user, 10 s idle limit, least-used closed first |
| Reading the code for shared memory | Gmail sync kept one "in progress" result for everybody | Keyed by user; a test checks it |
| MCP endpoint with the official SDK, no session | Works, plain JSON replies | No extra MCP library |
| One plugin folder in three CLIs | Claude Code and Antigravity ran it. Antigravity rejects a root `.mcp.json`. Codex needs a relative path plus `cwd` | One MCP file per CLI; Claude's sits in `.claude-plugin/` |
| Codex real run | The Codex login available for testing is signed out | Install, server start and tool list are tested; the AI turn is not |
| Résumé PDF on the server | Works, 41 ms | Rendered in the dashboard from checked facts |
| Bright Data without a session header | Works: 60 jobs from one page | Header optional, one page at a time |
| New-user creation | The live database role cannot create schemas | One locked-down database function does it, for names of one fixed pattern only |
