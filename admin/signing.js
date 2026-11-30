// HMAC request signing for the Lucca API. The API key is typed by the admin at
// runtime, kept only in sessionStorage (cleared when the tab closes) and is
// never sent over the wire: each request carries a signature instead.
(function (root) {
    const enc = new TextEncoder();
    const hex = buf => Array.from(new Uint8Array(buf)).map(b => b.toString(16).padStart(2, '0')).join('');
    const subtle = () => (root.crypto || require('crypto').webcrypto).subtle;
    const rand = n => (root.crypto || require('crypto').webcrypto).getRandomValues(new Uint8Array(n));

    async function sha256Hex(text) { return hex(await subtle().digest('SHA-256', enc.encode(text))); }

    async function sign(key, method, path, ts, nonce, body) {
        const msg = [method.toUpperCase(), path, ts, nonce, await sha256Hex(body || '')].join('\n');
        const k = await subtle().importKey('raw', enc.encode(key), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
        return hex(await subtle().sign('HMAC', k, enc.encode(msg)));
    }

    const store = () => { try { return root.sessionStorage; } catch (e) { return null; } };
    const getKey = () => (store() && store().getItem('luccaApiKey')) || '';
    const setKey = k => { const s = store(); if (s) { if (k) s.setItem('luccaApiKey', k); else s.removeItem('luccaApiKey'); } };

    // path must start with "/" and include any query string.
    async function signedFetch(baseUrl, path, opts) {
        opts = opts || {};
        const key = opts.key || getKey();
        if (!key) throw new Error('API key not set');
        const method = (opts.method || 'GET').toUpperCase();
        const body = opts.body == null ? '' : (typeof opts.body === 'string' ? opts.body : JSON.stringify(opts.body));
        const ts = String(Date.now());
        const nonce = hex(rand(16));
        const headers = Object.assign({}, opts.headers || {}, {
            'x-timestamp': ts, 'x-nonce': nonce,
            'x-signature': await sign(key, method, path, ts, nonce, body)
        });
        if (body) headers['Content-Type'] = 'application/json';
        return fetch(baseUrl + path, { method, headers, body: body || undefined, signal: opts.signal, cache: 'no-store' });
    }

    const api = { sign, signedFetch, getKey, setKey, hasKey: () => !!getKey() };
    root.LuccaSign = api;
    if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
