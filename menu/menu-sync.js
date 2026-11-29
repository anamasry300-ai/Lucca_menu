// Lucca menu sync: makes admin edits reach every customer through Supabase.
// One row (table menu_state, id = 'main') holds all admin edits as JSON.
// Customers only read it. Only the signed-in admin can write (see docs/SUPABASE_SETUP_AR.md).
// Not configured -> everything stays in localStorage, as before.
(function () {
    const cfg = window.LUCCA_SUPABASE || {};
    const URL_ = String(cfg.url || '').replace(/\/+$/, '');
    const ANON = String(cfg.anonKey || '');
    const enabled = /^(https:\/\/[^/]+|http:\/\/(localhost|127\.0\.0\.1)(:\d+)?)$/.test(URL_) && ANON.length > 20;
    const CACHE_KEY = 'lucca-menu-remote-v1';
    const SESSION_KEY = 'lucca-menu-admin-session-v1';
    const SYNCED = new Set([
        'lucca-public-menu-overrides-v1', 'lucca-menu-categories-v1', 'lucca-menu-location-v1',
        'lucca-menu-settings-v1', 'lucca-menu-publish-v1'
    ]);
    const POLL_MS = 60000;

    function loadCache() {
        try { const c = JSON.parse(localStorage.getItem(CACHE_KEY) || 'null'); if (c && c.doc) return c; } catch (_) { /* ignore */ }
        return { doc: {}, dirty: false };
    }
    let cache = loadCache();
    let status = enabled ? 'public' : 'off';
    let pushTimer = null, pushing = false, statusNote = '';

    function saveCache() { try { localStorage.setItem(CACHE_KEY, JSON.stringify(cache)); } catch (_) { /* ignore */ } }
    function setStatus(s, note) {
        status = s; statusNote = note || '';
        const el = document.getElementById('menuSyncStatus');
        if (el) el.innerHTML = statusHtml();
        if (typeof updateAdminStatus === 'function') { try { updateAdminStatus(); } catch (_) { /* ignore */ } }
    }
    function getSession() { try { return JSON.parse(localStorage.getItem(SESSION_KEY) || 'null'); } catch (_) { return null; } }
    function setSession(s) {
        if (s) localStorage.setItem(SESSION_KEY, JSON.stringify(s)); else localStorage.removeItem(SESSION_KEY);
    }
    function esc(v) { return String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#039;' }[c])); }

    async function refreshSession() {
        const s = getSession();
        if (!s || !s.refresh_token) return null;
        try {
            const res = await fetch(`${URL_}/auth/v1/token?grant_type=refresh_token`, {
                method: 'POST', headers: { apikey: ANON, 'Content-Type': 'application/json' },
                body: JSON.stringify({ refresh_token: s.refresh_token })
            });
            if (!res.ok) { setSession(null); return null; }
            const j = await res.json();
            const ns = { access_token: j.access_token, refresh_token: j.refresh_token, email: s.email, expires_at: Date.now() + (j.expires_in || 3600) * 1000 };
            setSession(ns);
            return ns;
        } catch (_) { return s; }
    }
    async function validToken() {
        let s = getSession();
        if (!s) return null;
        if (s.expires_at && s.expires_at - Date.now() < 60000) s = await refreshSession();
        return s ? s.access_token : null;
    }

    async function fetchRemote() {
        if (!enabled) return false;
        try {
            const res = await fetch(`${URL_}/rest/v1/menu_state?id=eq.main&select=doc`, { headers: { apikey: ANON, Authorization: 'Bearer ' + ANON }, cache: 'no-store' });
            if (!res.ok) return false;
            const rows = await res.json();
            if (!Array.isArray(rows) || !rows.length) return true; // nothing published yet
            if (cache.dirty) return true; // do not overwrite unsent admin edits
            const doc = rows[0].doc || {};
            if (JSON.stringify(doc) !== JSON.stringify(cache.doc)) {
                cache.doc = doc; saveCache();
                if (typeof window.__menuSyncRender === 'function') window.__menuSyncRender();
            }
            return true;
        } catch (_) { return false; }
    }

    async function push() {
        if (!enabled || pushing) return;
        const token = await validToken();
        if (!token) { setStatus('needlogin'); return; }
        pushing = true; setStatus('saving');
        try {
            const send = tok => fetch(`${URL_}/rest/v1/menu_state?on_conflict=id`, {
                method: 'POST',
                headers: { apikey: ANON, Authorization: 'Bearer ' + tok, 'Content-Type': 'application/json', Prefer: 'resolution=merge-duplicates,return=minimal' },
                body: JSON.stringify([{ id: 'main', doc: cache.doc, updated_at: new Date().toISOString() }])
            });
            let res = await send(token);
            if (res.status === 401) { const s = await refreshSession(); if (s) res = await send(s.access_token); }
            if (res.ok) { cache.dirty = false; saveCache(); setStatus('saved'); }
            else if (res.status === 401 || res.status === 403) setStatus('error', 'هذا الحساب غير مسموح له بالنشر (راجع خطوة السياسة في ملف الإعداد).');
            else setStatus('error', 'فشل الحفظ (' + res.status + ')');
        } catch (_) { setStatus('error', 'لا يوجد اتصال بالإنترنت. التعديل محفوظ هنا وسيُرسل لاحقًا.'); }
        pushing = false;
    }
    function schedulePush() {
        clearTimeout(pushTimer);
        if (!getSession()) { setStatus('needlogin'); return; }
        pushTimer = setTimeout(push, 700);
    }

    const LuccaMenuSync = {
        enabled,
        isSynced(key) { return enabled && SYNCED.has(key); },
        get(key, fallback) {
            if (!this.isSynced(key)) return undefined;
            return cache.doc[key] === undefined ? fallback : cache.doc[key];
        },
        set(key, value) {
            if (!this.isSynced(key)) return false;
            cache.doc[key] = value; cache.dirty = true; saveCache(); schedulePush();
            return true;
        },
        remove(key) {
            if (!this.isSynced(key)) return false;
            delete cache.doc[key]; cache.dirty = true; saveCache(); schedulePush();
            return true;
        },
        isSignedIn() { return !!getSession(); },
        email() { const s = getSession(); return s ? s.email : ''; },
        fetchRemote, push,
        async signIn(email, password) {
            const res = await fetch(`${URL_}/auth/v1/token?grant_type=password`, {
                method: 'POST', headers: { apikey: ANON, 'Content-Type': 'application/json' },
                body: JSON.stringify({ email, password })
            });
            if (!res.ok) throw new Error('البريد أو كلمة المرور غير صحيحة');
            const j = await res.json();
            setSession({ access_token: j.access_token, refresh_token: j.refresh_token, email, expires_at: Date.now() + (j.expires_in || 3600) * 1000 });
            // First use: nothing published yet -> publish what this browser already has.
            const probe = await fetch(`${URL_}/rest/v1/menu_state?id=eq.main&select=id`, { headers: { apikey: ANON, Authorization: 'Bearer ' + ANON }, cache: 'no-store' }).then(r => r.json()).catch(() => null);
            if (Array.isArray(probe) && !probe.length) {
                SYNCED.forEach(k => {
                    if (cache.doc[k] === undefined) {
                        try { const v = JSON.parse(localStorage.getItem(k) || 'null'); if (v !== null) cache.doc[k] = v; } catch (_) { /* ignore */ }
                    }
                });
                cache.dirty = true; saveCache();
            }
            if (cache.dirty) await push(); else { await fetchRemote(); setStatus('saved'); }
        },
        signOut() { setSession(null); setStatus('public'); },
        statusHtml: () => statusHtml(),
        panelHtml() {
            if (!enabled) {
                return `<div class="section-card" id="menuSyncBox"><strong>⚠️ النشر للزبائن غير مفعّل.</strong>
                    <div id="menuSyncStatus" style="margin-top:4px;color:var(--coffee-300);">التعديلات تظهر على هذا المتصفح فقط. لتصل لكل الزبائن اتبع <code>docs/SUPABASE_SETUP_AR.md</code> ثم املأ <code>menu/supabase-config.js</code>.</div></div>`;
            }
            const signed = getSession();
            const form = signed
                ? `<button class="admin-btn admin-btn-sm admin-btn-secondary" onclick="LuccaMenuSync.push()">📤 نشر الآن</button>
                   <button class="admin-btn admin-btn-sm admin-btn-secondary" onclick="LuccaMenuSync.signOut();renderMenuEditor()">خروج (${esc(signed.email)})</button>`
                : `<input id="menuSyncEmail" class="admin-input md" dir="ltr" placeholder="البريد" autocomplete="username">
                   <input id="menuSyncPass" class="admin-input md" dir="ltr" type="password" placeholder="كلمة المرور" autocomplete="current-password">
                   <button class="admin-btn admin-btn-sm admin-btn-primary" onclick="menuSyncLogin()">دخول للنشر</button>`;
            return `<div class="section-card" id="menuSyncBox" style="display:flex;gap:8px;flex-wrap:wrap;align-items:center;">
                <strong>🌐 النشر للزبائن:</strong><span id="menuSyncStatus">${statusHtml()}</span>
                <div style="display:flex;gap:6px;flex-wrap:wrap;">${form}</div></div>`;
        }
    };

    function statusHtml() {
        switch (status) {
            case 'off': return 'غير مفعّل';
            case 'public': return getSession() ? 'جاهز' : 'سجّل الدخول لتنشر تعديلاتك';
            case 'needlogin': return '<span style="color:#f08b78;">التعديلات محفوظة هنا فقط. سجّل الدخول ليراها الزبائن.</span>';
            case 'saving': return 'جاري النشر...';
            case 'saved': return '<span style="color:var(--gold);">✅ منشور. الزبائن يرونه خلال دقيقة.</span>';
            case 'error': return `<span style="color:#f08b78;">${esc(statusNote)}</span>`;
            default: return '';
        }
    }

    window.LuccaMenuSync = LuccaMenuSync;
    window.menuSyncLogin = async function () {
        const email = (document.getElementById('menuSyncEmail') || {}).value || '';
        const pass = (document.getElementById('menuSyncPass') || {}).value || '';
        if (!email.trim() || !pass) { setStatus('error', 'اكتب البريد وكلمة المرور.'); return; }
        try { await LuccaMenuSync.signIn(email.trim(), pass); if (typeof renderMenuEditor === 'function') renderMenuEditor(); }
        catch (e) { setStatus('error', e.message || 'فشل الدخول'); }
    };
    window.__menuSyncRender = function () {
        if (typeof renderTabs === 'function') renderTabs();
        if (typeof renderMenu === 'function') renderMenu();
        if (typeof renderInfoStrip === 'function') renderInfoStrip();
        const q = document.getElementById('searchInput');
        if (q && q.value) q.dispatchEvent(new Event('input'));
    };

    if (enabled) {
        const start = () => {
            fetchRemote();
            setInterval(() => { if (!document.hidden) fetchRemote(); }, POLL_MS);
            document.addEventListener('visibilitychange', () => { if (!document.hidden) fetchRemote(); });
            window.addEventListener('online', () => { fetchRemote(); if (cache.dirty && getSession()) push(); });
        };
        if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start); else start();
    }
})();
