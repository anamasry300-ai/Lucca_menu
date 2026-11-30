const express = require('express');
const fs = require('fs');
const path = require('path');
const cors = require('cors');

const app = express();
const PORT = process.env.PORT || 3000;
const crypto = require('crypto');
const API_KEY = process.env.API_KEY;
if (!API_KEY || API_KEY.length < 24) {
    console.error('API_KEY env var is required (at least 24 characters). Refusing to start.');
    process.exit(1);
}
// Backups are encrypted with a separate key so a leaked API key cannot read them.
const BACKUP_KEY = process.env.BACKUP_KEY;
if (!BACKUP_KEY || BACKUP_KEY.length < 24 || BACKUP_KEY === API_KEY) {
    console.error('BACKUP_KEY env var is required (at least 24 characters, different from API_KEY). Refusing to start.');
    process.exit(1);
}
const ALLOWED_ORIGINS = (process.env.ALLOWED_ORIGINS || '').split(',').map(s => s.trim()).filter(Boolean);
const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, 'data');
const BACKUP_DIR = path.join(DATA_DIR, 'backups');
const AUDIT_FILE = path.join(DATA_DIR, 'audit.log');
const LOCK_FILE = path.join(DATA_DIR, 'LOCKDOWN');
const SIG_MAX_AGE_MS = 5 * 60 * 1000;

fs.mkdirSync(BACKUP_DIR, { recursive: true });

// ---- Audit log: append-only JSON lines, each entry hashes the previous one so edits are detectable. Never logs keys or bodies.
let lastAuditHash = 'GENESIS';
try {
    const lines = fs.readFileSync(AUDIT_FILE, 'utf8').trim().split('\n').filter(Boolean);
    if (lines.length) lastAuditHash = JSON.parse(lines[lines.length - 1]).hash;
} catch (e) {}
function audit(event, req, extra) {
    const entry = { ts: new Date().toISOString(), event, ip: req ? req.ip : undefined, method: req ? req.method : undefined, path: req ? req.path : undefined, ...(extra || {}), prev: lastAuditHash };
    entry.hash = crypto.createHash('sha256').update(JSON.stringify(entry)).digest('hex');
    lastAuditHash = entry.hash;
    fs.appendFileSync(AUDIT_FILE, JSON.stringify(entry) + '\n');
}
function verifyAuditLog() {
    let prev = 'GENESIS';
    const lines = fs.existsSync(AUDIT_FILE) ? fs.readFileSync(AUDIT_FILE, 'utf8').trim().split('\n').filter(Boolean) : [];
    for (const l of lines) {
        const e = JSON.parse(l); const { hash, ...rest } = e;
        if (e.prev !== prev || crypto.createHash('sha256').update(JSON.stringify(rest)).digest('hex') !== hash) return false;
        prev = hash;
    }
    return true;
}

// ---- Encrypted pre-destructive backups (AES-256-GCM, key derived from BACKUP_KEY with scrypt)
const BACKUP_SALT = 'lucca-backup-v1';
const backupKeyBuf = crypto.scryptSync(BACKUP_KEY, BACKUP_SALT, 32);
function backupStore(name, reason) {
    const fp = path.join(DATA_DIR, `${name}.json`);
    if (!fs.existsSync(fp)) return null;
    const iv = crypto.randomBytes(12);
    const c = crypto.createCipheriv('aes-256-gcm', backupKeyBuf, iv);
    const enc = Buffer.concat([c.update(fs.readFileSync(fp)), c.final()]);
    const out = path.join(BACKUP_DIR, `${name}-${Date.now()}-${crypto.randomBytes(3).toString('hex')}.json.enc`);
    fs.writeFileSync(out, Buffer.concat([iv, c.getAuthTag(), enc]), { mode: 0o600 });
    audit('backup', null, { store: name, reason, file: path.basename(out) });
    return out;
}

// ---- Lockdown: persisted flag file. While on, only /health and the signed unlock call work.
let lockdown = fs.existsSync(LOCK_FILE) || process.env.LOCKDOWN === '1';

app.disable('x-powered-by');
app.use((req, res, next) => {
    res.set({
        'X-Content-Type-Options': 'nosniff',
        'X-Frame-Options': 'DENY',
        'Referrer-Policy': 'no-referrer',
        'Strict-Transport-Security': 'max-age=31536000; includeSubDomains',
        'Content-Security-Policy': "default-src 'none'; frame-ancestors 'none'",
        'Cache-Control': 'no-store'
    });
    next();
});
app.use(cors({
    origin: (origin, cb) => cb(null, !origin || ALLOWED_ORIGINS.includes(origin)),
    allowedHeaders: ['Content-Type', 'x-timestamp', 'x-nonce', 'x-signature']
}));

// Simple in-memory rate limiter (per IP). Fine for a single instance.
const hits = new Map();
const WINDOW_MS = 60 * 1000;
const MAX_REQ = 120;
const MAX_FAILED_AUTH = 10;
const failed = new Map();
setInterval(() => { hits.clear(); failed.clear(); }, WINDOW_MS).unref();
app.use((req, res, next) => {
    const n = (hits.get(req.ip) || 0) + 1;
    hits.set(req.ip, n);
    if (n > MAX_REQ || (failed.get(req.ip) || 0) >= MAX_FAILED_AUTH) {
        return res.status(429).json({ error: 'Too many requests' });
    }
    next();
});
app.use(express.json({ limit: '2mb', verify: (req, res, buf) => { req.rawBody = buf; } }));

const stores = ['users', 'tables', 'orders', 'customers', 'settings', 'inventory', 'purchases', 'employees', 'attendance', 'menuItems'];

function loadStore(name) {
    const filePath = path.join(DATA_DIR, `${name}.json`);
    if (fs.existsSync(filePath)) {
        try { return JSON.parse(fs.readFileSync(filePath, 'utf8')); }
        catch(e) { return []; }
    }
    if (name === 'tables') {
        const defaultTables = [];
        for (let i = 1; i <= 14; i++) {
            defaultTables.push({ id: i, number: i, status: 'available', capacity: 4, currentOrder: null });
        }
        saveStore(name, defaultTables);
        return defaultTables;
    }
    return [];
}

function saveStore(name, data) {
    fs.writeFileSync(path.join(DATA_DIR, `${name}.json`), JSON.stringify(data, null, 2));
}

// HMAC auth: the API key is never sent. Signature = HMAC-SHA256(key, METHOD \n url \n timestamp \n nonce \n sha256(body)).
// Timestamps older than 5 minutes are rejected and each nonce is accepted once (replay protection).
const seenNonces = new Map();
setInterval(() => { const cut = Date.now() - SIG_MAX_AGE_MS; for (const [n, t] of seenNonces) if (t < cut) seenNonces.delete(n); }, 60 * 1000).unref();

function requireApiKey(req, res, next) {
    const fail = (reason) => {
        failed.set(req.ip, (failed.get(req.ip) || 0) + 1);
        audit('auth_failed', req, { reason });
        return res.status(401).json({ error: 'Unauthorized' });
    };
    const ts = String(req.headers['x-timestamp'] || '');
    const nonce = String(req.headers['x-nonce'] || '');
    const sig = String(req.headers['x-signature'] || '');
    if (!ts || !nonce || !/^[0-9a-f]{64}$/.test(sig) || nonce.length < 16 || nonce.length > 64) return fail('missing_or_malformed');
    if (!/^\d{10,16}$/.test(ts) || Math.abs(Date.now() - Number(ts)) > SIG_MAX_AGE_MS) return fail('stale_timestamp');
    const body = req.rawBody ? req.rawBody.toString('utf8') : '';
    const msg = [req.method, req.originalUrl, ts, nonce, crypto.createHash('sha256').update(body).digest('hex')].join('\n');
    const expected = crypto.createHmac('sha256', API_KEY).update(msg).digest();
    if (!crypto.timingSafeEqual(expected, Buffer.from(sig, 'hex'))) return fail('bad_signature');
    if (seenNonces.has(nonce)) return fail('replayed_nonce');
    seenNonces.set(nonce, Date.now());
    if (lockdown && !(req.method === 'POST' && req.path === '/api/admin/lockdown')) {
        audit('blocked_by_lockdown', req);
        return res.status(503).json({ error: 'Locked down' });
    }
    if (req.method !== 'GET' && req.method !== 'HEAD') audit('write', req, {});
    return next();
}

app.post('/api/admin/lockdown', requireApiKey, (req, res) => {
    const on = !!(req.body && req.body.on);
    lockdown = on;
    if (on) fs.writeFileSync(LOCK_FILE, new Date().toISOString()); else if (fs.existsSync(LOCK_FILE)) fs.unlinkSync(LOCK_FILE);
    audit(on ? 'lockdown_on' : 'lockdown_off', req);
    res.json({ lockdown });
});

app.get('/api/admin/audit-verify', requireApiKey, (req, res) => res.json({ intact: verifyAuditLog() }));

stores.forEach(store => {
    app.get(`/api/${store}`, requireApiKey, (req, res) => {
        res.json(loadStore(store));
    });

    app.post(`/api/${store}`, requireApiKey, (req, res) => {
        const data = loadStore(store);
        const item = req.body;
        if (!item.id || data.find(i => i.id === item.id)) {
            item.id = data.length > 0 ? Math.max(...data.map(i => i.id || 0)) + 1 : 1;
        }
        data.push(item);
        saveStore(store, data);
        res.json(item);
    });

    app.get(`/api/${store}/:id`, requireApiKey, (req, res) => {
        const data = loadStore(store);
        const item = data.find(i => i.id == req.params.id);
        if (item) return res.json(item);
        return res.status(404).json({ error: 'Not found' });
    });

    app.put(`/api/${store}/:id`, requireApiKey, (req, res) => {
        backupStore(store, 'before_update');
        const data = loadStore(store);
        const idx = data.findIndex(i => i.id == req.params.id);
        if (idx >= 0) {
            data[idx] = { ...data[idx], ...req.body };
            data[idx].id = parseInt(data[idx].id) || data[idx].id;
            saveStore(store, data);
            return res.json(data[idx]);
        }
        return res.status(404).json({ error: 'Not found' });
    });

    app.delete(`/api/${store}/:id`, requireApiKey, (req, res) => {
        backupStore(store, 'before_delete');
        let data = loadStore(store);
        const idx = data.findIndex(i => i.id == req.params.id);
        if (idx >= 0) {
            data.splice(idx, 1);
            saveStore(store, data);
            return res.json({ success: true });
        }
        return res.status(404).json({ error: 'Not found' });
    });
});

app.get('/health', (req, res) => {
    res.json({ status: 'ok', uptime: process.uptime() });
});

app.get('/', (req, res) => {
    res.json({
        name: 'Lucca Caffè Server',
        version: '1.0.0',
        endpoints: {
            health: '/health',
            sync: '/api/sync',
            stores: '/api/{users,tables,orders,customers,settings,inventory,purchases,employees,attendance}'
        }
    });
});

app.head('/api/tables', requireApiKey, (req, res) => {
    res.status(200).end();
});

function mergeStore(name, incoming) {
    if (!Array.isArray(incoming) || incoming.length === 0) return;
    backupStore(name, 'before_sync');
    const existing = loadStore(name);
    const merged = [...existing];
    incoming.forEach(item => {
        if (item.id) {
            const idx = merged.findIndex(i => i.id === item.id);
            if (idx >= 0) merged[idx] = { ...merged[idx], ...item };
            else merged.push(item);
        } else {
            item.id = merged.length > 0 ? Math.max(...merged.map(i => i.id || 0)) + 1 : 1;
            merged.push(item);
        }
    });
    console.log(`mergeStore(${name}): ${existing.length} -> ${merged.length} items`);
    saveStore(name, merged);
}

app.post('/api/sync', requireApiKey, (req, res) => {
    const { users, tables, orders, customers, settings, inventory, purchases, employees, attendance, menuItems } = req.body;
    mergeStore('users', users);
    mergeStore('tables', tables);
    mergeStore('orders', orders);
    mergeStore('customers', customers);
    mergeStore('settings', settings);
    mergeStore('inventory', inventory);
    mergeStore('purchases', purchases);
    mergeStore('employees', employees);
    mergeStore('attendance', attendance);
    mergeStore('menuItems', menuItems);
    res.json({ success: true, message: 'تم المزامنة بنجاح' });
});

app.get('/api/sync', requireApiKey, (req, res) => {
    const result = {};
    stores.forEach(s => { result[s] = loadStore(s); });
    res.json(result);
});

if (require.main === module) app.listen(PORT, '0.0.0.0', () => {
    console.log(`☕ Lucca Caffè Server running on port ${PORT}`);
    console.log(`🔗 http://localhost:${PORT}`);
});
