// Spawns the server with random keys, a temp data dir and a free-ish port, then checks the security behavior.
// Requests are signed with the same admin/signing.js the browser admin panel uses.
const { spawn } = require('child_process');
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const Sign = require('../admin/signing.js');
const KEY = crypto.randomBytes(24).toString('hex');
const BKEY = crypto.randomBytes(24).toString('hex');
const PORT = 3900 + Math.floor(Math.random() * 90);
const BASE = `http://localhost:${PORT}`;
const DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'lucca-test-'));
let failures = 0;
function check(name, cond) { console.log(`  ${cond ? 'PASS' : 'FAIL'} ${name}`); if (!cond) failures++; }
const sleep = ms => new Promise(r => setTimeout(r, ms));
const call = (p, o) => Sign.signedFetch(BASE, p, Object.assign({ key: KEY }, o));
const env = (extra) => ({ ...process.env, API_KEY: KEY, BACKUP_KEY: BKEY, PORT: String(PORT), DATA_DIR: DATA, ...extra });

async function run() {
    for (const [label, e] of [['API_KEY', { API_KEY: '' }], ['BACKUP_KEY', { BACKUP_KEY: '' }], ['BACKUP_KEY different from API_KEY', { BACKUP_KEY: KEY }]]) {
        const bad = spawn('node', ['index.js'], { env: env({ PORT: '0', ...e }), stdio: 'ignore' });
        const code = await new Promise(r => bad.on('exit', r));
        check(`refuses to start without valid ${label}`, code === 1);
    }

    const srv = spawn('node', ['index.js'], { env: env({}), stdio: 'ignore' });
    try {
        for (let i = 0; i < 30; i++) { try { await fetch(BASE + '/health'); break; } catch { await sleep(100); } }
        let r = await fetch(BASE + '/health');
        check('health is public', r.ok);
        check('nosniff header', r.headers.get('x-content-type-options') === 'nosniff');
        check('frame deny header', r.headers.get('x-frame-options') === 'DENY');
        check('no x-powered-by', !r.headers.get('x-powered-by'));
        r = await fetch(BASE + '/api/public-key');
        check('public-key endpoint removed', r.status === 404 || r.status === 401);
        r = await fetch(BASE + '/api/users');
        check('unsigned GET rejected', r.status === 401);
        r = await fetch(BASE + '/api/users', { headers: { 'x-api-key': KEY } });
        check('plain x-api-key no longer accepted', r.status === 401);

        // HMAC
        r = await call('/api/users');
        check('signed GET ok', r.ok);
        r = await call('/api/users', { key: 'x'.repeat(48) });
        check('wrong key signature rejected', r.status === 401);
        r = await call('/api/orders', { method: 'POST', body: { id: 1, total: 10 } });
        check('signed POST ok', r.ok);

        // tampering: sign one body, send another
        const ts = String(Date.now()), nonce = crypto.randomBytes(16).toString('hex');
        const sig = await Sign.sign(KEY, 'POST', '/api/orders', ts, nonce, JSON.stringify({ id: 2 }));
        r = await fetch(BASE + '/api/orders', { method: 'POST', body: JSON.stringify({ id: 3 }), headers: { 'Content-Type': 'application/json', 'x-timestamp': ts, 'x-nonce': nonce, 'x-signature': sig } });
        check('tampered body rejected', r.status === 401);
        // path binding
        const n2 = crypto.randomBytes(16).toString('hex');
        const sig2 = await Sign.sign(KEY, 'GET', '/api/users', ts, n2, '');
        r = await fetch(BASE + '/api/orders', { headers: { 'x-timestamp': ts, 'x-nonce': n2, 'x-signature': sig2 } });
        check('signature bound to path', r.status === 401);

        // replay
        const n3 = crypto.randomBytes(16).toString('hex'), ts3 = String(Date.now());
        const h3 = { 'x-timestamp': ts3, 'x-nonce': n3, 'x-signature': await Sign.sign(KEY, 'GET', '/api/users', ts3, n3, '') };
        r = await fetch(BASE + '/api/users', { headers: h3 });
        const first = r.status;
        r = await fetch(BASE + '/api/users', { headers: h3 });
        check('first use accepted, identical replay rejected', first === 200 && r.status === 401);
        // stale
        const n4 = crypto.randomBytes(16).toString('hex'), ts4 = String(Date.now() - 10 * 60 * 1000);
        r = await fetch(BASE + '/api/users', { headers: { 'x-timestamp': ts4, 'x-nonce': n4, 'x-signature': await Sign.sign(KEY, 'GET', '/api/users', ts4, n4, '') } });
        check('stale timestamp rejected', r.status === 401);

        // pre-destructive encrypted backup
        r = await call('/api/orders/1', { method: 'DELETE' });
        check('signed DELETE ok', r.ok);
        const backups = fs.readdirSync(path.join(DATA, 'backups')).filter(f => f.startsWith('orders-'));
        check('backup file created before delete', backups.length >= 1);
        const bf = path.join(DATA, 'backups', backups[backups.length - 1]);
        check('backup is not plaintext', !fs.readFileSync(bf).toString('latin1').includes('"total"'));
        const { execFileSync } = require('child_process');
        const dec = execFileSync('node', ['restore-backup.js', bf], { env: { ...process.env, BACKUP_KEY: BKEY } }).toString();
        check('backup restores with BACKUP_KEY and has the deleted order', dec.includes('"total": 10'));
        let wrongFailed = false;
        try { execFileSync('node', ['restore-backup.js', bf], { env: { ...process.env, BACKUP_KEY: KEY }, stdio: 'ignore' }); } catch { wrongFailed = true; }
        check('backup does not decrypt with API_KEY', wrongFailed);

        // audit log
        const log = fs.readFileSync(path.join(DATA, 'audit.log'), 'utf8');
        check('audit log has writes, failures and backups', ['"write"', '"auth_failed"', '"backup"'].every(x => log.includes(x)));
        check('audit log has no key material', !log.includes(KEY) && !log.includes(BKEY));
        r = await call('/api/admin/audit-verify');
        check('audit chain verifies', (await r.json()).intact === true);
        const lines = log.trim().split('\n'); lines[1] = lines[1].replace(/"ts":"[^"]*"/, '"ts":"1999-01-01T00:00:00.000Z"');
        // tamper the live file and re-verify
        const orig = fs.readFileSync(path.join(DATA, 'audit.log'), 'utf8');
        fs.writeFileSync(path.join(DATA, 'audit.log'), lines.join('\n') + '\n');
        r = await call('/api/admin/audit-verify');
        check('edited audit log is detected', (await r.json()).intact === false);
        fs.writeFileSync(path.join(DATA, 'audit.log'), orig);

        // lockdown
        r = await call('/api/admin/lockdown', { method: 'POST', body: { on: true } });
        check('lockdown on', r.ok && (await r.json()).lockdown === true);
        r = await call('/api/users');
        check('reads blocked in lockdown (503)', r.status === 503);
        r = await call('/api/orders', { method: 'POST', body: { id: 9 } });
        check('writes blocked in lockdown (503)', r.status === 503);
        r = await fetch(BASE + '/health');
        check('health still up in lockdown', r.ok);
        check('lockdown flag persisted to disk', fs.existsSync(path.join(DATA, 'LOCKDOWN')));
        r = await call('/api/admin/lockdown', { method: 'POST', body: { on: false } });
        r = await call('/api/users');
        check('lockdown off restores access', r.ok);

        r = await call('/api/orders', { method: 'POST', body: { x: 'y'.repeat(3 * 1024 * 1024) } });
        check('oversized body rejected', r.status === 413);
        r = await fetch(BASE + '/health', { headers: { Origin: 'https://evil.example' } });
        check('unknown origin gets no CORS header', !r.headers.get('access-control-allow-origin'));
        let got429 = false;
        for (let i = 0; i < 15; i++) { r = await fetch(BASE + '/api/users', { headers: { 'x-signature': 'bad' } }); if (r.status === 429) got429 = true; }
        check('repeated bad signatures get 429', got429);
    } finally { srv.kill(); fs.rmSync(DATA, { recursive: true, force: true }); }
    console.log(failures ? `\n${failures} failed` : '\nall passed');
    process.exit(failures ? 1 : 0);
}
run();
