// 워뇨띠 기록형 규칙을 과거 가격으로 시험한다: node jarvis/trader/backtest-record.js
// 규칙은 2018~2020년으로 정했으니, 믿을 수 있는 성적은 2021년 이후다. 이 결과를 보고 규칙을 다시 고치면 시험의 의미가 없어진다.
const { WEEK, newPlayer, volumeSums, step } = require('./record');
const { candles, M15 } = require('./market');

// side(신호) → 실제로 걸 방향. 비교용으로 반대·동전을 넣는다
function run(list, sums, from, to, side = (s) => s) {
    const p = newPlayer(1);
    const years = {};
    for (let i = from; i < to; i++) {
        step(p, list, sums, i);
        if (p.next) p.next = side(p.next);
        years[new Date(list[i].t).getUTCFullYear()] = p.money;
    }
    return { p, years };
}

const percent = (x) => `${((x - 1) * 100).toFixed(1)}%`;

async function main() {
    const list = await candles(Date.parse('2018-02-20'), M15);
    const sums = volumeSums(list);
    const at = (day) => list.findIndex((c) => c.t >= Date.parse(day));
    for (const [name, from, to] of [['정한 기간 2018-03~2020', at('2018-03-05'), at('2021-01-01')], ['시험 2021~지금', at('2021-01-01'), list.length]]) {
        const { p, years } = run(list, sums, from, to);
        let before = 1;
        const byYear = Object.entries(years).map(([y, m]) => { const t = `${y} ${percent(m / before)}`; before = m; return t; });
        const coins = Array.from({ length: 200 }, () => run(list, sums, from, to, () => (Math.random() < 0.5 ? 1 : -1)).p.money).sort((a, b) => a - b);
        console.log(`[${name}] 기록형 ${percent(p.money)} · 승률 ${Math.round((p.wins / p.trades) * 100)}% (${p.trades}번) · 최대 손실 ${Math.round(p.mdd * 100)}%`);
        console.log(`  해마다: ${byYear.join(' | ')}`);
        console.log(`  반대로 걸기 ${percent(run(list, sums, from, to, (s) => -s).p.money)} · 같은 때 동전으로 방향 정하기(가운데값) ${percent(coins[100])}, 기록형이 이긴 비율 ${coins.filter((m) => m < p.money).length / 2}% · 그냥 들고 있기 ${percent(list[to - 1].c / list[from].o)}`);
    }
}

if (require.main === module) main().catch((err) => { console.error(err.message); process.exitCode = 1; });
