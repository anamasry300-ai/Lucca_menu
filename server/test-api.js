// Spawns the server with a random key and a temp-free port, then checks the security behavior.
const { spawn } = require('child_process');
const crypto = require('crypto');
const KEY = crypto.randomBytes(24).toString('hex');
const PORT = 3900 + Math.floor(Math.random() * 90);
const BASE = `http://localhost:${PORT}`;
let failures = 0;
function check(name, cond) { console.log(`  ${cond ? 'PASS' : 'FAIL'} ${name}`); if (!cond) failures++; }
const sleep = ms => new Promise(r => setTimeout(r, ms));

async function run() {
    // 1. refuses to start without a key
    const bad = spawn('node', ['index.js'], { env: { ...process.env, API_KEY: '', PORT: '0' } });
    const code = await new Promise(r => bad.on('exit', r));
    check('refuses to start without API_KEY', code === 1);

    const srv = spawn('node', ['index.js'], { env: { ...process.env, API_KEY: KEY, PORT: String(PORT) }, stdio: 'ignore' });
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
        check('GET without key rejected', r.status === 401);
        r = await fetch(BASE + '/api/users', { headers: { 'x-api-key': KEY } });
        check('GET with key ok', r.ok);
        r = await fetch(BASE + '/api/tables', { method: 'POST', body: '{}', headers: { 'Content-Type': 'application/json' } });
        check('POST without key rejected', r.status === 401);
        r = await fetch(BASE + '/api/orders', { method: 'POST', body: JSON.stringify({ x: 'y'.repeat(3 * 1024 * 1024) }), headers: { 'Content-Type': 'application/json', 'x-api-key': KEY } });
        check('oversized body rejected', r.status === 413);
        r = await fetch(BASE + '/health', { headers: { Origin: 'https://evil.example' } });
        check('unknown origin gets no CORS header', !r.headers.get('access-control-allow-origin'));
        let got429 = false;
        for (let i = 0; i < 15; i++) { r = await fetch(BASE + '/api/users', { headers: { 'x-api-key': 'wrong' } }); if (r.status === 429) got429 = true; }
        check('repeated bad keys get 429', got429);
    } finally { srv.kill(); }
    console.log(failures ? `\n${failures} failed` : '\nall passed');
    process.exit(failures ? 1 : 0);
}
run();
