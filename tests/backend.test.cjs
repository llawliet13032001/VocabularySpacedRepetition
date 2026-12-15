const { test } = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
const path = require('node:path');
const code = ['Code.gs', 'Auth.gs'].map(f => fs.readFileSync(path.join(__dirname, '../apps-script', f), 'utf8')).join('\n');
const ctx = vm.createContext({ console, PropertiesService: { getScriptProperties: () => ({ getProperty: () => 'x'.repeat(64) }) } });
vm.runInContext(code, ctx);
const run = (s) => JSON.parse(JSON.stringify(vm.runInContext(s, ctx)));
const base = {
    reviewCount: 0,
    correctCount: 0,
    lapseCount: 0,
    streak: 0,
    levels: {
        recognition: 'L0',
        recall: 'L0',
        spelling: 'L0',
        usage: 'L0',
        synonym: 'L0'
    }
};
const trans = (old, mode, rating) => run(`transition_(${JSON.stringify(old)},${JSON.stringify(mode)},${JSON.stringify(rating)})`);
test('auth rejects missing/invalid token', () => {
    assert.throws(() => vm.runInContext("auth_('bad')", ctx), /Please sign in/);
});
test('first good review preserves other levels and schedules one day', () => {
    const r = trans(base, 'recognition', 'Good');
    assert.equal(r.reviewCount, 1);
    assert.equal(r.correctCount, 1);
    assert.equal(r.streak, 1);
    assert.equal(r.interval, 1);
    assert.equal(r.levels.recognition, 'L1');
    assert.equal(r.levels.recall, 'L0');
    assert.equal(r.level, 'L0');
});
test('Again resets streak and schedules tomorrow', () => {
    const old = {
        ...base,
        reviewCount: 5,
        correctCount: 4,
        lapseCount: 1,
        streak: 3,
        levels: { ...base.levels, recall: 'L3' }
    };
    const r = trans(old, 'recall', 'Again');
    assert.equal(r.lapseCount, 2);
    assert.equal(r.reviewCount, 6);
    assert.equal(r.streak, 0);
    assert.equal(r.interval, 1);
    assert.equal(r.levels.recall, 'L2');
});
test('Hard does not increase streak; Easy advances interval', () => {
    const old = {
        ...base, reviewCount: 3, correctCount: 3, streak: 3
    };
    assert.equal(trans(old, 'recognition', 'Hard').interval, 4);
    assert.equal(trans(old, 'recognition', 'Easy').interval, 30);
});
test('bad counters or rating fail closed', () => {
    assert.throws(() => trans({ ...base, reviewCount: 2 }, 'recall', 'Good'), /inconsistent/);
    assert.throws(() => trans(base, 'recall', 'wrong'), /Invalid mode/);
});
test('daily priority, limits, future due and duplicate IDs', () => {
    const word = (id, status, row, nextReview, level = 'L0') => ({
        id, status, row, nextReview, level, meaning: 'meaning', type: 'noun'
    });
    const all = [
        word('n1', 'NEW', 2, ''),
        word('n2', 'NEW', 3, ''),
        word('late', 'OVERDUE', 4, '2026-12-01', 'L2'),
        word('due', 'DUE', 5, '2026-12-14'),
        word('future', 'DUE', 6, '2026-12-15'),
        word('dup', 'NEW', 7, ''),
        word('dup', 'NEW', 8, ''),
        word('pending', 'PENDING', 9, '')
    ];
    const result = run(`selectDaily_(${JSON.stringify(all)}, {newWords:2,reviewWords:2,max:3},'2026-12-14')`);
    assert.deepEqual(result.review.map(x => x.id), ['late', 'due']);
    assert.deepEqual(result.newWords.map(x => x.id), ['n1']);
});
test('write request touches only intended columns', () => {
    const r = run("update_(1508650928,419,13,[46370,1,1,0,1,'Good'])").updateCells;
    assert.equal(r.range.startRowIndex, 418);
    assert.equal(r.range.startColumnIndex, 12);
    assert.equal(r.range.endColumnIndex, 18);
    assert.equal(r.rows[0].values.length, 6);
    assert.equal(r.fields, 'userEnteredValue');
});
test('date serial conversion', () => {
    assert.equal(run("dateKey_(dateSerial_('2026-12-14'))"), '2026-12-14');
});
// Exercise the real beginReview_/review_ functions with a fake sheet/cache and atomic batch writer.

function fixture() {
    const cache = new Map();
    let writes = 0, failAfterCommit = false;
    const v = Array(38).fill('');
    Object.assign(v, {
        0: 'bilingual',
        1: 'adjective',
        2: 'song ngữ',
        7: 'Education & Language',
        9: 'L0',
        10: 'VOC-1',
        13: 0,
        14: 0,
        15: 0,
        16: 0,
        20: 'NEW',
        21: 'L0',
        22: 'L0',
        23: 'L0',
        24: 'L0',
        25: 'L0'
    });
    const second = v.slice();
    second[0] = 'trilingual';
    second[10] = 'VOC-2';
    const rows = [
        [], v, second
    ];
    const sheet = { getSheetId: () => 1508650928, getRange: (row, col, nr, nc) => ({ getValues: () => [rows[row - 1].slice(col - 1, col - 1 + nc)], getFormulas: () => [[
                    '=1', '=1', '=1'
                ]] }) };
    const c = vm.createContext({
        console,
        CacheService: { getScriptCache: () => ({
                put: (k, val) => cache.set(k, val),
                get: k => cache.get(k) || null,
                remove: k => cache.delete(k)
            }) },
        Utilities: {
            getUuid: require('node:crypto').randomUUID,
            DigestAlgorithm: { SHA_256: 'sha256' },
            computeDigest: (algo, v) => [...require('node:crypto').createHash(algo).update(v).digest()]
        },
        fixtureContext: (bookId) => ({
            sheet,
            bookId,
            topicIds: Array.from({ length: 12 }, (_, i) => 1920261300 + i),
            values: rows.map(r => r.slice()),
            display: rows.map(r => r.map(String))
        }),
        fixtureBatch: requests => {
            writes++;
            for (const { updateCells: u } of requests) {
                const r = rows[u.range.startRowIndex];
                u.rows[0].values.forEach((x, i) => {
                    r[u.range.startColumnIndex + i] = Object.values(x.userEnteredValue)[0];
                });
            }
            if (failAfterCommit)
                throw new Error('Simulated lost response');
        }
    });
    vm.runInContext(code + '\ncontext_=fixtureContext;batch_=fixtureBatch;nowSerial_=()=>46370.5;', c);
    const call = (fn, p) => JSON.parse(JSON.stringify(vm.runInContext(`${fn}(${JSON.stringify(p)})`, c)));
    const begin = (id = 'VOC-1', mode = 'recognition', sessionKey = null) => call('beginReview_', {
        id, mode, _sessionKey: sessionKey, _bookId: 'a'.repeat(44)
    });
    const submit = (challenge, extra = {}) => call('review_', {
        id: challenge.word.id,
        mode: 'recognition',
        rating: 'Good',
        expectedReviewCount: challenge.expectedReviewCount,
        screenCode: challenge.screenCode,
        _bookId: 'a'.repeat(44),
        ...extra
    });
    return {
        begin,
        submit,
        cache,
        v,
        second,
        writes: () => writes,
        failAfterCommit: () => {
            failAfterCommit = true;
        }
    };
}
test('valid screen commits exactly once; duplicate request and missing code rejected', () => {
    const f = fixture(), c = f.begin();
    assert.throws(() => f.submit(c, { screenCode: '' }), /Open a new review screen/);
    assert.equal(f.writes(), 0);
    assert.equal(f.submit(c).word.reviewCount, 1);
    assert.throws(() => f.submit(c), /Progress changed/);
    assert.equal(f.writes(), 1);
    assert.equal(f.v[13], 1);
});
test('latest screen supersedes older screen, including another mode or tab', () => {
    const f = fixture(), a = f.begin(), b = f.begin('VOC-1', 'recall');
    assert.throws(() => f.submit(a), /expired, replaced or incorrect/);
    assert.throws(() => f.submit(b), /expired, replaced or incorrect/);
    assert.equal(f.writes(), 0);
    assert.equal(f.submit(b, { mode: 'recall' }).word.reviewCount, 1);
});
test('screen cannot be used for another word or tampered version', () => {
    const f = fixture(), a = f.begin();
    f.begin('VOC-2');
    assert.throws(() => f.submit(a, { id: 'VOC-2' }), /expired, replaced or incorrect/);
    assert.throws(() => f.submit(a, { expectedReviewCount: 99 }), /Progress changed/);
    assert.equal(f.writes(), 0);
});
test('expired or evicted cache challenge fails closed', () => {
    const f = fixture(), a = f.begin(), key = [...f.cache.keys()][0];
    const rec = JSON.parse(f.cache.get(key));
    rec.expiresAt = 0;
    f.cache.set(key, JSON.stringify(rec));
    assert.throws(() => f.submit(a), /expired, replaced or incorrect/);
    f.cache.delete(key);
    assert.throws(() => f.submit(a), /expired or already used/);
    assert.equal(f.writes(), 0);
});
test('changed word content or progress snapshot rejected even at same count', () => {
    const f = fixture(), a = f.begin();
    f.v[2] = 'edited meaning';
    assert.throws(() => f.submit(a), /Word or progress changed/);
    assert.equal(f.writes(), 0);
});
test('lost response after commit cannot replay, even if new expected count supplied', () => {
    const f = fixture(), a = f.begin();
    f.failAfterCommit();
    assert.throws(() => f.submit(a), /Simulated lost response/);
    assert.equal(f.v[13], 1);
    assert.throws(() => f.submit(a, { expectedReviewCount: 1 }), /expired or already used/);
    assert.equal(f.writes(), 1);
});
test('screen code bound to the issuing login session', () => {
    const f = fixture(), c = f.begin('VOC-1', 'recognition', 'session-a');
    assert.throws(() => f.submit(c, { _sessionKey: 'session-b' }), /expired, replaced or incorrect/);
    assert.equal(f.writes(), 0);
    assert.equal(f.submit(c, { _sessionKey: 'session-a' }).word.reviewCount, 1);
});
test('screen is scoped to workbook; token from another workbook rejected', () => {
    const f = fixture(), c = f.begin();
    assert.throws(() => f.submit(c, { _bookId: 'b'.repeat(44) }), /expired or already used/);
    assert.equal(f.writes(), 0);
    assert.equal(f.submit(c).word.reviewCount, 1);
});
test('native batch and generated links use selected workbook, not admin', () => {
    const id = 'z'.repeat(44), calls = [];
    const ctx = vm.createContext({ Sheets: { Spreadsheets: { batchUpdate: (body, book) => calls.push({ book, body }) } }, SpreadsheetApp: { flush: () => {
            } } });
    vm.runInContext(code, ctx);
    const result = JSON.parse(JSON.stringify(vm.runInContext(`(()=>{const v=Array(38).fill(''),d=v.slice();v[0]='word';v[10]='VOC-A';d[26]='Education & Language!A2';const ctx={bookId:'${id}',sheet:{getSheetId:()=>321},topicIds:Array.from({length:12},(_,i)=>123+i)};batch_([update_(321,2,14,[1])],ctx.bookId);return rowToWord_(v,d,2,ctx);})()`, ctx)));
    assert.equal(calls[0].book, id);
    assert.ok(result.sourceUrl.includes('/' + id + '/edit#gid=321'));
    assert.ok(result.links[0].url.includes('/' + id + '/edit#gid=123'));
});
