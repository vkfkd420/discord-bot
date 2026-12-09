const { fetchNewsByRegion } = require('../utils/fetchNews');
const { fetchIndices: fetchMarketIndices } = require('../utils/fetchIndices');
const { SYSTEM_PROMPT, RETRY_PROMPT, briefingSession, buildUserPrompt } = require('./briefingPrompt');
const { buildBriefingText } = require('./briefingFormat');
const { callLLM } = require('./llmClient');
const { fetchCalendarEvents } = require('../utils/fetchCalendar');
const { getAllWatchlistItems } = require('./watchlistStore');
const { getWatchlistQuote } = require('./watchlistQuote');

// 브리핑 카드의 지수 줄 (row: kr·us·etc 한 줄씩, short: 카드에 쓰는 짧은 이름, unit: 값 앞뒤 단위)
const INDICES = [
    { label: '코스피', ticker: '^KS11', row: 'kr' },
    { label: '코스닥', ticker: '^KQ11', row: 'kr' },
    { label: '달러/원', ticker: 'KRW=X', row: 'kr', short: '원/달러' },
    { label: 'S&P 500', ticker: '^GSPC', row: 'us', short: 'S&P' },
    { label: '나스닥', ticker: '^IXIC', row: 'us' },
    { label: 'VIX 공포지수', ticker: '^VIX', row: 'us', short: 'VIX' },
    { label: '미 10년물 금리(%)', ticker: '^TNX', row: 'etc', short: '美 10년물', unit: { suffix: '%' } },
    { label: 'WTI 유가($)', ticker: 'CL=F', row: 'etc', short: 'WTI', unit: { prefix: '$' } },
];

const CALENDAR_MAX_EVENTS = 6;
const WATCHLIST_NEWS_PER_ITEM = 2;

function kstDateKey(date) {
    return date.toLocaleDateString('sv-SE', { timeZone: 'Asia/Seoul' });
}

function kstHHMM(date) {
    return date.toLocaleTimeString('en-GB', { timeZone: 'Asia/Seoul', hour12: false }).slice(0, 5);
}

// 지금부터 다음 한국장 개장(내일 09:00 KST) 전까지의 경제 일정 (오늘 밤 미국장 일정 포함), 중요도 순.
// 이미 지난 오늘 일정은 뺀다. 불러오지 못하면 null → 프롬프트에 "데이터 없음"으로 알린다.
async function fetchBriefingCalendar() {
    try {
        const now = new Date();
        const todayKey = kstDateKey(now);
        const tomorrowKey = kstDateKey(new Date(now.getTime() + 24 * 60 * 60 * 1000));
        const nowHHMM = kstHHMM(now);
        const timeOf = (e) => (String(e.timeKst || '').match(/\d{2}:\d{2}/) || [null])[0];
        const events = await fetchCalendarEvents();
        return events
            .filter((e) => {
                const t = timeOf(e);
                if (e.dateKey === todayKey) return !t || t >= nowHHMM;
                if (e.dateKey === tomorrowKey) return !!t && t < '09:00';
                return false;
            })
            .sort((a, b) => b.importance - a.importance)
            .slice(0, CALENDAR_MAX_EVENTS);
    } catch (err) {
        console.error('[브리핑] 경제 일정 조회 실패:', err.message);
        return null;
    }
}

function watchlistKeywords(item) {
    const keys = [item.name, item.name.replace(/\s+/g, '')];
    if (item.kind === 'us') keys.push(item.ticker);
    return keys.filter((k) => k && k.length >= 2).map((k) => k.toLowerCase());
}

// 관심종목별 현재가와, 이번에 수집한 뉴스 중 그 종목이 나온 기사 제목.
async function collectWatchlist(news) {
    const items = getAllWatchlistItems();
    return Promise.all(
        items.map(async (item) => {
            const quote = await getWatchlistQuote(item).catch(() => null);
            const keys = watchlistKeywords(item);
            const related = news
                .filter((n) => keys.some((k) => `${n.title} ${n.summary}`.toLowerCase().includes(k)))
                .slice(0, WATCHLIST_NEWS_PER_ITEM)
                .map((n) => n.title);
            return { name: item.name, quote, related };
        })
    );
}

// AI 응답에서 JSON을 꺼내 필요한 항목만 정리한다. 형식이 맞지 않으면 null.
function parseAnalysis(raw) {
    const match = String(raw || '').match(/\{[\s\S]*\}/);
    if (!match) return null;
    let data;
    try {
        data = JSON.parse(match[0]);
    } catch {
        return null;
    }
    const text = (v) => String(v ?? '').trim();
    const pickIssues = (list) =>
        (Array.isArray(list) ? list : [])
            .map((i) => ({ title: text(i?.title), line: text(i?.line) }))
            .filter((i) => i.title)
            .slice(0, 3);
    const issues = { kr: pickIssues(data.issues?.kr), us: pickIssues(data.issues?.us) };
    if (!text(data.headline) || issues.kr.length + issues.us.length === 0) return null;
    const watchlist = data.watchlist && typeof data.watchlist === 'object' ? data.watchlist : {};
    return { headline: text(data.headline), issues, watchlist, checkpoint: text(data.checkpoint) };
}

// AI 분석(JSON). 두 번 모두 실패하면 null → 지수·일정·관심종목만으로 브리핑을 보낸다.
async function generateAnalysis(userPrompt) {
    const first = parseAnalysis(await callLLM(SYSTEM_PROMPT, userPrompt));
    if (first) return first;
    console.log('[브리핑] AI 응답 형식 오류 → 다시 요청');
    const second = parseAnalysis(await callLLM(SYSTEM_PROMPT, `${userPrompt}\n\n${RETRY_PROMPT}`));
    if (!second) console.error('[브리핑] AI 분석 생성 실패 → 데이터만으로 전송');
    return second;
}

async function generateInvestmentBriefing(label = 'manual') {
    console.log(`[브리핑] 생성 시작 (${label})...`);

    const [indices, { kr, us }, calendar] = await Promise.all([
        fetchMarketIndices(INDICES),
        fetchNewsByRegion(),
        fetchBriefingCalendar(),
    ]);
    const watchlist = await collectWatchlist([...kr, ...us]);

    const now = new Date();
    const generatedAt = now.toLocaleString('ko-KR', { timeZone: 'Asia/Seoul' });
    const session = briefingSession(now);
    const userPrompt = buildUserPrompt({ indices, krNews: kr, usNews: us, generatedAt, session, calendar, watchlist });
    const analysis = await generateAnalysis(userPrompt);
    const text = buildBriefingText({ analysis, indices, calendar, watchlist, todayKey: kstDateKey(now) });

    console.log(`[브리핑] 생성 완료 (${label})`);

    // markdown: 자비스 도구 결과 등 글로 쓰는 곳용 (카드 본문과 같은 내용)
    return { text, markdown: `📋 AI 투자 브리핑 · ${session.label}\n\n${text}`, session, indices, label, generatedAt };
}
module.exports = { generateInvestmentBriefing, INDICES };
