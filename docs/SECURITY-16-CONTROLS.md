# 16-control security pass (Nov 30, 2026)

Scope: `server/` (Node/Express API). Static menu pages on GitHub Pages cannot set HTTP headers, sign requests, or hold secrets, so most controls do not apply there.

| # | Control | Status for `server/` |
|---|---------|----------------------|
| 1 | HMAC signing | Done. Every API call is signed (HMAC-SHA256 over method, URL, timestamp, nonce, body hash). The key is never sent. Client: `admin/signing.js`. |
| 2 | Replay protection | Done. Timestamp must be within 5 minutes and each nonce is accepted once (in memory, single instance; a restart clears nonces but the 5-minute window still applies). |
| 3 | Secret rotation | Partly done. Hardcoded fallback key removed, server refuses to start without API_KEY (24+ chars). Rotation = change env var and restart. The hardcoded key is removed from the admin client; the admin types the key at runtime (kept in sessionStorage only). The old key `lucca-secret-key` is still in git history and must be treated as burned. |
| 4 | TOTP 2FA | Not applicable: no user login in this server. |
| 5 | Step-up auth | Not applicable: no user login. |
| 6 | Session security | Not applicable: no cookies or sessions. |
| 7 | Brute force | Done. 10 bad keys per minute per IP, then 429. |
| 8 | Rate limiting | Done. 120 requests per minute per IP (in memory, single instance). |
| 9 | AI cost abuse | Not applicable: server makes no AI calls. |
| 10 | Prompt injection | Not applicable: no model calls. |
| 11 | Security headers | Done on the API (nosniff, frame deny, no-referrer, HSTS, CSP default-src none). Not possible on GitHub Pages. |
| 12 | Backup encryption | Done for backups: AES-256-GCM with a separate `BACKUP_KEY`. Live data files in server/data are still plain JSON. Restore: `server/restore-backup.js`. |
| 13 | Pre-destructive backup | Done. An encrypted copy of the store is made before every update, delete and sync merge. Backups are not pruned automatically. |
| 14 | Audit log | Done. `data/audit.log`, hash-chained JSON lines (writes, auth failures, backups, lockdown). No keys or bodies. `GET /api/admin/audit-verify` checks the chain. A hash chain detects edits, it does not stop someone with disk access from rewriting the whole file. |
| 15 | Dependency audit | Done. `npm audit` went from 3 vulnerabilities (1 critical) to 0. |
| 16 | Emergency lockdown | Done: signed `POST /api/admin/lockdown {"on":true}` (or `LOCKDOWN=1`) makes every call except /health return 503; persisted in `data/LOCKDOWN`. Revoking keys = change API_KEY and restart. |

Also changed: reads (GET) now need the API key (they were public and include users/employees), `/api/public-key` removed (it handed the write key to anyone), body limit 50mb -> 2mb, CORS limited to `ALLOWED_ORIGINS` (comma-separated env var).

Required env vars: `API_KEY` (24+ chars) and `BACKUP_KEY` (24+ chars, different from API_KEY). Optional: `ALLOWED_ORIGINS`, `DATA_DIR`, `LOCKDOWN=1`.

Admin panel: Settings tab, paste the API key and press save. It lasts for that browser tab only. The old `/api/public-key`, `/api/key` and hardcoded-key paths are gone.

Tests: `cd server && npm test` (35 checks, signed requests use the same `admin/signing.js` as the browser). The browser admin UI itself was not run in a real browser here.
