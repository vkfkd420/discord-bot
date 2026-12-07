const axios = require('axios');

const NAVER_STOCK_API = 'https://m.stock.naver.com/api/stock';
const YAHOO_CHART = 'https://query1.finance.yahoo.com/v8/finance/chart';
const UA = { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)' };

function parseSignedQuant(str) {
    const raw = String(str ?? '').replace(/,/g, '');
    if (!raw || raw === '-') return 0;
    const n = Number(raw.replace(/[+]/g, ''));
    if (Number.isNaN(n)) return 0;
    return raw.startsWith('-') ? -Math.abs(n) : n;
}

function computeRsi(closes, period = 14) {
    if (closes.length < period + 1) return null;

    let gains = 0;
    let losses = 0;
    for (let i = closes.length - period; i < closes.length; i++) {
        const diff = closes[i] - closes[i - 1];
        if (diff >= 0) gains += diff;
        else losses -= diff;
    }

    const avgGain = gains / period;
    const avgLoss = losses / period;
    if (avgLoss === 0) return 100;

    const rs = avgGain / avgLoss;
    return 100 - 100 / (1 + rs);
}

function computeHv(closes, window = 20) {
    if (closes.length < window + 1) return null;

    const slice = closes.slice(-window - 1);
    const returns = [];
    for (let i = 1; i < slice.length; i++) {
        returns.push(Math.log(slice[i] / slice[i - 1]));
    }

    const mean = returns.reduce((a, b) => a + b, 0) / returns.length;
    const variance = returns.reduce((a, b) => a + (b - mean) ** 2, 0) / returns.length;
    return Math.sqrt(variance) * Math.sqrt(252) * 100;
}

function hvPercentile(closes, window = 20) {
    if (closes.length < window + 25) return { hv: null, ivRankProxy: null, ivPercentileProxy: null };

    const hvs = [];
    for (let i = window + 1; i <= closes.length; i++) {
        const hv = computeHv(closes.slice(0, i), window);
        if (hv != null) hvs.push(hv);
    }

    if (!hvs.length) return { hv: null, ivRankProxy: null, ivPercentileProxy: null };

    const current = hvs[hvs.length - 1];
    const sorted = [...hvs].sort((a, b) => a - b);
    const pct = (sorted.filter((v) => v <= current).length / sorted.length) * 100;

    return { hv: current, ivRankProxy: pct, ivPercentileProxy: pct };
}

function chartSymbol(item) {
    if (item.kind === 'us') return item.ticker;
    return `${item.code}${item.suffix || '.KS'}`;
}

function buildVolumeContext(quote) {
    if (!quote.volumeRatio) {
        return { signal: 'unknown', line: `거래량 ${quote.volume}`, description: null };
    }

    const ratio = quote.volumeRatio;
    const line = `거래량 ${quote.volume} (평균 대비 ${ratio.toFixed(1)}배)`;

    if (ratio >= 1.5) {
        return {
            signal: 'high',
            line,
            description: quote.isUp ? '거래량 동반 상승' : '거래량 동반 하락',
        };
    }
    if (ratio <= 0.7) {
        return { signal: 'low', line, description: '거래량 평균 이하' };
    }

    return { signal: 'normal', line, description: '거래량 평균 수준' };
}

async function fetchKrInvestorFlow(code, days = 5) {
    const res = await axios.get(`${NAVER_STOCK_API}/${code}/trend`, {
        params: { pageSize: days, bizdateType: 'day' },
        headers: UA,
        timeout: 10000,
        validateStatus: () => true,
    });

    const rows = Array.isArray(res.data) ? res.data : [];
    if (!rows.length) return null;

    const today = {
        foreign: parseSignedQuant(rows[0].foreignerPureBuyQuant),
        institution: parseSignedQuant(rows[0].organPureBuyQuant),
        retail: parseSignedQuant(rows[0].individualPureBuyQuant),
    };

    const sum5 = rows.reduce(
        (acc, row) => ({
            foreign: acc.foreign + parseSignedQuant(row.foreignerPureBuyQuant),
            institution: acc.institution + parseSignedQuant(row.organPureBuyQuant),
            retail: acc.retail + parseSignedQuant(row.individualPureBuyQuant),
        }),
        { foreign: 0, institution: 0, retail: 0 }
    );

    return { today, sum5, days: rows.length };
}

async function fetchTechnicalMetrics(item) {
    const symbol = chartSymbol(item);
    const res = await axios.get(`${YAHOO_CHART}/${encodeURIComponent(symbol)}`, {
        params: { range: '6mo', interval: '1d' },
        headers: UA,
        timeout: 10000,
        validateStatus: () => true,
    });

    const closes =
        res.data?.chart?.result?.[0]?.indicators?.quote?.[0]?.close?.filter(Boolean) || [];
    if (closes.length < 15) return null;

    const price = closes[closes.length - 1];
    const hvData = hvPercentile(closes);

    return {
        rsi: computeRsi(closes),
        hv: hvData.hv,
        ivRankProxy: hvData.ivRankProxy,
        ivPercentileProxy: hvData.ivPercentileProxy,
        ret5d: closes.length >= 6 ? ((price / closes[closes.length - 6]) - 1) * 100 : null,
        ret20d: closes.length >= 21 ? ((price / closes[closes.length - 21]) - 1) * 100 : null,
    };
}

function classifyFlow(flow, quote, volumeContext) {
    if (flow) {
        const smartToday = flow.today.foreign + flow.today.institution;
        const smart5d = flow.sum5.foreign + flow.sum5.institution;

        let signal = 'neutral';
        if (smartToday > 0 && smart5d >= 0) signal = 'strong';
        else if (smartToday < 0 && smart5d <= 0) signal = 'weak';
        else if (smartToday > 0 || smart5d > 0) signal = 'strong';
        else if (smartToday < 0 || smart5d < 0) signal = 'weak';

        const fmt = (n) => (n >= 0 ? '순매수' : '순매도');
        return {
            signal,
            summary: `외국인·기관 ${fmt(smartToday)}, 개인 ${fmt(flow.today.retail)}`,
            detail: flow,
        };
    }

    if (volumeContext.signal === 'high') {
        return {
            signal: quote.isUp ? 'strong' : 'weak',
            summary: quote.isUp ? '거래량 동반 매수세' : '거래량 동반 매도세',
            detail: null,
        };
    }

    return { signal: 'neutral', summary: '수급 신호 혼재', detail: null };
}

function classifyOptionsProxy(tech, volumeContext) {
    if (!tech) {
        return {
            signal: 'normal',
            summary: '변동성 데이터 제한',
            note: '옵션 IV·P/C 미제공',
        };
    }

    let score = 0;
    const { rsi, ivRankProxy, ret5d } = tech;

    if (ivRankProxy != null) {
        if (ivRankProxy >= 80) score += 2;
        else if (ivRankProxy >= 60) score += 1;
        else if (ivRankProxy <= 30) score -= 1;
    }
    if (rsi != null) {
        if (rsi >= 70) score += 1;
        if (rsi <= 30) score -= 1;
    }
    if (ret5d != null && Math.abs(ret5d) >= 8) score += 1;
    if (volumeContext.signal === 'high') score += 1;

    let signal = 'normal';
    if (score >= 3) signal = 'overheated';
    else if (score >= 2) signal = 'caution';
    else if (score <= -1) signal = 'undervalued';

    const ivLabel =
        ivRankProxy == null ? '?' : ivRankProxy >= 70 ? '높음' : ivRankProxy <= 30 ? '낮음' : '보통';
    const rsiLabel = rsi == null ? '?' : rsi >= 70 ? '과매수권' : rsi <= 30 ? '과매도권' : '중립';

    return {
        signal,
        summary: `변동성 ${ivLabel}, 모멘텀 ${rsiLabel}`,
        note: '옵션 IV·P/C 미제공 — HV·RSI 대체',
        detail: tech,
    };
}

async function fetchWhyMarketData(item, quote) {
    const volumeContext = buildVolumeContext(quote);

    const [flowRaw, tech] = await Promise.all([
        item.kind === 'kr' ? fetchKrInvestorFlow(item.code) : Promise.resolve(null),
        fetchTechnicalMetrics(item),
    ]);

    const flow = classifyFlow(flowRaw, quote, volumeContext);
    const options = classifyOptionsProxy(tech, volumeContext);

    return {
        volumeContext,
        flow,
        options,
        tech,
        flowRaw,
    };
}

module.exports = {
    buildVolumeContext,
    fetchWhyMarketData,
    classifyFlow,
    classifyOptionsProxy,
};
