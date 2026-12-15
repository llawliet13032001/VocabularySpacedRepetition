/** Owner-managed plaintext credential registry (personal PoC only). Never return credentials. */
const USER_HEADERS = [
    'Username',
    'Password',
    'Role',
    'Spreadsheet ID',
    'Spreadsheet URL',
    'Status',
    'Provisioning Key',
    'Password Set'
];
const SESSION_TTL = 7200;

function hex_(bytes) {
    return Array.from(bytes, x => (x & 255).toString(16).padStart(2, '0')).join('');
}

function eq_(a, b) {
    if (typeof a !== 'string' || typeof b !== 'string' || a.length !== b.length)
        return false;
    let d = 0;
    for (let i = 0; i < a.length; i++)
        d |= a.charCodeAt(i) ^ b.charCodeAt(i);
    return d === 0;
}

function userName_(x) {
    return typeof x === 'string' ? x.trim().toLowerCase() : '';
}

function users_() {
    const s = book_(BOOK_ID).getSheetByName('Users');
    if (!s)
        fail_('NOT_CONFIGURED', 'Users registry missing.');
    const v = s.getRange(1, 1, Math.max(s.getLastRow(), 1), 8).getValues();
    if (USER_HEADERS.some((x, i) => v[0][i] !== x))
        fail_('SCHEMA', 'Users header mismatch.');
    return v.slice(1).filter(r => r[0]);
}

function userRecord_(name) {
    const rows = users_(), hits = rows.filter(r => userName_(r[0]) === name);
    if (hits.length !== 1)
        return null;
    const u = hits[0], bookId = u[3];
    if (bookId && rows.filter(r => r[3] === bookId).length !== 1)
        return null;
    return u;
}

function usableUser_(u) {
    if (!u || !(/^[a-zA-Z0-9_.-]{1,64}$/.test(String(u[0]))) || typeof u[1] !== 'string' || !u[1] || u[1].length > 256 || u[5] !== 'READY' || typeof u[3] !== 'string' || !/^[A-Za-z0-9_-]{20,150}$/.test(u[3]))
        return false;
    const admin = userName_(u[0]) === 'admin';
    if (u[4] !== 'https://docs.google.com/spreadsheets/d/' + u[3] + '/edit')
        return false;
    return admin ? u[2] === 'ADMIN' && u[3] === BOOK_ID && u[6] === 'ADMIN' : u[2] === 'USER' && u[3] !== BOOK_ID && typeof u[6] === 'string' && /^[a-fA-F0-9-]{36}$/.test(u[6]);
}
// The password stays plain in Users as requested. The temporary session stores no password.
// A session-specific digest only invalidates existing sessions when the password or mapping changes.

function fingerprint_(u, token) {
    return hex_(Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, JSON.stringify([token, ...u.slice(0, 7)])));
}

function sessionKey_(token) {
    return 'session:v4:' + token;
}

function login_(p) {
    const name = userName_(p.username), pass = p.password;
    if (!/^[a-z0-9_.-]{1,64}$/.test(name) || typeof pass !== 'string' || pass.length < 1 || pass.length > 256)
        fail_('UNAUTHORIZED', 'Invalid username or password.');
    const props = PropertiesService.getScriptProperties(), now = Date.now(), windowMs = 5 * 60 * 1000;
    let bucket;
    try {
        bucket = JSON.parse(props.getProperty('AUTH_RATE_V4') || 'null');
    }
    catch (e) {
        bucket = null;
    }
    if (!bucket || !Number.isFinite(bucket.start) || now - bucket.start >= windowMs || now < bucket.start)
        bucket = { start: now, count: 0 };
    if (bucket.count >= 30)
        fail_('RATE_LIMIT', 'Too many login attempts. Try again in a few minutes.');
    bucket.count++;
    props.setProperty('AUTH_RATE_V4', JSON.stringify(bucket));
    const u = userRecord_(name);
    if (!u || !eq_(pass, u[1]))
        fail_('UNAUTHORIZED', 'Invalid username or password.');
    if (!usableUser_(u))
        fail_('ACCOUNT_NOT_READY', 'Account is not ready or has been disabled. Contact admin.');
    const token = (Utilities.getUuid() + Utilities.getUuid()).replace(/-/g, '').toLowerCase();
    const expiresAt = Date.now() + SESSION_TTL * 1000;
    const session = {
        username: name,
        bookId: u[3],
        role: u[2],
        bookTitle: u[2] === 'ADMIN' ? null : 'Vocabulary Everyday - ' + u[0] + ' [' + u[6] + ']',
        fingerprint: fingerprint_(u, token),
        expiresAt
    };
    CacheService.getScriptCache().put(sessionKey_(token), JSON.stringify(session), SESSION_TTL);
    return {
        token, expiresAt, user: { username: name, role: session.role }
    };
}

function auth_(token) {
    if (typeof token !== 'string' || !/^[a-f0-9]{64}$/.test(token))
        fail_('UNAUTHORIZED', 'Please sign in.');
    const key = sessionKey_(token), cache = CacheService.getScriptCache(), raw = cache.get(key);
    let s;
    try {
        s = JSON.parse(raw || 'null');
    }
    catch (e) {
        s = null;
    }
    if (!s || s.expiresAt <= Date.now())
        fail_('UNAUTHORIZED', 'Session expired. Please sign in again.');
    const u = userRecord_(s.username);
    if (!usableUser_(u) || u[3] !== s.bookId || u[2] !== s.role || !eq_(fingerprint_(u, token), s.fingerprint)) {
        cache.remove(key);
        fail_('UNAUTHORIZED', 'Session revoked. Please sign in again.');
    }
    return { ...s, key };
}
