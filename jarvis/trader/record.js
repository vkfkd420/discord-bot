// "워뇨띠 기록형" 규칙. 워뇨띠가 공개한 비트멕스 체결기록 중 2018~2020년 비트코인 매매의 습관을 15분봉 규칙으로 옮겼다.
// 1시간 안에 크게 움직이고 거래량이 늘면 반대로, 두 번에 나눠, 자산의 1배까지만 들어간다.
// "익숙한 모양"을 알아보는 감각은 기록에 없어서 담지 못했다. 규칙 값은 backtest-record.js에서 2018~2020년 시세로만 정했다.
const { COST, FUNDING } = require('./engine');

const HOUR = 4; // 1시간 = 15분봉 4개
const WEEK = 7 * 24 * HOUR;

const RULE = {
    move: 0.02, // 1시간에 이만큼 움직이면
    volume: 1.5, // 그 1시간 거래량이 지난 1주일 평균의 1.5배 이상일 때
    add: 0.01, // 이만큼 더 불리해지면 나머지 절반을 넣는다
    take: 0.01, // 평균 가격에서 이만큼 이기면 정리
    stop: 0.03, // 이만큼 지면 정리
    hold: 12 * HOUR, // 그래도 안 끝나면 12시간 뒤 정리
    cost: COST, // 급하게 사고팔 때(첫 진입·손절·시간 초과) 드는 수수료와 가격 밀림
    limitCost: 0.0002, // 미리 걸어둔 주문(물타기·익절)의 수수료
};

const newPlayer = (money) => ({ money, start: money, peak: money, mdd: 0, trades: 0, wins: 0, qty: 0, last: null, pos: null, next: 0 });

// 거래량 누적합을 미리 만들어 두면 과거 시험이 빠르다
const volumeSums = (list) => list.reduce((s, c) => (s.push(s.at(-1) + c.v), s), [0]);

// i번째 봉까지 보고 정한다. 1: 산다, -1: 내린다에 건다, 0: 쉰다
function signal(list, sums, i, rule = RULE) {
    if (i < WEEK) return 0;
    const move = list[i].c / list[i - HOUR].c - 1;
    if (Math.abs(move) < rule.move) return 0;
    const hour = (sums[i + 1] - sums[i + 1 - HOUR]) / HOUR;
    const week = (sums[i + 1] - sums[i + 1 - WEEK]) / WEEK;
    return hour >= week * rule.volume ? -Math.sign(move) : 0;
}

function mark(p, price) {
    p.money += p.qty * (price - p.last);
    p.last = price;
    p.peak = Math.max(p.peak, p.money);
    p.mdd = Math.max(p.mdd, 1 - p.money / p.peak);
}

function buy(p, price, side, amount, cost) {
    mark(p, price);
    p.money -= amount * cost;
    const qty = (side * amount) / price;
    const total = p.qty + qty;
    p.pos.avg = (Math.abs(p.qty) * p.pos.avg + Math.abs(qty) * price) / Math.abs(total);
    p.qty = total;
}

function close(p, price, cost) {
    mark(p, price);
    p.money -= Math.abs(p.qty) * price * cost;
    p.trades++;
    if (p.money > p.pos.from) p.wins++;
    p.qty = 0;
    p.pos = null;
}

// 15분봉 하나를 진행한다. 한 봉에서 여러 가격에 닿았으면 나쁜 쪽(물타기·손절)이 먼저 왔다고 본다.
function step(p, list, sums, i, rule = RULE) {
    const c = list[i];
    if (p.last === null) p.last = c.o;
    mark(p, c.o);
    if (p.next && !p.pos) {
        p.pos = { side: p.next, from: p.money, size: p.money / 2, first: c.o, avg: 0, added: false, bars: 0 };
        buy(p, c.o, p.next, p.pos.size, rule.cost);
    }
    p.next = 0;
    if (p.pos) {
        const { side } = p.pos;
        const [bad, good] = side > 0 ? [c.l, c.h] : [c.h, c.l];
        const worse = (price) => (side > 0 ? Math.min(price, c.o) : Math.max(price, c.o)); // 시가부터 지나쳤으면 시가
        const addAt = p.pos.first * (1 - side * rule.add);
        if (!p.pos.added && side * (bad - addAt) <= 0) {
            buy(p, worse(addAt), side, p.pos.size, rule.limitCost);
            p.pos.added = true;
        }
        const stopAt = p.pos.avg * (1 - side * rule.stop);
        const takeAt = p.pos.avg * (1 + side * rule.take);
        if (side * (bad - stopAt) <= 0) close(p, worse(stopAt), rule.cost);
        else if (side * (good - takeAt) >= 0) close(p, takeAt, rule.limitCost);
        else if (++p.pos.bars >= rule.hold) close(p, c.c, rule.cost);
    }
    mark(p, c.c);
    if (p.qty > 0) p.money -= p.qty * c.c * (FUNDING / 16); // 오른다 쪽이 내는 펀딩비 (4시간 몫을 15분으로 나눔)
    if (!p.pos) p.next = signal(list, sums, i, rule);
}

module.exports = { RULE, WEEK, newPlayer, volumeSums, signal, step };
