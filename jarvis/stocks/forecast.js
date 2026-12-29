// AI의 예측 성적표: "4주 뒤 그 나라 지수보다 더 올랐을지"를 적어 두고, 때가 되면 실제 가격으로 채점한다.
const { isKorean, priceAt } = require('./market');

const WEEKS = 4;
const GIVE_UP_DAYS = 14; // 가격이 끊겨 이만큼 지나도 채점하지 못하면 뺀다
const indexOf = (symbol) => (isKorean(symbol) ? '069500.KS' : 'SPY');
const plus = (date, days) => new Date(Date.parse(date) + days * 864e5).toISOString().slice(0, 10);

const waiting = (calls) => calls.filter((c) => c.hit === undefined && !c.dropped);

// 예측을 적는다. list: [{ symbol, beat(지수보다 더 오를지), sure(확신 %) }]
const write = (list, today) => list.map((c) => ({ ...c, at: today, due: plus(today, WEEKS * 7) }));

// today(두 나라 장이 모두 끝난 날)까지 때가 된 예측을 채점한다. 예측한 다음 거래일 종가부터 마지막 날 종가까지를 지수와 비교한다.
function grade(calls, today, prices) {
    for (const c of waiting(calls)) {
        if (c.due > today) continue;
        const [mine, index] = [prices[c.symbol], prices[indexOf(c.symbol)]];
        const both = new Set(index.dates);
        const days = (mine?.dates || []).filter((d) => d > c.at && d <= c.due && both.has(d));
        if (days.length < 10) { // 4주면 보통 20일쯤 거래한다
            if (today >= plus(c.due, GIVE_UP_DAYS)) c.dropped = true;
            continue;
        }
        const gain = (h) => priceAt(h, days.at(-1)) / priceAt(h, days[0]) - 1;
        c.gain = gain(mine);
        c.index = gain(index);
        c.hit = (c.gain > c.index) === c.beat;
    }
}

const done = (calls) => calls.filter((c) => c.hit !== undefined);
const percent = (x) => `${Math.round(x * 100)}%`;

function scoreLine(calls) {
    const list = done(calls);
    const left = waiting(calls);
    if (!list.length) return left.length ? `🎯 AI 예측 ${left.length}개를 기다리는 중 (첫 채점 ${left.map((c) => c.due).sort()[0]})` : null;
    const hits = list.filter((c) => c.hit).length;
    const sure = list.reduce((a, c) => a + c.sure, 0) / list.length;
    return `🎯 AI 예측 ${list.length}개 중 ${hits}개 적중 (${percent(hits / list.length)}, AI가 말한 확신은 평균 ${Math.round(sure)}%) · 채점 대기 ${left.length}개`;
}

// AI에게 다시 보여줄 지난 예측 성적
function lessons(calls, name) {
    const list = done(calls);
    if (!list.length) return [];
    const signed = (x) => `${x >= 0 ? '+' : ''}${(x * 100).toFixed(1)}%`;
    const rate = (part) => (part.length ? `${part.length}개 중 ${part.filter((c) => c.hit).length}개 적중` : '없음');
    return [
        `전체 ${rate(list)} / 지수보다 오른다고 한 것 ${rate(list.filter((c) => c.beat))} / 못 오른다고 한 것 ${rate(list.filter((c) => !c.beat))}`,
        ...list.slice(-15).map((c) => `${c.at} ${c.symbol} ${name(c.symbol)}: 지수보다 ${c.beat ? '더 오른다' : '못 오른다'}(확신 ${c.sure}%) → ${c.hit ? '맞음' : '틀림'}, 종목 ${signed(c.gain)} 지수 ${signed(c.index)}. 그때 이유: ${c.why}`),
    ];
}

module.exports = { write, grade, waiting, scoreLine, lessons };
