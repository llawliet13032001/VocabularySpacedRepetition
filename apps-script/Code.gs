/** Learn IELTS V4: server-side registry mapping, one workbook per user. */
const BOOK_ID = '1nLZq-dEwtN6Qpv_yOJMbD7tUEHidsMSdQ0FMQ5f8Aa4';
const TZ = 'Asia/Bangkok';
const HEADERS = [
    'Word',
    'Type',
    'Meanings',
    'Usages',
    'Synonym',
    'Antonym (opposite meaning)',
    'IPA',
    'Topic',
    'Topic Link',
    'Mastery Level',
    'Word ID',
    'Added Date',
    'Last Reviewed',
    'Review Count',
    'Correct Count',
    'Lapse Count',
    'Correct Streak',
    'Last Rating',
    'Interval Days',
    'Next Review',
    'Review Status',
    'Recognition Level',
    'Recall Level',
    'Spelling Level',
    'Usage Level',
    'Synonym Level'
];
const TOPICS = [
    'Education & Language',
    'Technology',
    'Environment',
    'Health & Lifestyle',
    'Work & Employment',
    'Urban Life',
    'Society & Culture',
    'Travel & Transport',
    'Economy & Business',
    'Crime & Safety',
    'Academic Vocabulary',
    'General Vocabulary'
];
const MODES = [
    'recognition', 'recall', 'spelling', 'usage', 'synonym'
];
const RATINGS = [
    'Again', 'Hard', 'Good', 'Easy'
];
const READY = [
    'NEW', 'DUE', 'OVERDUE', 'SCHEDULED'
];
const INTERVALS = [
    1, 3, 7, 14, 30, 60, 120
];
const CEFR_COL = 40;
const STUDY_SESSION_COL = 39; // AM, after the 12 topic links

function fail_(code, message) {
    const e = new Error(message);
    e.code = code;
    throw e;
}

function json_(value) {
    return ContentService.createTextOutput(JSON.stringify(value)).setMimeType(ContentService.MimeType.JSON);
}

function doGet() {
    return json_({
        ok: true,
        service: 'Learn IELTS',
        version: 5,
        message: 'Sign in with username/password.'
    });
}

function doPost(e) {
    try {
        const body = e && e.postData && e.postData.contents;
        if (!body || body.length > 16000)
            fail_('BAD_REQUEST', 'Invalid request.');
        return json_(dispatch_(JSON.parse(body)));
    }
    catch (err) {
        return json_({ ok: false, error: { code: err.code || 'INTERNAL', message: err.code ? err.message : 'Request failed. Check Apps Script executions.' } });
    }
}

function dispatch_(body) {
    if (!body || typeof body !== 'object')
        fail_('BAD_REQUEST', 'Invalid request.');
    const p = body.params || {};
    if (body.action === 'login')
        return { ok: true, data: locked_(() => login_(p)) };
    const work = () => {
        const session = auth_(body.token);
        const input = {
            ...p,
            _sessionKey: session.key,
            _bookId: session.bookId,
            _bookTitle: session.bookTitle
        };
        let result;
        switch (body.action) {
            case 'logout':
                CacheService.getScriptCache().remove(session.key);
                result = { loggedOut: true };
                break;
            case 'getVocabulary':
                result = list_(input);
                break;
            case 'getWordDetail':
                result = detail_(input);
                break;
            case 'getTopics':
                result = TOPICS.slice();
                break;
            case 'getDailyLearning':
                result = daily_(input);
                break;
            case 'getDashboard':
                result = dashboard_(input);
                break;
            case 'addVocabulary':
                result = add_(input);
                break;
            case 'beginReview':
                result = beginReview_(input);
                break;
            case 'submitReview':
                result = review_(input);
                break;
            default: fail_('UNKNOWN_ACTION', 'Unsupported action.');
        }
        return { ok: true, data: result };
    };
    return [
        'logout', 'addVocabulary', 'getDailyLearning', 'beginReview', 'submitReview'
    ].includes(body.action) ? locked_(work) : work();
}

function locked_(fn) {
    const lock = LockService.getScriptLock();
    if (!lock.tryLock(10000))
        fail_('BUSY', 'Please retry.');
    try {
        return fn();
    }
    finally {
        lock.releaseLock();
    }
}

function book_(id) {
    if (typeof id !== 'string' || !/^[A-Za-z0-9_-]{20,150}$/.test(id))
        fail_('UNAUTHORIZED', 'Invalid workbook mapping.');
    return SpreadsheetApp.openById(id);
}

function context_(bookId, expectedTitle) {
    const b = book_(bookId);
    if (bookId !== BOOK_ID && (!expectedTitle || b.getName() !== expectedTitle))
        fail_('SCHEMA', 'Workbook mapping does not match provisioned title. Contact admin.');
    const s = b.getSheetByName('Extent');
    if (!s || s.getMaxColumns() < 38 || b.getId() !== bookId)
        fail_('SCHEMA', 'Extent schema has changed.');
    const width = s.getMaxColumns() >= CEFR_COL ? CEFR_COL : 38;
    const grid = s.getRange(1, 1, s.getMaxRows(), width);
    const v = grid.getValues(), d = grid.getDisplayValues();
    if (width === CEFR_COL && d[0][39] !== 'CEFR Level') fail_('SCHEMA', 'CEFR header mismatch.');
    if (HEADERS.some((x, i) => d[0][i] !== x) || TOPICS.some((x, i) => d[0][26 + i] !== x + ' Link'))
        fail_('SCHEMA', 'Header mismatch; no changes made.');
    const topicIds = TOPICS.map(t => {
        const tab = b.getSheetByName(t);
        if (!tab)
            fail_('SCHEMA', 'Topic view missing.');
        return tab.getSheetId();
    });
    return {
        book: b, bookId, sheet: s, topicIds, values: v, display: d
    };
}

function str_(x) {
    return x == null ? '' : String(x).trim();
}

function level_(x) {
    return /^L[0-5]$/.test(str_(x)) ? Number(str_(x).slice(1)) : 0;
}

function nonnegative_(x) {
    return Number.isSafeInteger(x) && x >= 0;
}

function dateKey_(x) {
    if (x instanceof Date && !isNaN(x.getTime()))
        return Utilities.formatDate(x, TZ, 'yyyy-MM-dd');
    if (typeof x === 'number' && Number.isFinite(x))
        return new Date(Math.floor(x - 25569) * 86400000).toISOString().slice(0, 10);
    return '';
}

function today_() {
    return Utilities.formatDate(new Date(), TZ, 'yyyy-MM-dd');
}

function dateSerial_(date) {
    const a = date.split('-').map(Number);
    return Date.UTC(a[0], a[1] - 1, a[2]) / 86400000 + 25569;
}

function nowSerial_() {
    const now = new Date();
    const date = Utilities.formatDate(now, TZ, 'yyyy-MM-dd'), time = Utilities.formatDate(now, TZ, 'HH:mm:ss').split(':').map(Number);
    return dateSerial_(date) + (time[0] * 3600 + time[1] * 60 + time[2]) / 86400;
}

function rowToWord_(v, d, row, ctx) {
    const links = TOPICS.flatMap((t, j) => {
        const label = str_(d[26 + j]);
        const match = /!A(\d+)$/.exec(label);
        return match ? [{
                topic: t,
                label,
                row: Number(match[1]),
                url: 'https://docs.google.com/spreadsheets/d/' + ctx.bookId + '/edit#gid=' + ctx.topicIds[j] + '&range=A' + match[1]
            }] : [];
    });
    return {
        id: str_(v[10]),
        row,
        word: str_(v[0]),
        type: str_(v[1]),
        meaning: str_(v[2]),
        usage: str_(v[3]),
        synonym: str_(v[4]),
        antonym: str_(v[5]),
        ipa: str_(v[6]),
        cefrLevel: /^(A2|B1|B2|C1|C2)$/.test(str_(v[39])) ? str_(v[39]) : null,
        topics: str_(v[7]).split('|').map(x => x.trim()).filter(Boolean),
        level: 'L' + level_(v[9]),
        status: str_(d[20]),
        addedDate: dateKey_(v[11]),
        lastReviewed: dateKey_(v[12]),
        reviewCount: Number(v[13]) || 0,
        correctCount: Number(v[14]) || 0,
        lapseCount: Number(v[15]) || 0,
        streak: Number(v[16]) || 0,
        lastRating: str_(v[17]),
        intervalDays: typeof v[18] === 'number' ? v[18] : null,
        nextReview: dateKey_(v[19]),
        levels: Object.fromEntries(MODES.map((m, i) => [m, 'L' + level_(v[21 + i])])),
        links,
        sourceUrl: 'https://docs.google.com/spreadsheets/d/' + ctx.bookId + '/edit#gid=' + ctx.sheet.getSheetId() + '&range=A' + row
    };
}

function records_(ctx) {
    const out = [];
    for (let i = 1; i < ctx.values.length; i++) {
        if (str_(ctx.values[i][0]))
            out.push(rowToWord_(ctx.values[i], ctx.display[i], i + 1, ctx));
    }
    return out;
}

function ready_(w) {
    return !!(w.id && w.meaning && w.type.toLowerCase() !== 'needs review' && READY.includes(w.status));
}

function list_(p) {
    const q = str_(p.q).toLocaleLowerCase(), topic = str_(p.topic), status = str_(p.status);
    const offset = Math.max(0, Math.floor(Number(p.offset) || 0));
    const limit = Math.min(100, Math.max(1, Math.floor(Number(p.limit) || 30)));
    const a = records_(context_(p._bookId, p._bookTitle)).filter(w => (!q || [
        w.word, w.meaning, w.synonym
    ].some(x => x.toLocaleLowerCase().includes(q))) && (!topic || w.topics.includes(topic)) && (!status || w.status === status));
    return {
        items: a.slice(offset, offset + limit), total: a.length, offset, limit
    };
}

function find_(ctx, id) {
    if (typeof id !== 'string' || !id)
        fail_('BAD_REQUEST', 'Word ID is required.');
    const hits = [];
    for (let i = 1; i < ctx.values.length; i++)
        if (str_(ctx.values[i][10]) === id)
            hits.push(i);
    if (hits.length !== 1)
        fail_('WORD_ID', 'Word ID missing or duplicated.');
    const i = hits[0];
    return {
        i,
        v: ctx.values[i],
        w: rowToWord_(ctx.values[i], ctx.display[i], i + 1, ctx)
    };
}

function detail_(p) {
    return find_(context_(p._bookId, p._bookTitle), p.id).w;
}

function limits_(b) {
    const s = b.getSheetByName('Settings');
    if (!s)
        fail_('SCHEMA', 'Settings missing.');
    const rows = s.getRange(1, 1, Math.max(1, s.getLastRow()), 2).getValues();
    const o = Object.fromEntries(rows.slice(1).filter(r => r[0]).map(r => [String(r[0]), r[1]]));
    function n(k) {
        const x = Number(o[k]);
        if (!Number.isSafeInteger(x) || x < 0 || x > 1000)
            fail_('SETTINGS', 'Invalid ' + k);
        return x;
    }
    if (str_(o.TIMEZONE) !== TZ)
        fail_('SETTINGS', 'Timezone changed.');
    return {
        newWords: n('DAILY_NEW_WORDS'),
        reviewWords: n('DAILY_REVIEW_WORDS'),
        max: n('MAX_DAILY_WORDS')
    };
}

function selectDaily_(all, lim, today) {
    const counts = new Map();
    for (const w of all)
        if (w.id)
            counts.set(w.id, (counts.get(w.id) || 0) + 1);
    const eligible = all.filter(w => ready_(w) && counts.get(w.id) === 1);
    const due = eligible.filter(w => ['DUE', 'OVERDUE'].includes(w.status) && w.nextReview && w.nextReview <= today).sort((a, b) => a.nextReview.localeCompare(b.nextReview) || level_(a.level) - level_(b.level) || a.row - b.row).slice(0, Math.min(lim.max, lim.reviewWords));
    const fresh = eligible.filter(w => w.status === 'NEW').sort((a, b) => a.row - b.row).slice(0, Math.min(lim.newWords, Math.max(0, lim.max - due.length)));
    return {
        date: today, review: due, newWords: fresh, limits: lim
    };
}

function ensureStudyColumn_(ctx) {
    const s = ctx.sheet;
    if (s.getMaxColumns() < STUDY_SESSION_COL)
        s.insertColumnsAfter(s.getMaxColumns(), STUDY_SESSION_COL - s.getMaxColumns());
    const cell = s.getRange(1, STUDY_SESSION_COL);
    const header = str_(cell.getValue());
    if (header && header !== 'Study Session ID')
        fail_('SCHEMA', 'AM is occupied; cannot install Study Session ID.');
    if (!header) {
        const existing = s.getRange(2, STUDY_SESSION_COL, Math.max(1, s.getMaxRows()-1), 1);
        if (existing.getValues().some(r => str_(r[0])) || existing.getFormulas().some(r => r[0]))
            fail_('SCHEMA', 'AM contains data; cannot install Study Session ID.');
        cell.setValue('Study Session ID');
        SpreadsheetApp.flush();
    }
}

function claimStudy_(ctx, words) {
    if (!words.length) return [];
    ensureStudyColumn_(ctx);
    const sessionId = Utilities.getUuid() + '-' + Utilities.getUuid();
    const sid = ctx.sheet.getSheetId();
    batch_(words.map(w => update_(sid, w.row, STUDY_SESSION_COL, [sessionId])), ctx.bookId);
    return words.map(w => ({ ...w, studySessionId: sessionId }));
}

function daily_(p) {
    const ctx = context_(p._bookId, p._bookTitle);
    const daily = selectDaily_(records_(ctx), limits_(ctx.book), today_());
    const claimed = claimStudy_(ctx, [...daily.review, ...daily.newWords]);
    return { ...daily, review: claimed.slice(0, daily.review.length), newWords: claimed.slice(daily.review.length) };
}

function dashboard_(p) {
    const a = records_(context_(p._bookId, p._bookTitle));
    const byLevel = {}, byStatus = {};
    let count = 0, correct = 0;
    for (const w of a) {
        byLevel[w.level] = (byLevel[w.level] || 0) + 1;
        byStatus[w.status] = (byStatus[w.status] || 0) + 1;
        count += w.reviewCount;
        correct += w.correctCount;
    }
    return {
        total: a.length,
        byLevel,
        byStatus,
        reviewCount: count,
        correctCount: correct,
        accuracy: count ? correct / count : null
    };
}
/** Pure review transition: all counts and levels derive from real submitted rating. */

function transition_(old, mode, rating) {
    if (!MODES.includes(mode) || !RATINGS.includes(rating))
        fail_('BAD_REQUEST', 'Invalid mode or rating.');
    for (const key of [
        'reviewCount', 'correctCount', 'lapseCount', 'streak'
    ])
        if (!nonnegative_(old[key]))
            fail_('PROGRESS', 'Invalid progress counters.');
    if (old.correctCount + old.lapseCount !== old.reviewCount || old.streak > old.correctCount)
        fail_('PROGRESS', 'Existing counters are inconsistent.');
    const levels = { ...old.levels };
    const previous = level_(levels[mode]);
    const good = rating === 'Good' || rating === 'Easy';
    levels[mode] = 'L' + (rating === 'Again' ? Math.max(1, previous - 1) : rating === 'Hard' ? Math.max(1, previous) : Math.min(5, previous + 1));
    const streak = rating === 'Again' ? 0 : good ? old.streak + 1 : old.streak;
    let overall = Math.min(level_(levels.recognition), level_(levels.recall));
    if (level_(levels.usage) < 4)
        overall = Math.min(overall, 3);
    if (level_(levels.usage) < 5 || streak < 5)
        overall = Math.min(overall, 4);
    const base = INTERVALS[Math.min(6, Math.max(0, streak - 1))];
    const interval = rating === 'Again' ? 1 : rating === 'Hard' ? Math.max(1, Math.round(base / 2)) : rating === 'Easy' ? INTERVALS[Math.min(6, streak)] : base;
    return {
        reviewCount: old.reviewCount + 1,
        correctCount: old.correctCount + (rating === 'Again' ? 0 : 1),
        lapseCount: old.lapseCount + (rating === 'Again' ? 1 : 0),
        streak,
        levels,
        level: 'L' + overall,
        rating,
        interval
    };
}

function cell_(value) {
    return typeof value === 'number' ? { userEnteredValue: { numberValue: value } } : { userEnteredValue: { stringValue: String(value) } };
}

function update_(sid, row, col, values) {
    return { updateCells: {
            range: {
                sheetId: sid,
                startRowIndex: row - 1,
                endRowIndex: row,
                startColumnIndex: col - 1,
                endColumnIndex: col - 1 + values.length
            },
            rows: [{ values: values.map(cell_) }],
            fields: 'userEnteredValue'
        } };
}

function batch_(requests, bookId) {
    if (typeof Sheets === 'undefined')
        fail_('NOT_CONFIGURED', 'Enable the Google Sheets advanced service.');
    Sheets.Spreadsheets.batchUpdate({ requests }, bookId);
    SpreadsheetApp.flush();
}
/** Study claims are durable, scoped to the authenticated workbook, and consumed atomically. */
function reviewSnapshot_(v) {
    return JSON.stringify([...v.slice(0, 8), ...v.slice(9, 18), ...v.slice(21, 26)]);
}

function studyHit_(p) {
    if (typeof p.id !== 'string' || !p.id || p.id.length > 180)
        fail_('BAD_REQUEST', 'Word ID is required.');
    const b = book_(p._bookId);
    if (p._bookId !== BOOK_ID && (!p._bookTitle || b.getName() !== p._bookTitle))
        fail_('SCHEMA', 'Workbook mapping does not match provisioned title.');
    const s = b.getSheetByName('Extent');
    if (!s || s.getMaxColumns() < 38 || b.getId() !== p._bookId)
        fail_('SCHEMA', 'Extent schema has changed.');
    const ctx = { book: b, bookId: p._bookId, sheet: s };
    const headers = s.getRange(1, 1, 1, 38).getDisplayValues()[0];
    if (HEADERS.some((x,i) => headers[i] !== x) || TOPICS.some((x,i) => headers[26+i] !== x+' Link'))
        fail_('SCHEMA', 'Header mismatch; no changes made.');
    ctx.topicIds = TOPICS.map(t => {
        const tab = b.getSheetByName(t);
        if (!tab) fail_('SCHEMA', 'Topic view missing.');
        return tab.getSheetId();
    });
    const matches = s.getRange(2, 11, Math.max(1,s.getLastRow()-1), 1)
        .createTextFinder(p.id).matchEntireCell(true).matchCase(true).useRegularExpression(false).findAll();
    if (matches.length !== 1) fail_('WORD_ID', 'Word ID missing or duplicated.');
    const row = matches[0].getRow();
    const width = s.getMaxColumns() >= CEFR_COL && str_(s.getRange(1, CEFR_COL).getValue()) === 'CEFR Level' ? CEFR_COL : 38;
    const grid = s.getRange(row, 1, 1, width), v = grid.getValues()[0], d = grid.getDisplayValues()[0];
    if (str_(v[10]) !== p.id) fail_('CONFLICT', 'Row changed. Reload.');
    return {ctx, v, w: rowToWord_(v,d,row,ctx)};
}

function beginReview_(p) {
    const {ctx,w} = studyHit_(p);
    if (!ready_(w)) fail_('NOT_READY', 'Vocabulary is not ready for learning.');
    return {word: claimStudy_(ctx,[w])[0]};
}

function verifyStudy_(p, hit) {
    const {ctx,w} = hit;
    const s = ctx.sheet;
    const stored = s.getMaxColumns() >= STUDY_SESSION_COL &&
        str_(s.getRange(1,STUDY_SESSION_COL).getValue()) === 'Study Session ID'
        ? str_(s.getRange(w.row,STUDY_SESSION_COL).getValue()) : '';
    if (!stored)
        fail_('STUDY_COMPLETED', 'Từ [' + w.word + '] đã được học xong ở 1 tab khác.');
    if (stored !== p.studySessionId)
        fail_('STUDY_REPLACED', 'Từ [' + w.word + '] đã được khởi tạo học ở 1 tab khác.');
}
function review_(p) {
    if (!Number.isSafeInteger(p.expectedReviewCount) || p.expectedReviewCount < 0)
        fail_('BAD_REQUEST', 'expectedReviewCount required.');
    const hit = studyHit_(p), {ctx,w,v} = hit;
    verifyStudy_(p, hit);
    if (!ready_(w))
        fail_('NOT_READY', 'Vocabulary is not ready for learning.');
    if (w.reviewCount !== p.expectedReviewCount)
        fail_('CONFLICT', 'Progress changed. Reload before submitting again.');
    if (![
        13, 14, 15, 16
    ].every(i => nonnegative_(v[i])) || ![
        9, 21, 22, 23, 24, 25
    ].every(i => /^L[0-5]$/.test(str_(v[i]))))
        fail_('PROGRESS', 'Progress fields are missing or invalid.');
    if (w.reviewCount === 0 && (v[12] !== '' || v[17] !== ''))
        fail_('PROGRESS', 'Review state inconsistent.');
    if (w.reviewCount > 0 && (!dateKey_(v[12]) || !RATINGS.includes(str_(v[17]))))
        fail_('PROGRESS', 'Existing review date or rating invalid.');
    if (!MODES.includes(p.mode) || !RATINGS.includes(p.rating)) fail_('BAD_REQUEST', 'Invalid mode or rating.');
    const forms = ctx.sheet.getRange(w.row, 19, 1, 3).getFormulas()[0];
    if (forms.some(x => !x))
        fail_('FORMULA', 'Schedule formulas missing.');
    const t = transition_(w, p.mode, p.rating), sid = ctx.sheet.getSheetId(), row = w.row;
    const current = ctx.sheet.getRange(row, 1, 1, 26).getValues()[0];
    if (str_(current[10]) !== w.id || reviewSnapshot_(current) !== reviewSnapshot_(v))
        fail_('CONFLICT', 'Row changed. Reload.'); // Consume before write: on ambiguous failure the client must reload, never replay.
    verifyStudy_(p, hit);
    batch_([
        update_(sid, row, 10, [t.level]),
        update_(sid, row, 13, [
            nowSerial_(),
            t.reviewCount,
            t.correctCount,
            t.lapseCount,
            t.streak,
            t.rating
        ]),
        update_(sid, row, 22 + MODES.indexOf(p.mode), [t.levels[p.mode]]),
        { updateCells: { range: { sheetId: sid, startRowIndex: row-1, endRowIndex: row, startColumnIndex: STUDY_SESSION_COL-1, endColumnIndex: STUDY_SESSION_COL }, rows: [{values:[{}]}], fields: 'userEnteredValue' } }
    ], ctx.bookId);
    const fresh = studyHit_(p).w;
    if (fresh.reviewCount !== t.reviewCount)
        fail_('VERIFY', 'Write outcome uncertain; reload, do not resubmit blindly.');
    return { word: fresh, expectedIntervalDays: t.interval };
}

function add_(p) {
    const word = str_(p.word);
    if (!word || word.length > 200 || /[\r\n\x00-\x1f]/.test(word) || /^[=+@]/.test(word))
        fail_('BAD_WORD', 'Enter one plain-text word or phrase, 1–200 characters.');
    const ctx = context_(p._bookId, p._bookTitle);
    if (records_(ctx).some(w => w.word.toLocaleLowerCase() === word.toLocaleLowerCase()))
        fail_('DUPLICATE', 'Word already exists.');
    let last = 1;
    for (let i = 1; i < ctx.values.length; i++) {
        const v = ctx.values[i];
        if (v.slice(0, 8).some(x => x !== '' && x !== null) || v.slice(9, 18).some(x => x !== '' && x !== null) || v.slice(21, 26).some(x => x !== '' && x !== null))
            last = i + 1;
    }
    const row = last + 1;
    if (row > ctx.sheet.getMaxRows())
        fail_('CAPACITY', 'No prepared rows; request expansion.');
    const f = ctx.sheet.getRange(row, 1, 1, 38).getFormulas()[0];
    if ([
        8, 18, 19, 20, ...Array.from({ length: 12 }, (_, i) => 26 + i)
    ].some(i => !f[i]))
        fail_('CAPACITY', 'Next row has no prepared formulas. Request expansion.');
    const current = ctx.sheet.getRange(row, 1, 1, 38).getValues()[0];
    if (current.slice(0, 8).some(x => x !== '' && x !== null) || current.slice(9, 18).some(x => x !== '' && x !== null) || current.slice(21, 26).some(x => x !== '' && x !== null))
        fail_('CONFLICT', 'Row changed.');
    let id;
    do {
        id = 'VOC-' + Utilities.getUuid();
    } while (ctx.values.some(v => str_(v[10]) === id));
    const sid = ctx.sheet.getSheetId();
    batch_([
        update_(sid, row, 1, [word]),
        update_(sid, row, 10, [
            'L0', id, dateSerial_(today_())
        ]),
        update_(sid, row, 14, [
            0, 0, 0, 0
        ]),
        update_(sid, row, 22, [
            'L0', 'L0', 'L0', 'L0', 'L0'
        ])
    ], ctx.bookId);
    return find_(context_(p._bookId, p._bookTitle), id).w;
}
