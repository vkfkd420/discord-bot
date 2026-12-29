// 주식 가상 투자 대결. 가상 돈 1,000만 원씩으로 겨루고, 금요일 저녁에 순위와 AI가 고른 이유를 올린다 ("@자비스 주식 대결"로 언제든).
// 실제 돈·증권 계좌와는 연결하지 않는다. 기록은 data/stock-contest.json (Git 제외, 다시 만들 수 없음).
const fs = require('fs');
const path = require('path');
const cron = require('node-cron');
const market = require('./market');
const gurus = require('./gurus');
const analyst = require('./analyst');
const student = require('./student');
const forecast = require('./forecast');
const { newPlayer, step, values } = require('./portfolio');

const FILE = path.join(__dirname, '..', 'data', 'stock-contest.json');
const START = 10_000_000;
const DAY = 864e5;
const RANDOM_COUNT = 10; // 무작위로 고르는 종목 수
const RANDOM_DAYS = 28; // 무작위 참가자가 종목을 다시 고르는 간격
const INDEX = { '069500.KS': 0.5, SPY: 0.5 }; // 코스피200 ETF와 S&P500 ETF 반반
const FUNDS = { '069500.KS': '코스피200 ETF', SPY: 'S&P500 ETF', GLD: '금 ETF', IEF: '미국 국채 ETF' };
const PLAYERS = { guru: '대가 따라하기', ai: '정보 수집 AI', student: '공부하는 봇', even: '넷으로 똑같이 나누기', random: '아무거나 고르기', index: '지수 들고 있기' };

const dayOf = (t) => new Date(t).toLocaleDateString('sv-SE', { timeZone: 'Asia/Seoul' });
const before = (date, days) => new Date(Date.parse(date) - days * DAY).toISOString().slice(0, 10);

function load() {
    if (!fs.existsSync(FILE)) return null;
    return JSON.parse(fs.readFileSync(FILE, 'utf8')); // 다시 모을 수 없는 기록이라, 깨졌으면 덮어쓰지 않고 오류를 낸다
}

function save(state) {
    fs.mkdirSync(path.dirname(FILE), { recursive: true });
    const tmp = `${FILE}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(state, null, 1));
    fs.renameSync(tmp, FILE);
}

const newState = (today) => ({
    began: today,
    players: Object.fromEntries(Object.keys(PLAYERS).map((k) => [k, newPlayer(START)])),
    picked: {}, // 참가자마다 종목을 마지막으로 정한 날
    names: {},
    guru: null, // 따라 한 투자자와 공시 날짜
    ai: null, // { at, why, note }
    calls: [], // AI의 예측과 채점 결과 (forecast.js)
    methods: null, // 공부하는 봇이 지금 따르는 투자법들
});

function setTarget(state, key, today, weights) {
    state.players[key].target = { at: today, weights };
    state.picked[key] = today;
}

function shuffle(list) {
    const a = [...list];
    for (let i = a.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [a[i], a[j]] = [a[j], a[i]];
    }
    return a;
}

// 지난번에 정한 뒤로 공시 마감일이 지났는지
const guruDue = (last, today) => !last || [today.slice(0, 4), last.slice(0, 4)].some((y) => gurus.REBALANCE.some((d) => last < `${y}-${d}` && `${y}-${d}` <= today));

// AI를 뺀 참가자들이 종목을 정할 때가 됐으면 정한다. 하나가 실패해도 나머지는 진행하고, 실패한 쪽은 다음 날 다시 해 본다.
async function choosePlain(state, today) {
    const run = async (key, due, work) => {
        if (!due) return;
        try {
            setTarget(state, key, today, await work());
        } catch (err) {
            console.error(`[주식 대결] ${PLAYERS[key]} 종목을 정하지 못함:`, err.message);
        }
    };
    await run('index', !state.picked.index, async () => INDEX);
    // 공부하는 봇과 같은 네 자산을 공부 없이 똑같이 나누고, 달마다 비중만 다시 맞춘다 (공부가 도움이 되는지 보는 비교용)
    await run('even', state.picked.even?.slice(0, 7) !== today.slice(0, 7), async () => Object.fromEntries(Object.keys(FUNDS).map((s) => [s, 1 / Object.keys(FUNDS).length])));
    await run('random', !state.picked.random || before(today, RANDOM_DAYS) >= state.picked.random, async () => {
        const list = await market.universe();
        for (const s of list) state.names[s.symbol] = s.name;
        return Object.fromEntries(shuffle(list).slice(0, RANDOM_COUNT).map((s) => [s.symbol, 1 / RANDOM_COUNT]));
    });
    await run('student', state.picked.student?.slice(0, 7) !== today.slice(0, 7), async () => { // 달마다 다시 공부한다
        const { methods, weights } = await student.decide();
        state.methods = methods;
        return weights;
    });
    await run('guru', guruDue(state.picked.guru, today), async () => {
        const { weights, who } = gurus.pick(await gurus.filings(before(today, 200)), today);
        if (!who.length) throw new Error('쓸 수 있는 공시가 없어요.');
        state.guru = who;
        return weights;
    });
}

async function chooseAi(state, today) {
    const list = await market.universe();
    for (const s of list) state.names[s.symbol] = s.name;
    const p = state.players.ai;
    const held = Object.entries(state.now?.ai || {}).map(([s, v]) => `${s} ${state.names[s] || ''} 비중 ${Math.round((v / p.value) * 100)}%, 산 뒤 ${((v / p.pos[s].paid - 1) * 100).toFixed(1)}%, 고른 이유: ${state.ai?.why[s] || ''}`);
    const { weights, why, note, calls } = await analyst.choose(list, held, forecast.lessons(state.calls, (s) => state.names[s] || ''));
    state.ai = { at: today, why, note, calls };
    state.calls.push(...forecast.write(calls, today));
    setTarget(state, 'ai', today, weights);
}

// 두 나라 장이 모두 끝난 날까지 진행한다 (미국 장은 한국 시간으로 다음 날 새벽에 끝난다)
async function advance(state, now) {
    const until = before(dayOf(now - 7 * 3600 * 1000), 1);
    const players = Object.values(state.players);
    const symbols = players.flatMap((p) => [...Object.keys(p.pos), ...Object.keys(p.target?.weights || {})]);
    const due = forecast.waiting(state.calls).filter((c) => c.due <= until).map((c) => c.symbol);
    const prices = await market.histories([...symbols, ...due, ...Object.keys(INDEX), market.FX], before(state.began, 10));
    for (const s of [...Object.keys(INDEX), market.FX]) if (!prices[s]) throw new Error(`${s} 가격을 읽지 못했어요.`);
    for (const s of symbols) state.names[s] ??= prices[s]?.name;
    const [korea, us] = Object.keys(INDEX).map((s) => new Set(prices[s].dates));
    const days = [...new Set([...korea, ...us])].filter((d) => d > (state.last ?? state.began) && d <= until).sort();
    for (const d of days) {
        for (const p of players) step(p, d, prices, korea.has(d) && us.has(d));
        state.last = d;
        // 자료실 그래프용 (jarvis/office/library.js)
        (state.history ??= []).push({ t: Date.parse(d), v: Object.fromEntries(Object.entries(state.players).map(([k, p]) => [k, Math.round(p.value)])) });
    }
    if (state.last) forecast.grade(state.calls, state.last, prices);
    state.now = Object.fromEntries(Object.entries(state.players).map(([k, p]) => [k, values(p, state.last ?? state.began, prices)]));
}

let queue = Promise.resolve();
let aiBusy = false;
// 겹쳐 불러도 하나씩 차례로 돈다. withAi: AI가 종목을 새로 정한다 (몇 분 걸림)
function tick({ withAi = false } = {}) {
    const work = queue.then(async () => {
        const today = dayOf(Date.now());
        const state = load() || newState(today);
        for (const k of Object.keys(PLAYERS)) state.players[k] ??= newPlayer(START); // 나중에 추가한 참가자
        state.calls ??= [];
        await advance(state, Date.now());
        await choosePlain(state, today);
        save(state);
        if (withAi) {
            aiBusy = true;
            try {
                await chooseAi(state, today);
            } finally {
                aiBusy = false;
            }
            save(state);
        }
        return state;
    });
    queue = work.catch(() => {});
    return work;
}

// 물어봤을 때 보여줄 상태. AI가 고르는 몇 분 동안은 기다리지 않고 저장된 것을 쓴다
const latest = async () => (aiBusy && load()) || tick();

const won = (n) => `${Math.round(n / 10000).toLocaleString()}만 원`;
const signed = (x) => `${x >= 0 ? '+' : ''}${(x * 100).toFixed(1)}%`;

function report(state) {
    const days = Math.floor((Date.parse(dayOf(Date.now())) - Date.parse(state.began)) / DAY);
    const name = (s) => FUNDS[s] || state.names[s] || s;
    const top = (list) => list.sort((a, b) => b[1] - a[1]).slice(0, 3).map(([s]) => name(s)).join(', ');
    const rows = Object.entries(state.players).sort(([, a], [, b]) => b.value - a.value).map(([key, p], i) => {
        const held = Object.entries(state.now?.[key] || {});
        const next = Object.entries(p.target?.weights || {});
        const what = held.length ? `${top(held)}${held.length > 3 ? ` 외 ${held.length - 3}개` : ''}` : next.length ? `곧 살 종목 ${next.length}개` : '아직 고르는 중';
        return `${i + 1}. **${PLAYERS[key]}** ${won(p.value)} (${signed(p.value / p.start - 1)}) · 최대 손실 ${(p.mdd * 100).toFixed(1)}% · ${what}`;
    });
    const ai = state.ai;
    const sure = (s) => { const c = ai.calls?.find((x) => x.symbol === s); return c ? ` (확신 ${c.sure}%)` : ''; };
    const weak = ai?.calls?.filter((c) => !c.beat) || [];
    const score = forecast.scoreLine(state.calls || []);
    return [
        `📈 **주식 가상 투자 대결 ${days}일째**`,
        ...rows,
        ...(state.guru ? [`🧓 따라 한 투자자: ${state.guru.map((g) => g.guru).join(', ')}`] : []),
        ...(state.methods ? [`📚 공부하는 봇이 고른 투자법: ${state.methods.slice(0, 3).join(', ')}${state.methods.length > 3 ? ` 외 ${state.methods.length - 3}개` : ''}`] : []),
        ...(score ? [score] : []),
        ...(ai ? [`🤖 **AI가 고른 종목** (${ai.at})`, ...Object.entries(ai.why).map(([s, why]) => `- ${name(s)}${sure(s)}: ${why}`), ...(weak.length ? [`👎 4주 뒤 지수보다 못할 것 같은 종목: ${weak.map((c) => `${name(c.symbol)} (${c.sure}%)`).join(', ')}`] : []), ...(ai.note ? [`💬 ${ai.note}`] : [])] : []),
        `-# 가상 돈으로 하는 실험이에요. 투자 권유가 아니고, AI가 적은 이유는 틀릴 수 있어요.${days < 180 ? ' 반년은 지나야 실력인지 운인지 조금 보여요.' : ''}`,
    ].join('\n');
}

const isStockContestRequest = (text) => /^주식\s*(가상\s*)?(투자\s*|매매\s*)?대결\s*(결과|순위|현황)?\s*(좀\s*)?(보여\s*줘|알려\s*줘)?[.!?~]*$/.test(String(text || '').trim());

// 자비스가 켜질 때 부른다. client: 자비스, 순위는 BRIEF_CHANNEL_ID 채널에 올린다.
function startStockContest(client) {
    const safe = (work, what) => work().catch((err) => console.error(`[주식 대결] ${what} 실패:`, err.message));
    const zone = { timezone: 'Asia/Seoul' };
    cron.schedule('10 8 * * *', () => safe(tick, '진행'), zone); // 미국 장까지 끝난 아침
    cron.schedule('20 17 * * 5', () => safe(() => tick({ withAi: true }), 'AI 종목 고르기'), zone);
    if (process.env.BRIEF_CHANNEL_ID) {
        cron.schedule('12 18 * * 5', () => safe(async () => {
            const channel = await client.channels.fetch(process.env.BRIEF_CHANNEL_ID);
            await channel.send({ content: report(await tick()).slice(0, 1990), allowedMentions: { parse: [] } });
        }, '순위 올리기'), zone);
    }
    safe(async () => {
        await tick({ withAi: !load()?.ai }); // 처음에는 금요일을 기다리지 않고 바로 고른다
        console.log('📈 주식 가상 투자 대결 진행 중');
    }, '진행');
}

module.exports = { startStockContest, load, tick, latest, report, isStockContestRequest, guruDue, PLAYERS, FUNDS };
