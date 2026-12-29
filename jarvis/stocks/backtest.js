// "대가 따라하기"를 과거 공시와 주가로 시험한다: node jarvis/stocks/backtest.js
// 배당을 넣은 달러 수익률로 S&P500(SPY)과 비교한다. 지금 유명한 투자자를 골랐으니 실제보다 좋게 나올 수 있다.
const gurus = require('./gurus');
const { histories } = require('./market');
const { newPlayer, step } = require('./portfolio');

async function main() {
    const from = '2014-02-17';
    const all = await gurus.filings('2013-10-01');
    const today = new Date().toISOString().slice(0, 10);
    const dates = [];
    for (let y = 2014; y <= Number(today.slice(0, 4)); y++) for (const d of gurus.REBALANCE) if (`${y}-${d}` <= today) dates.push(`${y}-${d}`);
    const picks = Object.fromEntries(dates.map((d) => [d, gurus.pick(all, d).weights]));
    const issuers = Object.fromEntries(all.flatMap((f) => f.top.filter((t) => t.symbol).map((t) => [t.symbol, t.issuer])));
    const symbols = [...new Set(Object.values(picks).flatMap(Object.keys))];
    const prices = await histories([...symbols, 'SPY'], '2014-01-02');
    const lost = all.flatMap((f) => f.top).filter((t) => !t.symbol || !prices[t.symbol]);
    const slots = dates.flatMap((d) => gurus.pick(all, d).who.flatMap((w) => all.find((f) => f.guru === w.guru && f.filed === w.filed).top));
    console.log(`담을 자리 ${slots.length}개 중 가격이 있는 자리 ${Math.round((slots.filter((t) => prices[t.symbol]).length / slots.length) * 100)}%`);
    console.log(`종목 ${symbols.length}개, 가격이나 기호를 못 구한 회사: ${[...new Set(lost.map((t) => t.issuer))].join(', ') || '없음'}`);
    if (process.argv.includes('--names')) for (const s of symbols) if (prices[s]) console.log(`${s} | 공시 ${issuers[s]} | 주가 ${prices[s].name} | ${prices[s].dates[0]}~${prices[s].dates.at(-1)}`);

    const p = newPlayer(1);
    const spy = newPlayer(1);
    spy.target = { at: from, weights: { SPY: 1 } };
    const years = {};
    for (const d of prices.SPY.dates.filter((x) => x >= from)) {
        const due = dates.filter((x) => x <= d).at(-1);
        if (due && p.picked !== due) { p.picked = due; p.target = { at: due, weights: picks[due] }; }
        step(p, d, prices, true, false);
        step(spy, d, prices, true, false);
        years[d.slice(0, 4)] = [p.value, spy.value];
    }
    const pc = (x) => `${((x - 1) * 100).toFixed(1)}%`;
    let last = [1, 1];
    let better = 0;
    for (const [y, v] of Object.entries(years)) {
        const [a, b] = v.map((x, i) => x / last[i]);
        if (a > b) better++;
        console.log(`${y} 대가 ${pc(a)} / S&P500 ${pc(b)}`);
        last = v;
    }
    console.log(`전체 대가 ${pc(p.value)} 최대 손실 ${Math.round(p.mdd * 100)}% / S&P500 ${pc(spy.value)} 최대 손실 ${Math.round(spy.mdd * 100)}% · 이긴 해 ${better}/${Object.keys(years).length}`);
}

if (require.main === module) main().catch((err) => { console.error(err.config?.url || '', err.message); process.exitCode = 1; });
