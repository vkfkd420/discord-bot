const RSSParser = require('rss-parser');
const { fetchNewsExtended, detectSectors } = require('../utils/fetchNews');
const { fetchIndices } = require('../utils/fetchIndices');
const { fetchCalendarEvents } = require('../utils/fetchCalendar');
const { callLLM } = require('./llmClient');
const { getWhyQuote } = require('./whyQuote');
const { getWatchlistQuote } = require('./watchlistQuote');
const { fetchWhyMarketData } = require('./whyMarketData');

const parser = new RSSParser({ timeout: 5000 });

const SECTOR_LABEL = {
    tech: 'AI/반도체',
    energy: '에너지',
    finance: '금융',
    auto: '자동차/EV',
    pharma: '제약/바이오',
    defense: '방산',
    battery: '2차전지',
    general: '시장',
};

const PEER_MAP = {
    '005930': ['000660'],
    '000660': ['005930'],
    NVDA: ['AMD', 'INTC'],
    AMD: ['NVDA', 'INTC'],
    TSLA: ['RIVN', 'F'],
    AAPL: ['MSFT', 'GOOGL'],
};

const VALID_ACTIONS = ['강력매수', '매수후보', '관망', '일부매도', '매도경고'];
const VALID_FLOW = ['strong', 'neutral', 'weak'];
const VALID_OPTION = ['undervalued', 'normal', 'caution', 'overheated'];

const SYSTEM_PROMPT = `당신은 헤지펀드 퀀트 애널리스트, 옵션 트레이더, 기관 투자자 수준의 시장 분석 AI입니다.

내부적으로 아래 7단계를 깊게 분석한 뒤 최종 결론만 JSON으로 출력하세요.

1. 뉴스·공시·실적·리포트·업종 — 주가를 움직이는 핵심 원인
2. 수급 — 외국인·기관·개인 자금 흐름
3. 거래량 — 평균 대비 신뢰도
4. 옵션/변동성 — IV·IV Rank·P/C·OI (IV 상승=변동성 기대, 상승 신호 아님)
5. 시장 기대 — 가격에 이미 반영된 내러티브
6. 과열도 — IV Rank·RSI·단기 급등·거래량 과열
7. 종합 액션 — 강력매수/매수후보/관망/일부매도/매도경고 + 신뢰도 0~100

판단 규칙:
- 강력매수: 수급 강함, 거래량 증가, 시장 기대 존재, IV 과열 아님, 상승 재료 초기
- 매수후보: 상승 재료, 수급 양호, 시장 기대 존재
- 관망: 방향성 부족, 신호 혼재
- 일부매도: 기대 과열, 단기 급등, IV Rank 높음
- 매도경고: 풋 증가·기관/외국인 매도·악재

출력 규칙:
- headline·marketExpectation·risk는 숫자 나열 없이 짧은 해석만
- marketExpectation은 1~2개
- JSON만 출력

{
  "headline": "20~40자 한줄 결론",
  "marketExpectation": ["가장 중요한 기대 1", "선택적 기대 2"],
  "flowSignal": "strong|neutral|weak",
  "optionSignal": "undervalued|normal|caution|overheated",
  "action": "강력매수|매수후보|관망|일부매도|매도경고",
  "confidence": 0,
  "risk": "가장 큰 리스크 한 줄"
}`;

function getTzParts(timeZone) {
    const parts = new Intl.DateTimeFormat('en-US', {
        timeZone,
        weekday: 'short',
        hour: 'numeric',
        minute: 'numeric',
        hour12: false,
    }).formatToParts(new Date());

    const get = (type) => parts.find((p) => p.type === type)?.value;
    return {
        weekday: get('weekday'),
        hour: Number(get('hour')),
        minute: Number(get('minute')),
    };
}

function isKrMarketOpenHour(kst) {
    if (kst.weekday === 'Sat' || kst.weekday === 'Sun') return false;
    const mins = kst.hour * 60 + kst.minute;
    return mins >= 9 * 60 && mins < 10 * 60;
}

function isUsMarketOpenHour() {
    const et = getTzParts('America/New_York');
    if (et.weekday === 'Sat' || et.weekday === 'Sun') return false;
    const mins = et.hour * 60 + et.minute;
    return mins >= 9 * 60 + 30 && mins < 10 * 60 + 30;
}

function getNewsWindowHours(item) {
    let hours = 24;
    const kst = getTzParts('Asia/Seoul');

    if (kst.weekday === 'Mon') hours = 72;

    if (item.kind === 'kr' && isKrMarketOpenHour(kst)) {
        hours = Math.max(hours, 48);
    }
    if (item.kind === 'us' && isUsMarketOpenHour()) {
        hours = Math.max(hours, 48);
    }

    return hours;
}

function isWithinHours(pubDate, hours) {
    if (!pubDate) return true;
    const published = new Date(pubDate);
    if (Number.isNaN(published.getTime())) return true;
    return Date.now() - published.getTime() <= hours * 60 * 60 * 1000;
}

function buildKeywords(item) {
    const keys = new Set([item.name]);
    if (item.kind === 'us') {
        keys.add(item.ticker);
        keys.add(item.ticker.toLowerCase());
    }
    const compact = item.name.replace(/\s+/g, '');
    if (compact.length >= 2) keys.add(compact);
    return [...keys];
}

function matchesNews(text, keywords) {
    const lower = text.toLowerCase();
    return keywords.some((k) => lower.includes(String(k).toLowerCase()));
}

function matchesSector(newsSectors, stockSectors) {
    return newsSectors.some((s) => stockSectors.includes(s) && s !== 'general');
}

async function fetchUsTickerNews(ticker, maxAgeHours, limit = 10) {
    const url = `https://feeds.finance.yahoo.com/rss/2.0/headline?s=${encodeURIComponent(ticker)}&region=US&lang=en-US`;
    try {
        const feed = await parser.parseURL(url);
        return (feed.items || [])
            .filter((item) => isWithinHours(item.pubDate, maxAgeHours))
            .slice(0, limit)
            .map((item) => ({
                title: item.title || '',
                summary: (item.contentSnippet || item.content || item.title || '').slice(0, 250),
                pubDateRaw: item.pubDate,
            }));
    } catch (e) {
        console.error(`[왜] Yahoo RSS 실패 [${ticker}]:`, e.message);
        return [];
    }
}

function dedupeNews(items) {
    const seen = new Set();
    return items.filter((n) => {
        const key = (n.title || n.summary || '').trim();
        if (!key || seen.has(key)) return false;
        seen.add(key);
        return true;
    });
}

async function collectStockNews(item, cachedNews, maxAgeHours) {
    const keywords = buildKeywords(item);
    const fromCache = cachedNews.filter((n) => matchesNews(`${n.title} ${n.summary}`, keywords));

    if (item.kind === 'us') {
        const tickerNews = await fetchUsTickerNews(item.ticker, maxAgeHours);
        return dedupeNews([
            ...fromCache.map((n) => ({ title: n.title, summary: n.summary })),
            ...tickerNews,
        ]);
    }

    return fromCache.map((n) => ({ title: n.title, summary: n.summary }));
}

function collectSectorNews(stockSectors, cachedNews) {
    return cachedNews
        .filter((n) => matchesSector(n.sectors || [], stockSectors))
        .slice(0, 6)
        .map((n) => ({ title: n.title, summary: n.summary }));
}

function detectStockSectors(item) {
    const text = `${item.name} ${item.ticker || ''} ${item.code || ''}`;
    return detectSectors(text);
}

function kstTodayKey() {
    return new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Seoul' });
}

async function collectCalendarContext() {
    const events = await fetchCalendarEvents();
    const today = kstTodayKey();

    return events
        .filter((e) => e.dateKey === today)
        .filter((e) => e.importance >= 4)
        .slice(0, 5)
        .map((e) => `${e.dateLabel}: ${e.title} (${e.category}) — ${e.impact}`);
}

async function collectIndexContext(item) {
    const defs =
        item.kind === 'kr'
            ? [
                  { label: '코스피', ticker: '^KS11' },
                  { label: '달러/원', ticker: 'KRW=X' },
              ]
            : [
                  { label: 'S&P 500', ticker: '^GSPC' },
                  { label: '나스닥', ticker: '^IXIC' },
                  { label: '달러/원', ticker: 'KRW=X' },
              ];

    const indices = await fetchIndices(defs);
    return indices.filter((i) => i.data);
}

function parseChangePct(str) {
    const m = String(str).match(/([+-]?\d+\.?\d*)/);
    return m ? parseFloat(m[1]) : 0;
}

function indexTrend(indices) {
    const pcts = indices.map((i) => parseChangePct(i.data?.change || ''));
    if (!pcts.length) return 'neutral';
    const avg = pcts.reduce((a, b) => a + b, 0) / pcts.length;
    if (avg >= 0.3) return 'up';
    if (avg <= -0.3) return 'down';
    return 'neutral';
}

async function collectPeerContext(item) {
    const peerKeys = PEER_MAP[item.code] || PEER_MAP[item.ticker] || [];
    if (!peerKeys.length) return [];

    // 비교 종목 시세를 한꺼번에 가져온다 (순서는 PEER_MAP 그대로).
    const quotes = await Promise.all(
        peerKeys.slice(0, 2).map((key) => {
            const peerItem =
                item.kind === 'kr'
                    ? { kind: 'kr', code: key, name: key, suffix: '.KS', market: 'KOSPI' }
                    : { kind: 'us', ticker: key, name: key, market: 'US' };
            return getWatchlistQuote(peerItem);
        })
    );
    return quotes.filter(Boolean).map((q) => `${q.name}: ${q.changePct} (${q.change})`);
}

function extractJson(text) {
    const match = text.match(/\{[\s\S]*\}/);
    if (!match) return null;
    try {
        return JSON.parse(match[0]);
    } catch {
        return null;
    }
}

function inferActionFromSignals(quote, marketData) {
    const { flow, options, volumeContext, tech } = marketData;
    const overheated =
        options.signal === 'overheated' ||
        options.signal === 'caution' ||
        (tech?.rsi != null && tech.rsi >= 72) ||
        (tech?.ret5d != null && tech.ret5d >= 12);

    if (flow.signal === 'weak' && !quote.isUp) {
        return { action: '매도경고', confidence: 62 };
    }
    if (overheated && quote.isUp) {
        return { action: '일부매도', confidence: 58 };
    }
    if (flow.signal === 'strong' && quote.isUp && volumeContext.signal === 'high' && !overheated) {
        return { action: '강력매수', confidence: 68 };
    }
    if (flow.signal === 'strong' && quote.isUp) {
        return { action: '매수후보', confidence: 60 };
    }
    if (flow.signal === 'strong' && !quote.isUp && options.signal === 'undervalued') {
        return { action: '매수후보', confidence: 55 };
    }
    return { action: '관망', confidence: 50 };
}

function buildFallbackAnalysis(quote, ctx, marketData) {
    const sectorLabel = SECTOR_LABEL[ctx.primarySector] || '시장';
    const direction = quote.isUp ? '상승' : '하락';
    const { flow, options, volumeContext } = marketData;
    const inferred = inferActionFromSignals(quote, marketData);

    const expectations = [];
    if (ctx.directNewsCount > 0) {
        expectations.push(`${sectorLabel} 관련 이슈가 ${direction} 재료로 작용`);
    } else if (ctx.indexTrend !== 'neutral') {
        expectations.push(`시장 지수 ${ctx.indexTrend === 'up' ? '강세' : '약세'} 반영`);
    } else {
        expectations.push(`${sectorLabel} 업종 내러티브·수급 반영`);
    }

    if (volumeContext.signal === 'high') {
        expectations.push(quote.isUp ? '수급 유입 기대' : '차익·리스크오프 기대');
    }

    let risk = '단기 변동성·뉴스 추가 확인 필요';
    if (options.signal === 'overheated' || options.signal === 'caution') {
        risk = '변동성·과열 구간 — 급등락 주의';
    } else if (flow.signal === 'weak') {
        risk = '외국인·기관 매도 압력 지속 가능';
    }

    const headline =
        ctx.directNewsCount > 0
            ? `${sectorLabel} 이슈와 ${flow.summary}가 ${direction}을 이끈 것으로 보임`
            : `뉴스는 제한적이나 ${flow.summary}가 ${direction} 방향성 형성`;

    return {
        headline: headline.slice(0, 60),
        marketExpectation: expectations.slice(0, 2),
        flowSignal: flow.signal,
        optionSignal: options.signal,
        action: inferred.action,
        confidence: inferred.confidence,
        risk: risk.slice(0, 80),
    };
}

function normalizeAnalysis(raw, quote, ctx, marketData) {
    const fallback = () => buildFallbackAnalysis(quote, ctx, marketData);

    if (!raw?.headline) return fallback();

    const action = VALID_ACTIONS.includes(raw.action) ? raw.action : fallback().action;
    const flowSignal = VALID_FLOW.includes(raw.flowSignal)
        ? raw.flowSignal
        : marketData.flow.signal;
    const optionSignal = VALID_OPTION.includes(raw.optionSignal)
        ? raw.optionSignal
        : marketData.options.signal;
    const confidence = Math.max(0, Math.min(100, Number(raw.confidence) || fallback().confidence));

    const expectations = (Array.isArray(raw.marketExpectation) ? raw.marketExpectation : [])
        .map((s) => String(s).trim())
        .filter(Boolean)
        .slice(0, 2);

    return {
        headline: String(raw.headline).slice(0, 60),
        marketExpectation: expectations.length ? expectations : fallback().marketExpectation,
        flowSignal,
        optionSignal,
        action,
        confidence,
        risk: String(raw.risk || fallback().risk).slice(0, 80),
    };
}

function buildFlowBlock(marketData) {
    const { flow, flowRaw } = marketData;
    if (!flowRaw) {
        return [flow.summary, '(미국주 — 외국인·기관 일별 수급 미제공, 거래량·뉴스로 추정)'].join('\n');
    }

    const { today, sum5 } = flowRaw;
    return [
        `오늘 — 외국인 ${today.foreign >= 0 ? '순매수' : '순매도'}, 기관 ${today.institution >= 0 ? '순매수' : '순매도'}, 개인 ${today.retail >= 0 ? '순매수' : '순매도'}`,
        `${sum5.foreign + sum5.institution >= 0 ? '5일 누적 외국인·기관 순매수' : '5일 누적 외국인·기관 순매도'}`,
        `종합: ${flow.summary}`,
    ].join('\n');
}

function buildOptionsBlock(marketData) {
    const { options, tech } = marketData;
    const lines = [options.summary, options.note];

    if (tech) {
        if (tech.ivRankProxy != null) lines.push(`HV 백분위(IV Rank 대체): ${tech.ivRankProxy.toFixed(0)}%`);
        if (tech.rsi != null) lines.push(`RSI: ${tech.rsi.toFixed(1)}`);
        if (tech.ret5d != null) lines.push(`5일 수익률: ${tech.ret5d.toFixed(1)}%`);
    }

    return lines.join('\n');
}

async function analyzeWhy(item) {
    const quote = await getWhyQuote(item);
    if (!quote) {
        throw new Error('시세를 불러오지 못했습니다.');
    }

    const windowHours = getNewsWindowHours(item);
    const stockSectors = detectStockSectors(item);
    const primarySector = stockSectors.find((s) => s !== 'general') || 'general';

    const [{ all: cachedNews }, indexRows, calendarLines, peerLines, marketData] = await Promise.all([
        fetchNewsExtended(windowHours),
        collectIndexContext(item),
        collectCalendarContext(),
        collectPeerContext(item),
        fetchWhyMarketData(item, quote),
    ]);

    const newsItems = await collectStockNews(item, cachedNews, windowHours);
    const sectorNews = collectSectorNews(stockSectors, cachedNews);
    const { volumeContext } = marketData;
    const indexLines = indexRows.map((i) => `${i.label}: ${i.data.price} (${i.data.change})`);
    const idxTrend = indexTrend(indexRows);

    const ctx = {
        windowHours,
        directNewsCount: newsItems.length,
        sectorNews,
        primarySector,
        indexTrend: idxTrend,
        volumeContext,
        peerLines,
    };

    const newsBlock = newsItems.length
        ? newsItems.map((n, i) => `${i + 1}. ${n.summary || n.title}`).join('\n')
        : '(종목 직접 뉴스 없음)';

    const sectorBlock = sectorNews.length
        ? sectorNews.map((n, i) => `${i + 1}. ${n.summary || n.title}`).join('\n')
        : '(섹터 뉴스 없음)';

    const userPrompt = [
        `종목: ${quote.name} (${item.kind === 'us' ? item.ticker : item.code})`,
        `시장: ${quote.market}`,
        `뉴스 조회: 최근 ${windowHours}시간`,
        '',
        '[시세]',
        `현재가 ${quote.price}, 등락 ${quote.change} (${quote.changePct})`,
        volumeContext.line,
        volumeContext.description || '',
        '',
        '[수급]',
        buildFlowBlock(marketData),
        '',
        '[변동성·옵션 대체]',
        buildOptionsBlock(marketData),
        '',
        '[시장 지수]',
        indexLines.length ? indexLines.join('\n') : '(없음)',
        `지수 흐름: ${idxTrend === 'up' ? '상승' : idxTrend === 'down' ? '하락' : '보합'}`,
        '',
        '[섹터]',
        SECTOR_LABEL[primarySector] || primarySector,
        sectorBlock,
        '',
        '[동종업계]',
        peerLines.length ? peerLines.join('\n') : '(없음)',
        '',
        '[경제 일정]',
        calendarLines.length ? calendarLines.join('\n') : '(없음)',
        '',
        '[종목 뉴스]',
        newsBlock,
        '',
        '7단계 내부 분석 후 JSON만 출력하세요. headline·risk는 숫자 나열 없이 짧게.',
    ].join('\n');

    let analysis;
    try {
        const raw = await callLLM(SYSTEM_PROMPT, userPrompt);
        analysis = normalizeAnalysis(extractJson(raw), quote, ctx, marketData);
    } catch (e) {
        console.error('[왜] LLM 분석 실패:', e.message);
        analysis = buildFallbackAnalysis(quote, ctx, marketData);
    }

    return {
        item,
        quote,
        analysis,
        windowHours,
        marketData,
    };
}

module.exports = { analyzeWhy, getNewsWindowHours };
