// 가격과 공개 계정 정보를 읽는다. 누구나 볼 수 있는 자료만 쓰고 로그인·거래는 하지 않는다.
const axios = require('axios');

const H4 = 4 * 3600 * 1000;
const M15 = 15 * 60 * 1000;
const http = axios.create({ timeout: 40000, headers: { 'User-Agent': 'Mozilla/5.0' } });

// 끝난 비트코인 봉을 since(밀리초)부터 읽는다 (바이낸스 공개 시세). size: 봉 길이 H4 또는 M15
async function candles(since, size = H4) {
    const out = [];
    for (let from = since; ;) {
        const { data } = await http.get('https://data-api.binance.vision/api/v3/klines', { params: { symbol: 'BTCUSDT', interval: size === M15 ? '15m' : '4h', startTime: from, limit: 1000 } });
        out.push(...data.map(([t, o, h, l, c, v]) => ({ t, o: +o, h: +h, l: +l, c: +c, v: +v })));
        if (data.length < 1000) break;
        from = data.at(-1)[0] + size;
    }
    return out.filter((c) => c.t + size <= Date.now());
}

// 하이퍼리퀴드 공개 순위표에서 지켜볼 계정을 고른다: { pros, losers } (주소 목록)
// 고수는 누적 100만 달러 넘게 번 계정, 손실은 50만 달러 넘게 잃은 계정. 이번 달에 거래했고,
// 거래액이 손익의 200배를 넘는 계정(사고팔기를 쉬지 않는 자동매매로 보임)은 뺀다.
async function pickAccounts(count = 100) {
    const { data } = await http.get('https://stats-data.hyperliquid.xyz/Mainnet/leaderboard');
    const rows = data.leaderboardRows.map((r) => {
        const w = Object.fromEntries(r.windowPerformances);
        return { id: r.ethAddress, money: +r.accountValue, pnl: +w.allTime.pnl, volume: +w.allTime.vlm, month: +w.month.vlm };
    }).filter((r) => r.month > 0 && r.volume > 0 && r.volume <= Math.abs(r.pnl) * 200);
    const ids = (list) => list.slice(0, count).map((r) => r.id);
    return {
        pros: ids(rows.filter((r) => r.pnl > 1e6 && r.money > 1e5).sort((a, b) => b.pnl - a.pnl)),
        losers: ids(rows.filter((r) => r.pnl < -5e5 && r.money > 1e4).sort((a, b) => a.pnl - b.pnl)),
    };
}

// 계정들이 지금 비트코인을 어느 쪽에 걸었는지 센다: { long, short, read(읽은 계정 수) }
async function bitcoinSides(ids) {
    const out = { long: 0, short: 0, read: 0 };
    const queue = [...ids];
    await Promise.all(Array.from({ length: 5 }, async () => {
        for (let user = queue.pop(); user; user = queue.pop()) {
            try {
                const { data } = await http.post('https://api.hyperliquid.xyz/info', { type: 'clearinghouseState', user }, { timeout: 15000 });
                const size = Number(data.assetPositions.find((p) => p.position.coin === 'BTC')?.position.szi || 0);
                out.read++;
                if (size) out[size > 0 ? 'long' : 'short']++;
            } catch { /* 못 읽은 계정은 세지 않는다 */ }
        }
    }));
    return out;
}

module.exports = { candles, pickAccounts, bitcoinSides, H4, M15 };
