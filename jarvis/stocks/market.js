// 주가·환율·종목 목록을 읽는다. 로그인 없이 볼 수 있는 자료만 쓰고 거래는 하지 않는다.
const axios = require('axios');

const http = axios.create({ timeout: 30000, headers: { 'User-Agent': 'Mozilla/5.0' } });
const FX = 'KRW=X'; // 원/달러 환율
const isKorean = (symbol) => /\.K[SQ]$/.test(symbol);

// 끝난 날의 종가: { dates: ['2026-12-28', …], prices: […], name }. 배당과 액면분할을 반영한 값이라 수익률 계산에만 쓴다.
async function history(symbol, since) {
    const { data } = await http.get(`https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(symbol)}`, {
        params: { interval: '1d', period1: Math.floor(Date.parse(since) / 1000), period2: Math.floor(Date.now() / 1000) + 86400 },
    });
    const { meta, timestamp = [], indicators } = data.chart.result[0];
    const day = (t) => new Date((t + meta.gmtoffset) * 1000).toISOString().slice(0, 10);
    const end = meta.currentTradingPeriod?.regular?.end;
    const open = symbol !== FX && end && Date.now() / 1000 < end + 900 ? day(end) : null; // 아직 장이 안 끝난 날
    const closes = indicators.adjclose?.[0]?.adjclose || indicators.quote[0].close || [];
    const out = { dates: [], prices: [], name: meta.longName || meta.shortName || symbol };
    timestamp.forEach((t, i) => {
        const d = day(t);
        if (!(closes[i] > 0) || d === open) return;
        if (out.dates.at(-1) === d) out.prices[out.prices.length - 1] = closes[i];
        else { out.dates.push(d); out.prices.push(closes[i]); }
    });
    return out;
}

// 여러 종목을 한꺼번에 읽는다: { 종목: history }. 없는 종목(404)은 빼고, 그 밖의 오류는 그대로 낸다.
async function histories(symbols, since) {
    const out = {};
    const queue = [...new Set(symbols)];
    await Promise.all(Array.from({ length: 5 }, async () => {
        for (let s = queue.pop(); s; s = queue.pop()) {
            try {
                const h = await history(s, since);
                if (h.dates.length) out[s] = h;
            } catch (err) {
                if (![400, 404].includes(err.response?.status)) throw err;
            }
        }
    }));
    return out;
}

// 그날(없으면 그 전 마지막 날)의 가격. 아직 없던 때면 null
function priceAt(h, date) {
    let lo = 0;
    let hi = h.dates.length;
    while (lo < hi) {
        const mid = (lo + hi) >> 1;
        if (h.dates[mid] <= date) lo = mid + 1;
        else hi = mid;
    }
    return lo ? h.prices[lo - 1] : null;
}

// 고를 수 있는 종목: 코스피와 미국에서 시가총액이 큰 회사 100개씩 [{ symbol, name }]
async function universe() {
    const { data } = await http.get('https://m.stock.naver.com/api/stocks/marketValue/KOSPI?page=1&pageSize=100');
    const korean = data.stocks.filter((s) => s.stockEndType === 'stock').map((s) => ({ symbol: `${s.itemCode}.KS`, name: s.stockName }));
    const lists = await Promise.all(['NASDAQ', 'NYSE'].map((x) => http.get(`https://api.stock.naver.com/stock/exchange/${x}/marketValue?page=1&pageSize=100`)));
    const us = lists.flatMap((r) => r.data.stocks)
        .filter((s) => s.stockEndType === 'stock' && /^[A-Z]+([./ ][A-Z])?$/.test(s.symbolCode))
        .map((s) => ({ symbol: s.symbolCode.replace(/[./ ]/, '-'), name: s.stockName, size: Number(String(s.marketValue).replace(/,/g, '')) }))
        .sort((a, b) => b.size - a.size).slice(0, 100).map(({ symbol, name }) => ({ symbol, name }));
    if (korean.length < 50 || us.length < 50) throw new Error(`종목 목록이 모자라요 (한국 ${korean.length}, 미국 ${us.length})`);
    return [...korean, ...us];
}

module.exports = { history, histories, priceAt, universe, isKorean, FX, http };
