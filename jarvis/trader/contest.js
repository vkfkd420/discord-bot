// 비트코인 가상 매매 대결. 가상 돈 1,000만 원씩으로 4시간마다 판단하고, 금요일 저녁에 순위를 올린다 ("@자비스 코인 대결"로 언제든).
// 실제 돈·거래소 계정과는 연결하지 않는다. 기록은 data/trader.json (Git 제외, 다시 만들 수 없음).
const fs = require('fs');
const path = require('path');
const cron = require('node-cron');
const { AOA, DAY, WARMUP, aoaSignal, leverage, newPlayer, step } = require('./engine');
const record = require('./record');
const market = require('./market');

const FILE = path.join(__dirname, '..', 'data', 'trader.json');
const START = 10_000_000;
const COIN_CHANCE = 0.04; // 동전이 쉬다가 새로 걸 확률. 과거 시험에서 박스 매매와 매매 횟수가 비슷해지는 값
const REPICK_DAYS = 30; // 지켜볼 계정을 새로 고르는 간격
const MIN_HOLDERS = 10; // 비트코인을 든 계정이 이보다 적으면 따라 하지 않는다

// exits: 손절·익절을 쓰는 참가자, spot: 빌리지 않는 현물, follow: 따라 할 계정 묶음, quarter: 15분봉으로 판단하는 참가자 (advanceRecord)
const PLAYERS = {
    record: { name: '워뇨띠 기록형', quarter: true },
    aoa: { name: '박스 매매', exits: AOA, decide: (list, i) => aoaSignal(list, i) * leverage(list, i) },
    contrary: { name: '청개구리', exits: AOA, decide: (list, i) => -aoaSignal(list, i) * leverage(list, i) },
    pros: { name: '고수 따라하기', follow: 'pros' },
    losers: { name: '크게 잃은 사람 따라하기', follow: 'losers' },
    coin: { name: '동전 던지기', exits: AOA, decide: (list, i) => (Math.random() < COIN_CHANCE ? (Math.random() < 0.5 ? 1 : -1) * leverage(list, i) : 0) },
    hold: { name: '그냥 들고 있기', spot: true, decide: () => 1 },
};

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

// 새로 끝난 봉만큼 진행한다. sides: 지금 본 { pros, losers } (없으면 따라 하는 참가자는 그대로 둔다)
function advance(state, list, sides) {
    const fresh = state.last === null ? [list.length - 1] : list.map((c, i) => (c.t > state.last ? i : -1)).filter((i) => i >= 0);
    for (const i of fresh) {
        for (const [key, rule] of Object.entries(PLAYERS)) {
            if (rule.quarter) continue;
            const p = state.players[key];
            if (state.last !== null) step(p, list[i], rule.exits, rule.spot);
            if (rule.decide && !p.qty) p.next = rule.decide(list, i) || null;
            const seen = i === list.length - 1 && rule.follow && sides?.[rule.follow];
            if (seen && seen.long + seen.short >= MIN_HOLDERS) {
                // 오른다가 많을수록 많이 산다 (빌리지 않는 범위 -1 ~ 1). 자잘한 변화로는 사고팔지 않는다.
                const want = (seen.long - seen.short) / (seen.long + seen.short);
                const now = p.qty && p.money ? (p.qty * p.last) / p.money : 0;
                if (Math.abs(want - now) >= 0.25 || (now && Math.sign(want) !== Math.sign(now))) p.next = want;
            }
        }
        state.last = list[i].t;
    }
    return fresh.length;
}

// 워뇨띠 기록형을 새로 끝난 15분봉만큼 진행한다. 처음이면 지금부터 시작한다.
function advanceRecord(state, quarters) {
    state.players.record ??= record.newPlayer(START);
    if (state.lastQuarter) {
        const sums = record.volumeSums(quarters);
        quarters.forEach((c, i) => { if (c.t > state.lastQuarter) record.step(state.players.record, quarters, sums, i); });
    }
    state.lastQuarter = quarters.at(-1).t;
}

let running = null;
// 겹쳐 불러도 한 번만 돈다
function tick() {
    running ??= (async () => {
        const state = load() || { began: new Date().toISOString(), last: null, players: Object.fromEntries(Object.keys(PLAYERS).filter((k) => !PLAYERS[k].quarter).map((k) => [k, newPlayer(START)])), watch: null, seen: [] };
        const list = await market.candles((state.last ?? Date.now()) - (WARMUP + DAY) * market.H4);
        const quarters = await market.candles((state.lastQuarter ?? Date.now()) - (record.WEEK + 8) * market.M15, market.M15);
        if (quarters.length) advanceRecord(state, quarters);
        if (!list.length || list.at(-1).t === state.last) {
            save(state);
            return state;
        }
        let sides = null;
        try {
            if (!state.watch || Date.now() - Date.parse(state.watch.at) > REPICK_DAYS * 24 * 3600 * 1000) state.watch = { at: new Date().toISOString(), ...await market.pickAccounts() };
            sides = { pros: await market.bitcoinSides(state.watch.pros), losers: await market.bitcoinSides(state.watch.losers) };
            state.seen = [...state.seen, { at: new Date().toISOString(), ...sides }].slice(-6 * 400);
        } catch (err) {
            console.error('[코인 대결] 공개 계정을 읽지 못함:', err.message);
        }
        advance(state, list, sides);
        // 자료실 그래프용 (jarvis/office/library.js)
        (state.history ??= []).push({ t: state.last + market.H4, v: Object.fromEntries(Object.entries(state.players).map(([k, p]) => [k, Math.round(p.money)])) });
        save(state);
        return state;
    })().finally(() => { running = null; });
    return running;
}

const won = (n) => `${Math.round(n / 10000).toLocaleString()}만 원`;

function report(state) {
    const days = Math.floor((Date.now() - Date.parse(state.began)) / (24 * 3600 * 1000));
    const rows = Object.entries(PLAYERS).map(([key, { name }]) => ({ name, p: state.players[key] })).sort((a, b) => b.p.money - a.p.money);
    const lines = rows.map(({ name, p }, i) => {
        const gain = (p.money / p.start - 1) * 100;
        const size = p.qty ? (Math.abs(p.qty) * p.last) / p.money : 0;
        const now = p.qty ? `${p.qty > 0 ? '오른다' : '내린다'}에 ${size.toFixed(1)}배` : '쉬는 중';
        return `${i + 1}. **${name}** ${won(p.money)} (${gain >= 0 ? '+' : ''}${gain.toFixed(1)}%) · ${p.trades ? `승률 ${Math.round((p.wins / p.trades) * 100)}% (${p.trades}번)` : '끝난 매매 없음'} · 최대 손실 ${(p.mdd * 100).toFixed(1)}% · ${now}`;
    });
    const seen = state.seen.at(-1);
    const side = (s) => `오른다 ${s.long}명 / 내린다 ${s.short}명`;
    return [
        `🪙 **비트코인 가상 매매 대결 ${days}일째**`,
        ...lines,
        ...(seen ? [`👀 고수 ${side(seen.pros)} · 크게 잃은 사람 ${side(seen.losers)}`] : []),
        `-# 가상 돈으로 하는 실험이에요. 투자 권유가 아니에요.${days < 90 ? ' 석 달은 지나야 실력인지 운인지 조금 보여요.' : ''}`,
    ].join('\n');
}

const isContestRequest = (text) => /^(비트)?코인\s*(가상\s*)?(매매\s*)?대결\s*(결과|순위|현황)?\s*(좀\s*)?(보여\s*줘|알려\s*줘)?[.!?~]*$/.test(String(text || '').trim());

// 자비스가 켜질 때 부른다. client: 자비스, 순위는 BRIEF_CHANNEL_ID 채널에 올린다.
function startContest(client) {
    const safe = (work, what) => work().catch((err) => console.error(`[코인 대결] ${what} 실패:`, err.message));
    // 4시간봉이 끝나는 시각(한국 시간 1·5·9·13·17·21시) 직후
    cron.schedule('3 1,5,9,13,17,21 * * *', () => safe(tick, '진행'), { timezone: 'Asia/Seoul' });
    if (process.env.BRIEF_CHANNEL_ID) {
        cron.schedule('10 18 * * 5', () => safe(async () => {
            const channel = await client.channels.fetch(process.env.BRIEF_CHANNEL_ID);
            await channel.send({ content: report(await tick()), allowedMentions: { parse: [] } });
        }, '순위 올리기'), { timezone: 'Asia/Seoul' });
    }
    safe(async () => {
        await tick();
        console.log('🪙 코인 가상 매매 대결 진행 중');
    }, '진행');
}

module.exports = { startContest, load, tick, report, isContestRequest, advance, advanceRecord, PLAYERS, START };
