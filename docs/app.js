'use strict';
const $ = id => document.getElementById(id), colors = [
    '#e8ebef', '#ffcccc', '#ffe0b8', '#fff2b8', '#d1f0c9', '#a6dbab'
];
const state = {
    endpoint: '',
    token: '',
    demo: false,
    queue: [],
    index: 0,
    view: 'today',
    offset: 0,
    limit: 30,
    total: 0,
    busy: false,
    session: 0,
    completed: 0,
    screen: null,
    screenEpoch: 0,
    pending: Promise.resolve(),
    pendingCount: 0,
    syncErrors: [],
    loadEpoch: 0
};
const demoTopics = [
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
const demoScreens = new Map();
const modes = [
    'recognition', 'recall', 'spelling', 'usage', 'synonym'
];
let demoWords = [
    [
        'resilient',
        'adjective',
        'kiên cường',
        'a resilient community',
        'adaptable',
        'fragile',
        '/rɪˈzɪliənt/',
        'Society & Culture'
    ],
    [
        'sustainable',
        'adjective',
        'bền vững',
        'sustainable development',
        'viable',
        'unsustainable',
        '/səˈsteɪnəbəl/',
        'Environment'
    ],
    [
        'acquire',
        'verb',
        'tiếp thu, đạt được',
        'acquire new skills',
        'obtain',
        'lose',
        '/əˈkwaɪə/',
        'Education & Language'
    ]
].map((x, i) => ({
    id: 'DEMO-' + i,
    row: i + 2,
    word: x[0],
    type: x[1],
    meaning: x[2],
    usage: x[3],
    synonym: x[4],
    antonym: x[5],
    ipa: x[6],
    topics: [x[7]],
    level: 'L0',
    status: 'NEW',
    reviewCount: 0,
    correctCount: 0,
    lapseCount: 0,
    streak: 0,
    levels: Object.fromEntries(modes.map(m => [m, 'L0']))
}));

function node(tag, text, cls) {
    const n = document.createElement(tag);
    if (text !== undefined)
        n.textContent = text;
    if (cls)
        n.className = cls;
    return n;
}

function note(message) {
    $('notice').textContent = [message || '', state.pendingCount ? 'Đang đồng bộ ' + state.pendingCount + ' từ…' : '', ...state.syncErrors].filter(Boolean).join(' | ');
}

function stat(label, value) {
    const n = node('div', undefined, 'stat');
    n.append(node('span', label), node('strong', value));
    return n;
}

function showConnected() {
    $('connectPanel').hidden = true;
    $('workspace').hidden = false;
    $('disconnect').hidden = false;
    $('connection').textContent = state.demo ? 'DEMO · Không ghi dữ liệu thật' : 'Đã kết nối';
}

function localDate() {
    return new Intl.DateTimeFormat('sv-SE', {
        timeZone: 'Asia/Bangkok',
        year: 'numeric',
        month: '2-digit',
        day: '2-digit'
    }).format(new Date());
}

async function api(action, params = {}) {
    if (state.demo)
        return demoApi(action, params);
    const session = state.session;
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), action === 'login' ? 90000 : 25000);
    try {
        const res = await fetch(state.endpoint, {
            method: 'POST',
            headers: { 'Content-Type': 'text/plain;charset=UTF-8' },
            body: JSON.stringify({
                action, params, token: state.token
            }),
            redirect: 'follow',
            credentials: 'omit',
            referrerPolicy: 'no-referrer',
            signal: controller.signal
        });
        if (session !== state.session)
            throw new Error('Phiên kết nối đã thay đổi.');
        if (!res.ok)
            throw new Error('HTTP ' + res.status);
        const json = await res.json();
        if (!json.ok) {
            const err = new Error(json.error?.message || 'API error');
            err.code = json.error?.code;
            throw err;
        }
        return json.data;
    }
    catch (e) {
        if (e.name === 'AbortError' || e instanceof TypeError)
            throw new Error('Không nhận được phản hồi API. Kiểm tra deployment/CORS. Với thao tác ghi, hãy tải lại trước khi thử lại.');
        throw e;
    }
    finally {
        clearTimeout(timeout);
    }
}

function demoClaim(w) {
    const studySessionId = crypto.randomUUID ? crypto.randomUUID() : String(Math.random());
    demoScreens.set(w.id, studySessionId);
    return {...structuredClone(w), studySessionId};
}
function demoApi(action, p) {
    switch (action) {
        case 'getTopics': return demoTopics;
        case 'getDashboard': {
            const byLevel = {}, byStatus = {};
            for (const w of demoWords) {
                byLevel[w.level] = (byLevel[w.level] || 0) + 1;
                byStatus[w.status] = (byStatus[w.status] || 0) + 1;
            }
            const reviewCount = demoWords.reduce((a, w) => a + w.reviewCount, 0), correctCount = demoWords.reduce((a, w) => a + w.correctCount, 0);
            return {
                total: demoWords.length,
                byLevel,
                byStatus,
                reviewCount,
                correctCount,
                accuracy: reviewCount ? correctCount / reviewCount : null
            };
        }
        case 'getDailyLearning': return {
            date: localDate(),
            review: demoWords.filter(w => w.status === 'DUE' || w.status === 'OVERDUE').map(demoClaim),
            newWords: demoWords.filter(w => w.status === 'NEW').map(demoClaim),
            limits: {
                newWords: 10, reviewWords: 20, max: 30
            }
        };
        case 'getVocabulary': {
            const a = demoWords.filter(w => (!p.topic || w.topics.includes(p.topic)) && (!p.q || (w.word + ' ' + w.meaning).toLowerCase().includes(p.q.toLowerCase())));
            return { items: a.slice(p.offset, p.offset + p.limit), total: a.length };
        }
        case 'getWordDetail': return demoWords.find(w => w.id === p.id);
        case 'addVocabulary': {
            if (demoWords.some(w => w.word.toLowerCase() === p.word.toLowerCase()))
                throw new Error('Từ đã tồn tại.');
            const w = {
                id: 'DEMO-' + Date.now(),
                word: p.word,
                topics: [],
                status: 'PENDING',
                level: 'L0',
                reviewCount: 0,
                correctCount: 0,
                lapseCount: 0,
                streak: 0,
                levels: Object.fromEntries(modes.map(m => [m, 'L0']))
            };
            demoWords.push(w);
            return w;
        }
        case 'beginReview': {
            const w = demoWords.find(w => w.id === p.id);
            if (!w) throw new Error('Invalid review');
            return {word: demoClaim(w)};
        }
        case 'submitReview': {
            const w = demoWords.find(w => w.id === p.id), c = demoScreens.get(p.id);
            if (!w || !c || c !== p.studySessionId || w.reviewCount !== p.expectedReviewCount)
                throw new Error('Review screen invalid or conflict');
            demoScreens.delete(p.id);
            w.reviewCount++;
            if (p.rating === 'Again') {
                w.lapseCount++;
                w.streak = 0;
            }
            else {
                w.correctCount++;
                if (['Good', 'Easy'].includes(p.rating))
                    w.streak++;
            }
            const l = Number(w.levels[p.mode].slice(1));
            w.levels[p.mode] = 'L' + (p.rating === 'Again' ? Math.max(1, l - 1) : p.rating === 'Hard' ? Math.max(1, l) : Math.min(5, l + 1));
            let mastery = Math.min(Number(w.levels.recognition.slice(1)), Number(w.levels.recall.slice(1)));
            if (Number(w.levels.usage.slice(1)) < 4)
                mastery = Math.min(mastery, 3);
            if (Number(w.levels.usage.slice(1)) < 5 || w.streak < 5)
                mastery = Math.min(mastery, 4);
            w.level = 'L' + mastery;
            w.status = 'SCHEDULED';
            const seq = [
                1, 3, 7, 14, 30, 60, 120
            ], base = seq[Math.min(6, Math.max(0, w.streak - 1))];
            w.intervalDays = p.rating === 'Again' ? 1 : p.rating === 'Hard' ? Math.max(1, Math.round(base / 2)) : p.rating === 'Easy' ? seq[Math.min(6, w.streak)] : base;
            const d = new Date(localDate() + 'T00:00:00Z');
            d.setUTCDate(d.getUTCDate() + w.intervalDays);
            w.nextReview = d.toISOString().slice(0, 10);
            return { word: { ...w }, expectedIntervalDays: w.intervalDays };
        }
        default: throw new Error('Unsupported demo action');
    }
}

async function connect(demo) {
    state.demo = demo;
    state.session++;
    if (!demo) {
        if (!API_ENDPOINT)
            throw new Error('Admin chưa cấu hình URL Backend trong config.js.');
        const u = new URL(API_ENDPOINT);
        if (u.origin !== 'https://script.google.com' || !/^\/macros\/s\/[A-Za-z0-9_-]+\/exec$/.test(u.pathname) || u.search || u.hash)
            throw new Error('Dùng URL deployment /exec của script.google.com.');
        state.endpoint = u.href;
        state.token = '';
        const password = $('password').value;
        try {
            const result = await api('login', { username: $('username').value.trim(), password });
            if (!result.token)
                throw new Error('Không có session token.');
            state.token = result.token;
            state.username = result.user?.username || '';
        }
        finally {
            $('password').value = '';
        }
    }
    const topics = await api('getTopics');
    $('topic').replaceChildren(new Option('Tất cả chủ đề', ''), ...topics.map(t => new Option(t, t)));
    showConnected();
    await view('today');
    note(demo ? 'Dữ liệu minh họa, các thay đổi chỉ tồn tại trong bộ nhớ trang.' : 'Đã kết nối: ' + state.username + '.');
}

function invalidateScreen() {
    state.screen = null;
    state.screenEpoch++;
    $('rate').hidden = true;
    $('reveal').hidden = true;
}

async function view(name) {
    state.loadEpoch++;
    invalidateScreen();
    state.view = name;
    for (const el of document.querySelectorAll('.view'))
        el.hidden = el.id !== name;
    for (const b of document.querySelectorAll('nav button'))
        b.classList.toggle('active', b.dataset.view === name);
    if (name === 'today')
        await loadToday();
    if (name === 'vocabulary')
        await loadWords();
    if (name === 'dashboard') {
        await state.pending;
        await loadDashboard();
    }
}

async function loadToday() {
    invalidateScreen();
    const epoch = ++state.loadEpoch, session = state.session;
    state.queue = [];
    $('prompt').textContent = 'Đang tải danh sách học…';
    $('skip').hidden = true;
    await state.pending;
    if (epoch !== state.loadEpoch || session !== state.session || state.view !== 'today') return;
    const d = await api('getDailyLearning');
    if (epoch !== state.loadEpoch || session !== state.session || state.view !== 'today') return;
    if ([...d.review,...d.newWords].some(w => !w.studySessionId))
        throw new Error('Backend chưa hỗ trợ Study Session ID. Hãy deploy V5.');
    state.queue = [...d.review, ...d.newWords];
    state.index = 0;
    state.completed = 0;
    $('day').textContent = d.date + ' · UTC+7';
    $('todayStats').replaceChildren(stat('Từ mới', d.newWords.length), stat('Cần ôn', d.review.length), stat('Quá hạn', d.review.filter(w => w.status === 'OVERDUE').length));
    $('queue').replaceChildren(...state.queue.map(w => {
        const r = node('div', undefined, 'queue-row');
        r.append(node('strong', w.word), node('span', w.status + ' · ' + w.level + ' · CEFR ' + (w.cefrLevel || '—')));
        return r;
    }));
    if (!state.queue.length)
        $('queue').append(node('p', 'Không có từ cần học.', 'muted'));
    renderCard();
}

async function renderCard() {
    invalidateScreen();
    const epoch = state.screenEpoch, session = state.session;
    let w = state.queue[state.index];
    const mode = $('mode').value;
    $('counter').textContent = `${Math.min(state.index + 1, state.queue.length)}/${state.queue.length} · ${state.completed} đã đánh giá`;
    $('solution').hidden = true;
    $('rate').hidden = true;
    $('reveal').hidden = true;
    $('skip').hidden = !w;
    $('answerLabel').hidden = !w || ![
        'recall', 'spelling', 'usage', 'synonym'
    ].includes(mode);
    $('typed').value = '';
    $('flashTopic').textContent = w ? [...w.topics, 'CEFR ' + (w.cefrLevel || 'Chưa phân loại')].join(' · ') : 'Hoàn thành';
    $('prompt').textContent = !w ? 'Hết danh sách hôm nay' : mode === 'recognition' || mode === 'usage' || mode === 'synonym' ? w.word : w.meaning;
    $('hint').textContent = !w ? 'Cập nhật để lấy danh sách còn đến hạn.' : ({
        recognition: `Nhớ nghĩa tiếng Việt. ${w.ipa || ''}`,
        recall: 'Tự nhớ từ tiếng Anh.',
        spelling: 'Nhập chính xác từ hoặc cụm từ tiếng Anh.',
        usage: 'Tự đặt một câu tiếng Anh.',
        synonym: 'Nghĩ từ đồng nghĩa phù hợp.'
    })[mode];
    if (!w)
        return;
    if (!w.studySessionId) {
        note('Màn hình cũ. Hãy tải lại danh sách.');
        return;
    }
    state.screen = {id:w.id, mode, studySessionId:w.studySessionId, expectedReviewCount:w.reviewCount};
    $('reveal').hidden = false;
}

function reveal() {
    const w = state.queue[state.index];
    if (!w || !state.screen || state.screen.id !== w.id || state.screen.mode !== $('mode').value) {
        invalidateScreen();
        note('Màn hình hết hạn. Hãy tải lại danh sách.');
        return;
    }
    const typed = $('typed').value.trim();
    const mode = $('mode').value;
    let prefix = '';
    if (typed && ['recall', 'spelling'].includes(mode))
        prefix = typed.toLowerCase() === w.word.toLowerCase() ? 'Khớp chính xác!\n' : 'Không khớp chính xác — hãy tự đối chiếu.\n';
    if (typed && ['usage', 'synonym'].includes(mode))
        prefix = 'Câu trả lời của bạn: ' + typed + '\n';
    $('solution').textContent = prefix + [
        `${w.word} ${w.ipa || ''} · ${w.type || ''} · CEFR ${w.cefrLevel || '—'}`,
        w.meaning,
        `Cách dùng: ${w.usage || '—'}`,
        `Đồng nghĩa: ${w.synonym || '—'}`,
        `Trái nghĩa: ${w.antonym || '—'}`
    ].join('\n');
    $('solution').hidden = false;
    $('rate').hidden = false;
    $('reveal').hidden = true;
}

function rate(rating) {
    const w = state.queue[state.index], screen = state.screen;
    if (!w || $('rate').hidden || !screen || screen.id !== w.id || screen.mode !== $('mode').value) return;
    const session = state.session;
    const payload = {id:w.id, mode:screen.mode, rating, expectedReviewCount:screen.expectedReviewCount, studySessionId:screen.studySessionId};
    invalidateScreen();
    state.index++;
    state.pendingCount++;
    note('Đã xếp hàng lưu ' + w.word);
    renderCard();
    state.pending = state.pending.then(async () => {
        if (session !== state.session) return;
        try {
            const res = await api('submitReview', payload);
            if (session === state.session) {
                state.completed++;
                note('Đã ghi nhận ' + w.word + ' · ' + res.word.level);
            }
        } catch(e) {
            if (session === state.session) state.syncErrors.push('[' + w.word + '] ' + e.message);
        } finally {
            if (session === state.session) {
                state.pendingCount--;
                $('counter').textContent = `${Math.min(state.index+1,state.queue.length)}/${state.queue.length} · ${state.completed} đã lưu`;
                note($('notice').textContent.split(' | ')[0]);
            }
        }
    });
}


async function loadWords() {
    const d = await api('getVocabulary', {
        q: $('query').value.trim(),
        topic: $('topic').value,
        offset: state.offset,
        limit: state.limit
    });
    state.total = d.total;
    $('total').textContent = d.total + ' từ';
    $('page').textContent = `${d.total ? state.offset + 1 : 0}–${Math.min(state.offset + state.limit, d.total)}/${d.total}`;
    $('prev').disabled = state.offset === 0;
    $('next').disabled = state.offset + state.limit >= d.total;
    $('words').replaceChildren(...d.items.map(w => {
        const card = node('article', undefined, 'word-card');
        card.style.background = colors[Number((w.level || 'L0').slice(1))] || colors[0];
        const top = node('div', undefined, 'top');
        top.append(node('h3', w.word), node('strong', w.level || 'L0'));
        card.append(top, node('p', `${w.ipa || ''} · ${w.type || 'Đang chờ AI'} · CEFR ${w.cefrLevel || '—'}`, 'muted'), node('p', w.meaning || 'Chưa có nghĩa'), node('p', w.usage || ''), node('p', `${w.topics.join(' | ')} · ${w.status}`, 'muted'));
        if (w.sourceUrl) {
            const a = node('a', 'Mở dòng gốc');
            a.href = w.sourceUrl;
            a.target = '_blank';
            a.rel = 'noopener noreferrer';
            card.append(a);
        }
        for (const link of w.links || []) {
            const a = node('a', link.label);
            if (/^https:\/\/docs\.google\.com\/spreadsheets\/d\//.test(link.url || '')) {
                a.href = link.url;
                a.target = '_blank';
                a.rel = 'noopener noreferrer';
                card.append(a);
            }
        }
        if ([
            'NEW', 'DUE', 'OVERDUE', 'SCHEDULED'
        ].includes(w.status) && w.id) {
            const practice = node('button', 'Luyện riêng từ này');
            practice.addEventListener('click', handle(async () => {
                const epoch = ++state.loadEpoch, session = state.session;
                await state.pending;
                if (epoch !== state.loadEpoch || session !== state.session) return;
                const claimed = await api('beginReview', {id:w.id});
                if (epoch !== state.loadEpoch || session !== state.session) return;
                if (!claimed.word?.studySessionId) throw new Error('Backend chưa hỗ trợ V5.');
                state.view = 'today';
                for (const el of document.querySelectorAll('.view'))
                    el.hidden = el.id !== 'today';
                for (const b of document.querySelectorAll('nav button'))
                    b.classList.toggle('active', b.dataset.view === 'today');
                state.queue = [claimed.word];
                state.index = 0;
                state.completed = 0;
                $('day').textContent = 'Luyện riêng · ' + localDate();
                $('todayStats').replaceChildren(stat('Từ được chọn', 1));
                $('queue').replaceChildren(node('p', w.word));
                renderCard();
            }));
            card.append(practice);
        }
        return card;
    }));
}

async function loadDashboard() {
    const d = await api('getDashboard');
    $('progressStats').replaceChildren(stat('Tổng từ', d.total), stat('Số lượt ôn', d.reviewCount), stat('Tỷ lệ tự đánh giá đúng', d.accuracy === null ? '—' : Math.round(d.accuracy * 100) + '%'));
    $('levels').replaceChildren(...colors.map((c, i) => {
        const n = d.byLevel['L' + i] || 0, r = node('div', undefined, 'bar-row'), t = node('div', undefined, 'track'), b = node('div');
        b.style.background = c;
        b.style.width = (d.total ? n / d.total * 100 : 0) + '%';
        t.append(b);
        r.append(node('span', 'L' + i), t, node('strong', n));
        return r;
    }));
    $('statuses').replaceChildren(...Object.entries(d.byStatus).map(([k, v]) => {
        const r = node('div', undefined, 'status-row');
        r.append(node('span', k), node('strong', v));
        return r;
    }));
}

function handle(fn) {
    return async (e) => {
        try {
            await fn(e);
        }
        catch (err) {
            note(err.message || String(err));
        }
    };
}
$('connectForm').addEventListener('submit', handle(async (e) => {
    e.preventDefault();
    const buttons = [...e.target.querySelectorAll('button')];
    buttons.forEach(b => b.disabled = true);
    try {
        await connect(false);
    }
    finally {
        buttons.forEach(b => b.disabled = false);
    }
}));
$('demo').addEventListener('click', handle(() => connect(true)));
$('disconnect').addEventListener('click', async () => {
    invalidateScreen();
    state.loadEpoch++;
    await state.pending;
    let revoked = true;
    if (!state.demo && state.token) {
        try {
            await api('logout');
        }
        catch (e) {
            revoked = false;
        }
    }
    invalidateScreen();
    state.session++;
    state.endpoint = '';
    state.token = '';
    state.demo = false;
    state.queue = [];
    state.syncErrors = [];
    $('workspace').hidden = true;
    $('connectPanel').hidden = false;
    $('disconnect').hidden = true;
    $('connection').textContent = 'Chưa kết nối';
    $('password').value = '';
    note(revoked ? 'Đã đăng xuất.' : 'Đã xóa phiên trên trình duyệt; chưa xác nhận thu hồi trên server.');
});
for (const b of document.querySelectorAll('nav button'))
    b.addEventListener('click', handle(() => view(b.dataset.view)));
$('refresh').addEventListener('click', handle(loadToday));
$('refreshDashboard').addEventListener('click', handle(loadDashboard));
$('mode').addEventListener('change', renderCard);
$('reveal').addEventListener('click', reveal);
$('skip').addEventListener('click', () => {
    state.index++;
    renderCard();
});
for (const b of document.querySelectorAll('[data-rating]'))
    b.addEventListener('click', () => rate(b.dataset.rating));
$('searchForm').addEventListener('submit', handle(async (e) => {
    e.preventDefault();
    state.offset = 0;
    await loadWords();
}));
$('prev').addEventListener('click', handle(async () => {
    state.offset = Math.max(0, state.offset - state.limit);
    await loadWords();
}));
$('next').addEventListener('click', handle(async () => {
    state.offset += state.limit;
    await loadWords();
}));
$('addForm').addEventListener('submit', handle(async (e) => {
    e.preventDefault();
    const b = e.target.querySelector('button');
    b.disabled = true;
    try {
        const w = await api('addVocabulary', { word: $('newWord').value.trim() });
        $('newWord').value = '';
        note(`Đã thêm ${w.word} · ${w.status}. Job dịch từ sẽ xử lý.`);
        state.offset = 0;
        await loadWords();
    }
    finally {
        b.disabled = false;
    }
}));
// Browser back/forward cache may restore old JS state: never restore a submit capability.
window.addEventListener('beforeunload', e => {
    if (state.pendingCount) { e.preventDefault(); e.returnValue = ''; }
});
window.addEventListener('pagehide', () => invalidateScreen());
window.addEventListener('pageshow', e => {
    if (e.persisted) {
        invalidateScreen();
        state.queue = [];
        $('skip').hidden = true;
        note('Màn hình cũ đã bị vô hiệu hóa. Hãy tải lại danh sách.');
    }
});
