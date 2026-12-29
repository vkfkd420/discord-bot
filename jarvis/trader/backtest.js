// 과거 비트코인 가격으로 박스 매매 규칙을 시험한다: node jarvis/trader/backtest.js
// 같은 배율·손절·익절로 방향과 때만 무작위인 "동전 던지기" 300번, 그냥 들고 있기와 비교한다. 결과는 data/trader-backtest.json.
const fs = require('fs');
const path = require('path');
const { AOA, WARMUP, aoaSignal, leverage, newPlayer, step } = require('./engine');
const { candles } = require('./market');

const FILE = path.join(__dirname, '..', 'data', 'trader-backtest.json');
const pct = (x) => Math.round(x * 1000) / 10;

function run(list, from, to, decide, exits, spot = false) {
    const p = newPlayer(1);
    let flat = 0;
    for (let i = from; i < to; i++) {
        step(p, list[i], exits, spot);
        if (!p.qty) flat++;
        const next = decide(i, p);
        if (next !== null) p.next = next;
    }
    return { gain: pct(p.money - 1), mdd: pct(p.mdd), trades: p.trades, win: p.trades ? pct(p.wins / p.trades) : null, flat };
}

const aoa = (list, rule = AOA) => (i, p) => (p.qty ? null : aoaSignal(list, i, rule) * leverage(list, i, rule));
const coin = (list, chance) => (i, p) => (p.qty || Math.random() >= chance ? null : (Math.random() < 0.5 ? 1 : -1) * leverage(list, i));
const hold = (i, p) => (p.qty ? null : 1);

function compare(list, from, to, flips = 300) {
    const mine = run(list, from, to, aoa(list), AOA);
    const chance = mine.trades / Math.max(1, mine.flat);
    const coins = Array.from({ length: flips }, () => run(list, from, to, coin(list, chance), AOA)).sort((a, b) => a.gain - b.gain);
    return { mine, hold: run(list, from, to, hold, null, true), coin: { ...coins[flips >> 1], beat: pct(coins.filter((c) => c.gain < mine.gain).length / flips) }, chance };
}

async function backtest() {
    const list = await candles(0);
    const year = (i) => new Date(list[i].t).getUTCFullYear();
    const all = compare(list, WARMUP, list.length);
    const years = {};
    for (let i = WARMUP, from = i; i <= list.length; i++) {
        if (i < list.length && year(i) === year(from)) continue;
        years[year(from)] = compare(list, from, i, 100);
        from = i;
    }
    const result = { at: new Date().toISOString(), from: new Date(list[WARMUP].t).toISOString(), all, years };
    return { result, list };
}

module.exports = { backtest, run, aoa };

if (require.main === module) {
    backtest().then(({ result, list }) => {
        fs.writeFileSync(FILE, JSON.stringify(result, null, 1));
        const row = (k, r) => console.log(k, '| 박스 매매', `${r.mine.gain}% 승률 ${r.mine.win}% (${r.mine.trades}번) 최대손실 ${r.mine.mdd}%`, '| 들고있기', `${r.hold.gain}% 최대손실 ${r.hold.mdd}%`, '| 동전(가운데값)', `${r.coin.gain}% 승률 ${r.coin.win}%`, '| 동전을 이긴 비율', `${r.coin.beat}%`);
        row(`전체(${result.from.slice(0, 10)}~)`, result.all);
        for (const [y, r] of Object.entries(result.years)) row(y, r);
        // 우리가 정한 값에 결과가 얼마나 좌우되는지
        for (const [k, vs] of Object.entries({ boxDays: [3, 14, 30], edge: [0.05, 0.25], spike: [0, 1.5, 3] })) {
            for (const v of vs) {
                const r = run(list, WARMUP, list.length, aoa(list, { ...AOA, [k]: v }), AOA);
                console.log(`바꿔보기 ${k}=${v}: ${r.gain}% 승률 ${r.win}% (${r.trades}번) 최대손실 ${r.mdd}%`);
            }
        }
    }).catch((err) => { console.error(err); process.exit(1); });
}
