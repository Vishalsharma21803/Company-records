# job-hunt plugin

Lets your own AI (Claude Code, Codex or Antigravity) find jobs that fit you and manage them on your Company Records dashboard. It works for any field: everything it looks for comes from **Settings → Search rules**.

**Needs:** Python 3.9 or newer (`python3 --version`). Nothing else to install. Made for macOS and Linux; on Windows use WSL.

## Install
| AI | Commands |
|---|---|
| Claude Code | `claude plugin marketplace add Vishalsharma21803/Company-records` then `claude plugin install job-hunt@company-records` |
| Codex | `codex plugin marketplace add Vishalsharma21803/Company-records` then `codex plugin add job-hunt@company-records` |
| Antigravity | `git clone --depth 1 https://github.com/Vishalsharma21803/Company-records.git job-hunt-plugin` then `agy plugin install ./job-hunt-plugin/plugins/job-hunt` |

## Connect
1. On the dashboard: **Settings → Connect your AI → Create token**.
2. Ask your AI to "connect my job dashboard". It gives you one command to run in a terminal. Type the address, the token and (optional) your own Treg or Bright Data key there, never in the chat.
3. Say "set up my job search" and give it your résumé.

## What it costs
Company job boards, Himalayas, Remote OK, We Work Remotely and Hirist are free. Other boards are read through your own Treg or Bright Data account. Treg calls stop at your daily limit (**Settings → Search rules**, $1 to begin with), checked before every call. Bright Data doesn't report a price per call, so it isn't part of that limit.

## Where things are kept
`~/.company-records/` on your computer, readable only by you: keys (`config.json`), what was spent, and the last 15 searches. `python3 server/main.py connect --forget` removes the keys. Keys can also come from `COMPANY_RECORDS_TREG_KEY` and `COMPANY_RECORDS_BRIGHTDATA_KEY`.

## How it decides
1. The program finds jobs, drops clear mismatches (place, age, type, level, experience, your words to avoid, agencies, scams, repeats) and opens every job left to see whether it can still be applied to.
2. Your AI reads each remaining description and says fit, check or skip, with a reason.
3. The dashboard files it. "Ready" needs proof that the job is open, collected by the program. The AI can't supply that proof itself.

## For developers
`npm run test:plugin` runs the engine's tests (no network, no keys). `npm run test:platform` runs accounts, separation, tools and screens against a `test_plat` schema. The bundled page parser in `server/vendor/` is Beautiful Soup, Soup Sieve and typing_extensions, with their licences.
