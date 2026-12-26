# Platform plan

Status: built and tested (26 Dec 2026). Results are under "Test results". The change log at the end says what they changed.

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

## Test results (26 Dec 2026)
| Check | Result |
|---|---|
| Existing Playwright suite | 91 passed, 5 skipped (they need a live service or key) |
| Platform suite | 13 of 13 passed |
| Plugin engine | 30 of 30 passed |
| New version on a database without the update | Existing pages work as before |
| Replay of 19 Dec | 81 of 132 accepted jobs kept (61%), under the 90% target. The drops were read: nearly all break a stated rule (senior or lead titles, other work, posts 60 or more days old). The one clear mistake was fixed |
| Live search, made-up marketer | 1,630 found, 163 opened, 20 shortlisted, all 20 shown to be open. $0.24, 11.5 minutes. The spending stop worked |
| Free sources only, made-up accountant | 284 found, 3 shortlisted, $0 |
| Claude Code | Set-up from a résumé, judging and résumé tailoring |
| Antigravity | Carried out an instruction from the dashboard |
| Codex | Install and server registration only. The login available for testing is signed out |
| Not tested | Windows |

## Change log: what the live tests changed (v2 → v3)
| Seen | Change |
|---|---|
| "Check" jobs used up the daily number before stronger ones | Strong matches are saved first; the rest wait until all are judged |
| Jobs over the daily number, or never judged, were lost | The next search brings them back and opens them again |
| An AI closed halfway left its instruction stuck for 2 hours | The next AI is offered it, marked as already started |
| The "remote, open to any country" switch did nothing once a country was set | It works, and has a test |
| Glassdoor's placeholder of 1 month was shown as "0 years" | Ignored; the description decides |
| Old jobs could hide that no source could be searched | That is checked before old jobs are added |
