const { resolveWatchlistStock } = require('../service/watchlistResolver');
const { getWatchlistQuote } = require('../service/watchlistQuote');
const { getQuote } = require('../service/stockSearch');
const { addToWatchlist, removeFromWatchlist, getUserWatchlist } = require('../service/watchlistStore');
const { generateDailyPoints } = require('../service/watchlistPoint');
const { fetchNews } = require('../utils/fetchNews');
const { generateInvestmentBriefing } = require('../service/briefingGenerator');
const { fetchCalendarEvents } = require('../utils/fetchCalendar');
const { analyzeWhy } = require('../service/whyAnalyzer');
const { generateDevIssueDigest } = require('../service/devIssueDelivery');

const STOCK_TOOL_DEFINITIONS = [
    {
        name: 'get_stock_quote',
        description: '(주식봇) 국내·해외 주식의 현재가/등락을 조회합니다. 종목명, 6자리 종목코드, 또는 해외 티커로 조회할 수 있습니다.',
        input_schema: {
            type: 'object',
            properties: { query: { type: 'string', description: '종목명·종목코드·티커, 예: 삼성전자, 005930, NVDA' } },
            required: ['query'],
        },
    },
    {
        name: 'get_news',
        description: '(주식봇) 최신 주식/경제 뉴스를 가져옵니다 (최근 24시간, RSS 기반).',
        input_schema: {
            type: 'object',
            properties: {
                region: { type: 'string', enum: ['all', 'kr', 'us'], description: '지역 필터 (기본 all)' },
                limit: { type: 'number', description: '가져올 개수 (기본 10)' },
            },
        },
    },
    {
        name: 'get_briefing',
        description: '(주식봇) 지수 스냅샷 + 국내/해외 뉴스를 종합한 AI 투자 브리핑을 생성합니다. 다소 시간이 걸릴 수 있습니다.',
        input_schema: { type: 'object', properties: {} },
    },
    {
        name: 'get_calendar',
        description: '(주식봇) 향후 7일간의 주요 경제 지표·실적 발표 일정을 가져옵니다.',
        input_schema: { type: 'object', properties: {} },
    },
    {
        name: 'get_watchlist',
        description: '(주식봇) 이 사용자가 등록한 관심종목 목록과 현재 시세를 봅니다.',
        input_schema: { type: 'object', properties: {} },
    },
    {
        name: 'add_watchlist',
        description: '(주식봇) 이 사용자의 관심종목에 종목을 추가합니다 (최대 20개).',
        input_schema: {
            type: 'object',
            properties: { query: { type: 'string', description: '종목명·종목코드·티커' } },
            required: ['query'],
        },
    },
    {
        name: 'remove_watchlist',
        description: '(주식봇) 이 사용자의 관심종목에서 종목을 제거합니다.',
        input_schema: {
            type: 'object',
            properties: { query: { type: 'string', description: '종목명·종목코드·티커' } },
            required: ['query'],
        },
    },
    {
        name: 'analyze_why',
        description: '(주식봇) 특정 종목의 등락 원인을 퀀트 관점(수급·변동성·뉴스)에서 분석하고 매수/관망/매도 액션을 제시합니다.',
        input_schema: {
            type: 'object',
            properties: { query: { type: 'string', description: '분석할 종목명·종목코드·티커' } },
            required: ['query'],
        },
    },
    {
        name: 'get_dev_issues',
        description: '(주식봇) 개발/AI/금융/부동산/정치/해외이슈 카테고리별 최신 화제 다이제스트를 가져옵니다 (Hacker News + 뉴스 RSS 기반, 한국어 번역·요약).',
        input_schema: { type: 'object', properties: {} },
    },
];

function formatAmbiguous(input, resolved) {
    const list = resolved.stocks.map((s) => `${s.name} (${s.code}, ${s.market})`).join(', ');
    return `"${input}"과 일치하는 종목이 여러 개예요: ${list}. 더 정확한 이름이나 종목코드로 다시 말씀해주세요.`;
}

async function resolveOrExplain(query) {
    const resolved = await resolveWatchlistStock(query);
    if (resolved.reason === 'ambiguous') return { text: formatAmbiguous(query, resolved) };
    if (!resolved.ok) return { text: `"${query}" 종목을 찾을 수 없습니다. 종목명·종목코드·티커로 다시 시도해주세요.` };
    return { item: resolved.item };
}

function watchlistLabel(item) {
    return item.kind === 'kr' ? `${item.name} (${item.code})` : `${item.name} (${item.ticker})`;
}

// context.onView가 있으면(자비스) 카드 화면을 그릴 원본 데이터를 같이 넘긴다. 없으면(기존 비서) 텍스트만 돌려준다.
function emitView(context, type, data) {
    if (typeof context?.onView === 'function') context.onView(type, data);
}

async function executeStockTool(name, input, context) {
    switch (name) {
        case 'get_stock_quote': {
            const { item, text } = await resolveOrExplain(input.query);
            if (text) return text;
            // 국내 종목은 카드에 쓸 전일 종가·거래량까지 있는 원본 시세를 쓴다 (이름·가격·등락 값은 같다).
            const quote = item.kind === 'kr'
                ? await getQuote({ code: item.code, name: item.name, suffix: item.suffix, market: item.market }, { withVolume: true })
                : await getWatchlistQuote(item);
            if (!quote) return `${watchlistLabel(item)} 시세를 불러오지 못했습니다.`;
            emitView(context, 'quote', { item, quote });
            return `${quote.name}: ${quote.price} ${quote.change} (${quote.changePct})`;
        }

        case 'get_news': {
            const news = await fetchNews({ limit: input.limit || 10, region: input.region || 'all' });
            if (!news.length) return '가져올 뉴스가 없습니다.';
            emitView(context, 'news', { news, region: input.region || 'all' });
            return news.map((n, i) => `${i + 1}. [${n.source}] ${n.title} — ${n.timeAgo || n.pubDate || ''}`).join('\n');
        }

        case 'get_briefing': {
            const briefing = await generateInvestmentBriefing('assistant');
            emitView(context, 'briefing', briefing);
            if (typeof context?.onView !== 'function') return briefing.markdown;
            return `${briefing.markdown}\n\n※ 이 브리핑은 답변 아래 카드 한 장으로 그대로 표시됩니다. 결론·지수·이슈·일정을 답변에 되풀이하지 말고, 꼭 필요한 말만 한 문장으로 답하세요.`;
        }

        case 'get_calendar': {
            const events = await fetchCalendarEvents();
            if (!events.length) return '향후 7일간 예정된 주요 일정이 없습니다.';
            emitView(context, 'calendar', { events });
            return events
                .slice(0, 20)
                .map((e) => `${e.dateLabel} ${e.timeKst} ${e.stars} ${e.title}`)
                .join('\n');
        }

        case 'get_watchlist': {
            const list = getUserWatchlist(context.userId);
            if (!list.length) return '등록된 관심종목이 없습니다.';
            const [quotes, points] = await Promise.all([
                Promise.all(list.map((item) => getWatchlistQuote(item))),
                generateDailyPoints(list),
            ]);
            emitView(context, 'watchlist', {
                totalCount: list.length,
                rows: list.map((item, i) => {
                    const quote = quotes[i];
                    if (!quote) return { name: item.name, error: '시세를 불러오지 못했습니다.' };
                    return {
                        name: quote.name || item.name,
                        price: quote.price,
                        change: quote.change,
                        changePct: quote.changePct,
                        isUp: quote.isUp,
                        point: points[item.name] || points[quote.name] || '특이 이슈 없음',
                    };
                }),
            });
            return list
                .map((item, i) => {
                    const quote = quotes[i];
                    if (!quote) return `${watchlistLabel(item)}: 시세 조회 실패`;
                    const point = points[item.name] || points[quote.name] || '특이 이슈 없음';
                    return `${quote.name}: ${quote.price} ${quote.change} (${quote.changePct}) — ${point}`;
                })
                .join('\n');
        }

        case 'add_watchlist': {
            const { item, text } = await resolveOrExplain(input.query);
            if (text) return text;
            const result = addToWatchlist(context.userId, item);
            if (result.reason === 'duplicate') return `${watchlistLabel(result.item)}은(는) 이미 관심종목에 등록되어 있습니다.`;
            if (result.reason === 'limit') return '관심종목은 최대 20개까지 등록할 수 있습니다.';
            return `${watchlistLabel(result.item)}을(를) 관심종목에 등록했습니다 (${result.count}개 등록됨).`;
        }

        case 'remove_watchlist': {
            const { item, text } = await resolveOrExplain(input.query);
            if (text) return text;
            const result = removeFromWatchlist(context.userId, item);
            if (!result.ok) return `${watchlistLabel(item)}은(는) 관심목록에 없습니다.`;
            return `${watchlistLabel(item)}을(를) 관심목록에서 삭제했습니다 (${result.count}개 남음).`;
        }

        case 'analyze_why': {
            const { item, text } = await resolveOrExplain(input.query);
            if (text) return text;
            const { quote, analysis } = await analyzeWhy(item);
            emitView(context, 'why', { quote, analysis });
            return [
                `${quote.name} ${quote.price} ${quote.change} (${quote.changePct})`,
                `헤드라인: ${analysis.headline}`,
                `시장 기대: ${(analysis.marketExpectation || []).join(', ')}`,
                `자금 흐름: ${analysis.flowSignal}`,
                `변동성/옵션 신호: ${analysis.optionSignal}`,
                `액션: ${analysis.action} (신뢰도 ${analysis.confidence}/100)`,
                `리스크: ${analysis.risk}`,
            ].join('\n');
        }

        case 'get_dev_issues': {
            const issues = await generateDevIssueDigest();
            if (!issues.length) return '가져올 이슈가 없습니다.';
            emitView(context, 'devIssues', { issues, updatedAt: Date.now() });
            const byCategory = new Map();
            for (const issue of issues) {
                const list = byCategory.get(issue.category) || [];
                list.push(issue);
                byCategory.set(issue.category, list);
            }
            const lines = [];
            for (const [category, items] of byCategory) {
                lines.push(`[${category}]`);
                lines.push(...items.map((it) => `- ${it.titleKo || it.title} (${it.source})`));
            }
            return lines.join('\n');
        }

        default:
            return `알 수 없는 도구: ${name}`;
    }
}

const STOCK_TOOL_NAMES = new Set(STOCK_TOOL_DEFINITIONS.map((t) => t.name));

module.exports = { STOCK_TOOL_DEFINITIONS, STOCK_TOOL_NAMES, executeStockTool };
