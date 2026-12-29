// 공부하는 봇: 널리 알려진 투자법 39가지를 2000년부터의 성적으로 채점해, 흔들림에 비해 많이 번 열 개를 골라 똑같이 나눠 따른다.
// 한국 주식·미국 주식·금·미국 국채만 쓴다. 과거 시험: node jarvis/stocks/student.js (해마다 그때까지의 과거만 보고 고른다)
const { histories, priceAt, http, FX } = require('./market');
const { COST } = require('./portfolio');

const ASSETS = { korea: '069500.KS', us: 'SPY', gold: 'GLD', bond: 'IEF' };
const OLD = { korea: '^KS11', gold: 'GC=F', bond: 'VFITX' }; // ETF가 없던 때(한국은 2007~2009년 빈 곳도)를 채우는 지수·선물·펀드
const SINCE = '2000-08-29'; // 금 선물 자료가 시작하는 날
const YEAR = 246; // 한 해 거래일
const KEEP = 10; // 함께 따르는 투자법 수
const KEYS = Object.keys(ASSETS);
const STOCKS = ['korea', 'us'];

const mean = (a) => a.reduce((x, y) => x + y, 0) / a.length;
const spread = (a) => { const m = mean(a); return Math.sqrt(mean(a.map((x) => (x - m) ** 2))); };

// 2003년 12월 이전 환율은 야후에 없어 미국 연방준비제도 자료로 채운다
async function oldRates() {
    const { data } = await http.get('https://fred.stlouisfed.org/graph/fredgraph.csv?id=DEXKOUS&cosd=2000-01-01&coed=2003-12-31', { responseType: 'text' });
    const rows = data.trim().split('\n').slice(1).map((l) => l.split(',')).filter((r) => Number(r[1]) > 0);
    if (rows.length < 900) throw new Error('옛날 환율을 읽지 못했어요.');
    return { dates: rows.map((r) => r[0]), prices: rows.map((r) => Number(r[1])) };
}

// 네 자산을 한국 거래일에 맞춘 원화 값으로 바꾼다: { dates, korea: [...], us: [...], … }
async function load() {
    const [h, old] = await Promise.all([histories([...Object.values(ASSETS), ...Object.values(OLD), FX], '2000-08-01'), oldRates()]);
    for (const s of [...Object.values(ASSETS), ...Object.values(OLD), FX]) if (!h[s]) throw new Error(`${s} 가격을 읽지 못했어요.`);
    const dates = h[OLD.korea].dates.filter((d) => d >= SINCE);
    const rate = (d) => priceAt(h[FX], d) || priceAt(old, d);
    const korean = new Set(h[ASSETS.korea].dates);
    const out = { dates };
    for (const k of KEYS) {
        out[k] = [100];
        for (let i = 1; i < dates.length; i++) {
            const [a, b] = [dates[i - 1], dates[i]];
            const ready = k === 'korea' ? korean.has(a) && korean.has(b) : h[ASSETS[k]].dates[0] <= a;
            const src = ready || !OLD[k] ? h[ASSETS[k]] : h[OLD[k]];
            out[k].push(out[k][i - 1] * (priceAt(src, b) / priceAt(src, a)) * (k === 'korea' ? 1 : rate(b) / rate(a)));
        }
    }
    return out;
}

const above = (p, i, n) => p[i] > mean(p.slice(i - n + 1, i + 1)); // n일 평균보다 위인지
const shake = (p, i, n) => spread(Array.from({ length: n }, (_, k) => p[i - k] / p[i - k - 1] - 1));
const same = (keys, sum = 1) => Object.fromEntries(keys.map((k) => [k, sum / keys.length]));

// 투자법 만들기: (x, i) → i번째 날까지 보고 정한 비중. 합이 1보다 작으면 나머지는 현금
const rising = (keys, n) => (x, i) => Object.fromEntries(keys.map((k) => [k, above(x[k], i, n) ? 1 / keys.length : 0]));
const leaders = (count, look) => (x, i) => {
    const gain = (k) => x[k][i] / x[k][i - look];
    return Object.fromEntries(KEYS.filter((k) => gain(k) > 1).sort((a, b) => gain(b) - gain(a)).slice(0, count).map((k) => [k, 1 / count]));
};
const steady = (n) => (x, i) => {
    const inv = KEYS.map((k) => 1 / shake(x[k], i, n));
    const all = inv.reduce((a, b) => a + b, 0);
    return Object.fromEntries(KEYS.map((k, j) => [k, inv[j] / all]));
};
const steadyRising = (n) => (x, i) => Object.fromEntries(Object.entries(steady(60)(x, i)).map(([k, w]) => [k, above(x[k], i, n) ? w : 0]));
const calm = (level) => (x, i) => {
    const both = Array.from({ length: 60 }, (_, k) => mean(STOCKS.map((s) => x[s][i - k] / x[s][i - k - 1])) - 1);
    return same(STOCKS, Math.min(1, level / (spread(both) * Math.sqrt(YEAR))));
};
const crash = (drop, hold) => (x, i) => {
    for (let k = 0; k < hold && i - k - YEAR >= 0; k++) if (x.korea[i - k] <= (1 - drop) * Math.max(...x.korea.slice(i - k - YEAR, i - k + 1))) return { korea: 1 };
    return {};
};

const METHODS = {
    '주식 반반': () => same(STOCKS),
    '넷으로 똑같이 나누기': () => same(KEYS),
};
for (const s of [2, 4, 6, 8]) METHODS[`주식 ${s} 채권 ${10 - s}`] = () => ({ ...same(STOCKS, s / 10), bond: 1 - s / 10 });
for (const g of [0.1, 0.2]) METHODS[`주식·채권에 금 ${g * 100}%`] = () => ({ ...same(STOCKS, 0.6 - g / 2), bond: 0.4 - g / 2, gold: g });
for (const n of [100, 150, 200, 240]) {
    METHODS[`오름세일 때만 주식 (${n}일)`] = rising(STOCKS, n);
    METHODS[`오름세인 것만 넷 (${n}일)`] = rising(KEYS, n);
}
for (const [look, label] of [[63, '3개월'], [126, '6개월'], [YEAR, '1년']]) for (const n of [1, 2, 3]) METHODS[`${label}간 많이 오른 ${n}개`] = leaders(n, look);
for (const n of [20, 60, 120, 200]) METHODS[`덜 흔들리는 것을 많이 (${n}일)`] = steady(n);
for (const n of [150, 200]) METHODS[`덜 흔들리고 오름세인 것 (${n}일)`] = steadyRising(n);
for (const t of [0.08, 0.1, 0.12, 0.15]) METHODS[`시장이 거칠면 줄이기 (${Math.round(t * 100)}%)`] = calm(t);
for (const [d, hold, label] of [[0.15, YEAR, '1년'], [0.2, YEAR, '1년'], [0.3, YEAR, '1년'], [0.2, 123, '반년']]) METHODS[`${d * 100}% 폭락한 한국 주식 ${label}`] = crash(d, hold);

const newMonth = (dates, i) => dates[i].slice(0, 7) !== dates[i - 1].slice(0, 7);

// choose(i)가 준 비중으로 날마다의 수익률을 낸다. 달마다 한 번 정하고 다음 날 종가로 맞춘다
function simulate(x, choose, from, to = x.dates.length) {
    const pos = {};
    let cash = 1;
    let next = null;
    let before = 1;
    const days = [];
    for (let i = from; i < to; i++) {
        for (const k of KEYS) if (pos[k]) pos[k] *= x[k][i] / x[k][i - 1];
        let value = cash + KEYS.reduce((a, k) => a + (pos[k] || 0), 0);
        if (next) {
            const moved = KEYS.reduce((a, k) => a + Math.abs((next[k] || 0) * value - (pos[k] || 0)), 0);
            value -= moved * COST;
            for (const k of KEYS) pos[k] = (next[k] || 0) * value;
            cash = value - KEYS.reduce((a, k) => a + pos[k], 0);
            next = null;
        }
        days.push(value / before - 1);
        before = value;
        if (i === from || newMonth(x.dates, i)) next = choose(i);
    }
    return days;
}

const FIRST = YEAR * 2; // 투자법들이 1년 치 기록을 두 번 보고 시작하는 날

// 투자법마다 날마다의 수익률을 미리 낸다
const grade = (x) => Object.fromEntries(Object.entries(METHODS).map(([name, f]) => [name, simulate(x, (i) => f(x, i), FIRST)]));

// i번째 날까지의 성적으로 고른 투자법 이름들 (흔들림에 비해 많이 번 순서)
function study(grades, i, keep = KEEP) {
    const score = (days) => { const a = days.slice(0, i - FIRST + 1); return mean(a) / spread(a); };
    return Object.entries(grades).map(([name, days]) => [name, score(days)]).sort((a, b) => b[1] - a[1]).slice(0, keep).map(([name]) => name);
}

// 여러 투자법을 똑같이 나눠 따른 비중
function mix(x, i, names) {
    const out = {};
    for (const n of names) for (const [k, w] of Object.entries(METHODS[n](x, i))) out[k] = (out[k] || 0) + w / names.length;
    return out;
}

// 오늘 따를 것: { methods, weights: { 종목기호: 비중 } }
async function decide() {
    const x = await load();
    const i = x.dates.length - 1;
    const methods = study(grade(x), i);
    const weights = Object.entries(mix(x, i, methods)).filter(([, w]) => w > 0.005).map(([k, w]) => [ASSETS[k], w]);
    return { methods, weights: Object.fromEntries(weights) };
}

function summary(days) {
    let v = 1;
    let peak = 1;
    let drop = 0;
    const path = [1];
    for (const r of days) { v *= 1 + r; path.push(v); peak = Math.max(peak, v); drop = Math.max(drop, 1 - v / peak); }
    const lost = (n) => { let a = 0; for (let i = n; i < path.length; i++) if (path[i] < path[i - n]) a++; return a / (path.length - n); };
    return { gain: v - 1, yearly: v ** (YEAR / days.length) - 1, drop, lost1: lost(YEAR), lost3: lost(YEAR * 3) };
}

module.exports = { decide, load, grade, study, mix, simulate, summary, METHODS, KEYS, FIRST, YEAR };

if (require.main === module) {
    (async () => {
        const x = await load();
        const grades = grade(x);
        const from = x.dates.findIndex((d) => d >= '2004-01-02');
        const pc = (n) => `${(n * 100).toFixed(1)}%`;
        const show = (name, days) => { const s = summary(days); console.log(`${name} | 연 ${pc(s.yearly)} | 전체 ${pc(s.gain)} | 최대 손실 ${pc(s.drop)} | 1년 뒤 손해일 확률 ${pc(s.lost1)} | 3년 뒤 ${pc(s.lost3)}`); };
        const log = [];
        const learner = (keep) => { let names; let year; return (i) => {
            if (x.dates[i].slice(0, 4) !== year) { year = x.dates[i].slice(0, 4); names = study(grades, i, keep); if (keep === KEEP) log.push(`${year}: ${names.slice(0, 3).join(', ')} …`); }
            return mix(x, i, names);
        }; };
        console.log(`${x.dates[from]}~${x.dates.at(-1)}`);
        show(`공부하는 봇 (${KEEP}개)`, simulate(x, learner(KEEP), from));
        show('모든 투자법 똑같이', simulate(x, (i) => mix(x, i, Object.keys(METHODS)), from));
        console.log('--');
        for (const n of ['넷으로 똑같이 나누기', '주식 반반']) show(n, simulate(x, (i) => METHODS[n](x, i), from));
        for (const k of KEYS) show(`(${k}만)`, simulate(x, () => ({ [k]: 1 }), from));
        console.log(log.join('\n'));
        console.log(JSON.stringify(await decide()));
    })().catch((err) => { console.error(err.message); process.exitCode = 1; });
}
