# 16-control security pass (Nov 30, 2026)

Scope: `server/` (Node/Express API). Static menu pages on GitHub Pages cannot set HTTP headers, sign requests, or hold secrets, so most controls do not apply there.

| # | Control | Status for `server/` |
|---|---------|----------------------|
| 1 | HMAC signing | Not done. Needs client changes (admin/database.js). |
| 2 | Replay protection | Not done. Depends on #1. |
| 3 | Secret rotation | Partly done. Hardcoded fallback key removed, server refuses to start without API_KEY (24+ chars). Rotation = change env var and restart. The old key `lucca-secret-key` is still hardcoded in admin/admin.html and admin/database.js and must be treated as burned. |
| 4 | TOTP 2FA | Not applicable: no user login in this server. |
| 5 | Step-up auth | Not applicable: no user login. |
| 6 | Session security | Not applicable: no cookies or sessions. |
| 7 | Brute force | Done. 10 bad keys per minute per IP, then 429. |
| 8 | Rate limiting | Done. 120 requests per minute per IP (in memory, single instance). |
| 9 | AI cost abuse | Not applicable: server makes no AI calls. |
| 10 | Prompt injection | Not applicable: no model calls. |
| 11 | Security headers | Done on the API (nosniff, frame deny, no-referrer, HSTS, CSP default-src none). Not possible on GitHub Pages. |
| 12 | Backup encryption | Not done. Data is plain JSON files in server/data. |
| 13 | Pre-destructive backup | Not done. |
| 14 | Audit log | Not done. |
| 15 | Dependency audit | Done. `npm audit` went from 3 vulnerabilities (1 critical) to 0. |
| 16 | Emergency lockdown | Not done. Stopping the service or rotating API_KEY is the manual switch. |

Also changed: reads (GET) now need the API key (they were public and include users/employees), `/api/public-key` removed (it handed the write key to anyone), body limit 50mb -> 2mb, CORS limited to `ALLOWED_ORIGINS` (comma-separated env var).

Breaking change: the old admin client calls `/api/public-key` and falls back to the hardcoded key. It will not work against this server until the key is entered by hand in the client.
