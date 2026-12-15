const { test } = require('node:test'), assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path'), crypto = require('node:crypto');
const code = ['Code.gs', 'Auth.gs'].map(f => fs.readFileSync(path.join(__dirname, '../apps-script', f), 'utf8')).join('\n');
const ADMIN = '1nLZq-dEwtN6Qpv_yOJMbD7tUEHidsMSdQ0FMQ5f8Aa4', A = 'a'.repeat(44), B = 'b'.repeat(44), pass = 'test-only-password';
const headers = [
    'Username',
    'Password',
    'Role',
    'Spreadsheet ID',
    'Spreadsheet URL',
    'Status',
    'Provisioning Key',
    'Password Set'
];

function fixture() {
    const props = new Map(), cache = new Map(), user = [
        'alice',
        pass,
        'USER',
        A,
        'https://docs.google.com/spreadsheets/d/' + A + '/edit',
        'READY',
        crypto.randomUUID(),
        'YES'
    ], other = [
        'bob',
        pass,
        'USER',
        B,
        'https://docs.google.com/spreadsheets/d/' + B + '/edit',
        'READY',
        crypto.randomUUID(),
        'YES'
    ], admin = [
        'admin',
        pass,
        'ADMIN',
        ADMIN,
        'https://docs.google.com/spreadsheets/d/' + ADMIN + '/edit',
        'READY',
        'ADMIN',
        'YES'
    ];
    const rows = [
        headers, admin, user, other
    ];
    const sheet = { getLastRow: () => rows.length, getRange: () => ({ getValues: () => rows }) };
    const ss = { openById: id => {
            assert.equal(id, ADMIN);
            return { getSheetByName: n => n === 'Users' ? sheet : null };
        } };
    const utils = {
        getUuid: crypto.randomUUID,
        DigestAlgorithm: { SHA_256: 'sha256' },
        computeDigest: (algo, value) => [...crypto.createHash(algo).update(value).digest()]
    };
    const svc = { getScriptCache: () => ({
            put: (k, v) => cache.set(k, v),
            get: k => cache.get(k) || null,
            remove: k => cache.delete(k)
        }) };
    const pr = { getScriptProperties: () => ({ getProperty: k => props.get(k) || null, setProperty: (k, v) => props.set(k, v) }) };
    const locks = { getScriptLock: () => ({ tryLock: () => true, releaseLock: () => {
            } }) };
    const api = new Function('SpreadsheetApp', 'Utilities', 'CacheService', 'PropertiesService', 'LockService', code + '\nreturn {dispatch_,auth_,mockRoutes:()=>{list_=p=>p;detail_=p=>p;daily_=p=>p;dashboard_=p=>p;add_=p=>p;beginReview_=p=>p;review_=p=>p;}};')(ss, utils, svc, pr, locks);
    return {
        ...api,
        props,
        cache,
        user,
        other,
        admin,
        rows,
        login: (password = pass, username = 'alice') => api.dispatch_({ action: 'login', params: { username, password } }).data
    };
}
test('plain text login produces session; logout revokes', () => {
    const f = fixture();
    assert.throws(() => f.auth_('a'.repeat(64)), /Session expired/);
    const s = f.login();
    assert.match(s.token, /^[a-f0-9]{64}$/);
    assert.equal(s.user.username, 'alice');
    assert.equal(f.auth_(s.token).bookId, A);
    assert.ok(!JSON.stringify([...f.cache.values()]).includes(pass));
    f.dispatch_({ action: 'logout', token: s.token });
    assert.throws(() => f.auth_(s.token), /Session expired/);
});
test('wrong credentials and unknown account rejected', () => {
    const f = fixture();
    assert.throws(() => f.login('wrong'), /Invalid username or password/);
    assert.throws(() => f.login(pass, 'missing'), /Invalid username or password/);
});
test('provisioning account and disabled account cannot sign in', () => {
    const f = fixture();
    f.user[5] = 'CREATING';
    assert.throws(() => f.login(), /not ready/);
    f.user[5] = 'DISABLED';
    assert.throws(() => f.login(), /not ready/);
});
test('password, role, status or mapping changes revoke active session', () => {
    for (const [idx, val] of [
        [1, 'new password'], [2, 'ADMIN'], [3, 'z'.repeat(44)], [5, 'DISABLED']
    ]) {
        const f = fixture(), s = f.login();
        f.user[idx] = val;
        assert.throws(() => f.auth_(s.token), /Session revoked/);
    }
});
test('admin reserved mapping; normal user cannot map to admin workbook or duplicate workbook', () => {
    const f = fixture();
    assert.equal(f.auth_(f.login(pass, 'admin').token).bookId, ADMIN);
    f.user[3] = ADMIN;
    assert.throws(() => f.login());
    f.user[3] = B;
    assert.throws(() => f.login());
    f.user[3] = A;
    f.rows.push([...f.user]);
    assert.throws(() => f.login());
});
test('all protected routes override attacker-provided workbook and session IDs', () => {
    const f = fixture(), s = f.login(), b = f.login(pass, 'bob');
    f.mockRoutes();
    for (const action of [
        'getVocabulary',
        'getWordDetail',
        'getDailyLearning',
        'getDashboard',
        'addVocabulary',
        'beginReview',
        'submitReview'
    ]) {
        const p = f.dispatch_({
            action,
            token: s.token,
            params: {
                _bookId: ADMIN, spreadsheetId: B, _sessionKey: 'forged'
            }
        }).data;
        assert.equal(p._bookId, A);
        assert.equal(p._sessionKey, 'session:v4:' + s.token);
        assert.equal(f.dispatch_({
            action, token: b.token, params: { _bookId: A }
        }).data._bookId, B);
    }
});
test('expired session and rate limit', () => {
    const f = fixture(), s = f.login(), k = 'session:v4:' + s.token;
    const rec = JSON.parse(f.cache.get(k));
    rec.expiresAt = 0;
    f.cache.set(k, JSON.stringify(rec));
    assert.throws(() => f.auth_(s.token), /Session expired/);
    f.props.set('AUTH_RATE_V4', JSON.stringify({ start: Date.now(), count: 30 }));
    assert.throws(() => f.login(), /Too many login attempts/);
});
