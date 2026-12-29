// 가상 계좌 계산. 종목마다 "언제 얼마어치 샀는지"를 적어 두고, 그때부터 가격(미국 종목은 환율도)이 변한 만큼으로 지금 값을 구한다.
// 매번 산 날부터 다시 계산하므로, 주가 자료가 하루 늦게 들어와도 다음에 저절로 맞는다.
const { priceAt, isKorean, FX } = require('./market');

const COST = 0.002; // 사고팔 때마다 드는 수수료·세금·환전 비용 (거래 금액의 0.2%)

const newPlayer = (money) => ({ start: money, cash: money, value: money, pos: {}, last: null, peak: money, mdd: 0, trades: 0, target: null });

// won: 원화로 셀지 (과거 시험은 달러로만 비교하므로 끈다)
function growth(prices, symbol, from, to, won = true) {
    const rate = (s) => {
        const [a, b] = prices[s] ? [priceAt(prices[s], from), priceAt(prices[s], to)] : [];
        return a && b ? b / a : 1; // 가격이 끊긴 종목은 마지막 값 그대로 둔다
    };
    return rate(symbol) * (won && !isKorean(symbol) ? rate(FX) : 1);
}

const values = (p, date, prices, won) => Object.fromEntries(Object.entries(p.pos).map(([s, x]) => [s, x.paid * growth(prices, s, x.from, date, won)]));
const sum = (list) => list.reduce((a, b) => a + b, 0);

// 하루 진행한다. canTrade: 그날 사고팔 수 있는지. target: { at: 정한 날, weights: { 종목: 비중 } }는 정한 다음 날부터 종가로 맞춘다.
// 비중 합이 1보다 작으면 나머지는 현금으로 둔다.
function step(p, date, prices, canTrade, won = true) {
    const now = values(p, date, prices, won);
    p.value = p.cash + sum(Object.values(now));
    p.last = date;
    if (p.target && canTrade && date > p.target.at) {
        const weights = Object.entries(p.target.weights).filter(([s]) => prices[s] && priceAt(prices[s], date));
        const all = sum(weights.map(([, w]) => w));
        if (all > 0) {
            const next = Object.fromEntries(weights.map(([s, w]) => [s, (p.value * w) / Math.max(1, all)]));
            const moved = [...new Set([...Object.keys(now), ...Object.keys(next)])].map((s) => Math.abs((next[s] || 0) - (now[s] || 0)));
            const keep = 1 - (sum(moved) * COST) / p.value;
            p.trades += moved.filter((m) => m > p.value * 0.001).length;
            p.value *= keep;
            p.pos = Object.fromEntries(Object.entries(next).map(([s, v]) => [s, { paid: v * keep, from: date }]));
            p.cash = p.value - sum(Object.values(p.pos).map((x) => x.paid));
            p.target = null;
        }
    }
    p.peak = Math.max(p.peak, p.value);
    p.mdd = Math.max(p.mdd, 1 - p.value / p.peak);
}

module.exports = { newPlayer, step, values, growth, COST };
