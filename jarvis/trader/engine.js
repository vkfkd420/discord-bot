// 가상 매매 계산. 과거 시험(backtest.js)과 실제 진행 중인 대결(contest.js)이 같은 코드를 쓴다. 실제 돈·거래소 계정과는 연결하지 않는다.
// 4시간봉 { t, o, h, l, c, v } 하나가 끝날 때마다 다음 봉 시가에 할 일을 정한다 (끝난 봉만 보고 판단).
const COST = 0.0007; // 사고팔 때마다 드는 수수료와 가격 밀림 (거래 금액의 0.07%)
const FUNDING = 0.00005; // 오른다에 건 쪽이 4시간마다 내는 돈 (8시간 0.01%). 내린다 쪽이 받는 돈은 치지 않는다
const DAY = 6; // 하루 = 4시간봉 6개

// 워뇨띠(AOA) 인터뷰에서 옮긴 규칙 (한국경제 2025-09-19). boxDays·edge·spike는 말에 숫자가 없어 우리가 정한 값.
const AOA = {
    boxDays: 7, // "나름의 박스를 정해두고 싸다 싶으면 사고 비싸다 싶으면 판다"
    edge: 0.15, // 박스의 아래·위 15% 안이면 싸다·비싸다로 본다
    spike: 2, // "거래량이 터지는 지점": 최근 하루 안에 평소(30일)의 2배
    take: 0.05, // "전체 시드의 5% 정도면 만족하고 익절"
    stop: 0.10, // "최대 허용 손실은 요즘 -10%"
    maxLeverage: 2, // "초기에도 전체 자산 대비 많아봤자 2~3배"
    calmVol: 0.03, // "변동성이 클수록 포지션을 적게": 하루 변동이 3%를 넘으면 그만큼 줄인다
};
const WARMUP = 30 * DAY;

const mean = (a) => a.reduce((x, y) => x + y, 0) / a.length;

// 최근 7일의 하루 변동폭으로 정한 배율
function leverage(candles, i, rule = AOA) {
    const r = [];
    for (let k = i - 7 * DAY + 1; k <= i; k++) r.push(Math.log(candles[k].c / candles[k - 1].c));
    const daily = Math.sqrt(mean(r.map((x) => x * x)) * DAY);
    return Math.min(rule.maxLeverage, rule.maxLeverage * (rule.calmVol / daily));
}

// 1: 오른다, -1: 내린다, 0: 쉰다
function aoaSignal(candles, i, rule = AOA) {
    if (i < WARMUP) return 0;
    const box = candles.slice(i - rule.boxDays * DAY + 1, i + 1);
    const high = Math.max(...box.map((c) => c.h));
    const low = Math.min(...box.map((c) => c.l));
    const usual = mean(candles.slice(i - WARMUP + 1, i + 1).map((c) => c.v));
    if (Math.max(...candles.slice(i - DAY + 1, i + 1).map((c) => c.v)) < usual * rule.spike) return 0;
    const at = (candles[i].c - low) / (high - low);
    return at <= rule.edge ? 1 : at >= 1 - rule.edge ? -1 : 0;
}

// money: 지금 자산, qty: 들고 있는 양(내린다에 걸면 음수), last: 마지막으로 계산한 가격, from: 이번 매매를 시작할 때의 자산
const newPlayer = (money) => ({ money, start: money, qty: 0, last: null, from: null, next: null, trades: 0, wins: 0, peak: money, mdd: 0 });

function mark(p, price) {
    p.money = Math.max(0, p.money + p.qty * (price - p.last));
    p.last = price;
    p.peak = Math.max(p.peak, p.money);
    p.mdd = Math.max(p.mdd, 1 - p.money / p.peak);
}

// target: 자산의 몇 배를 걸지 (1 = 전부 오른다, -1 = 전부 내린다, 0 = 정리)
function trade(p, target) {
    const qty = (target * p.money) / p.last;
    const flips = Math.sign(qty) !== Math.sign(p.qty);
    p.money = Math.max(0, p.money - Math.abs(qty - p.qty) * p.last * COST);
    if (flips && p.qty) {
        p.trades++;
        if (p.money > p.from) p.wins++;
    }
    if (flips) p.from = qty ? p.money : null;
    p.qty = qty;
}

// spot: 빌리지 않고 그냥 사서 들고 있는 경우라 FUNDING을 내지 않는다.
// 봉 하나를 진행한다. exits가 있으면 봉 안에서 손절·익절한다 (둘 다 닿았으면 손절로 친다).
function step(p, candle, exits = null, spot = false) {
    if (p.last === null) p.last = candle.o;
    mark(p, candle.o);
    if (p.next !== null) {
        trade(p, p.next);
        p.next = null;
    }
    if (p.qty > 0 && !spot) p.money -= p.qty * candle.o * FUNDING;
    if (exits && p.qty) {
        const at = (goal) => p.last + (goal - p.money) / p.qty; // 자산이 goal이 되는 가격
        const [bad, good] = p.qty > 0 ? [candle.l, candle.h] : [candle.h, candle.l];
        const reached = (price, edge, down) => (down ? edge <= price : edge >= price);
        const stop = at(p.from * (1 - exits.stop));
        const take = at(p.from * (1 + exits.take));
        // 시가부터 이미 지나쳤으면 시가에 정리한 것으로 친다
        const passed = p.money <= p.from * (1 - exits.stop) || p.money >= p.from * (1 + exits.take);
        const hit = passed ? candle.o : reached(stop, bad, p.qty > 0) ? stop : reached(take, good, p.qty < 0) ? take : null;
        if (hit !== null) {
            mark(p, hit);
            trade(p, 0);
        }
    }
    mark(p, candle.c);
}

module.exports = { COST, FUNDING, AOA, DAY, WARMUP, aoaSignal, leverage, newPlayer, step };
