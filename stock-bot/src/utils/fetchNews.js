const RSSParser = require('rss-parser');
const parser = new RSSParser({ timeout: 5000 });

const RSS_FEEDS = {
    us: [
        'https://feeds.finance.yahoo.com/rss/2.0/headline?s=^GSPC&region=US&lang=en-US',
        'https://feeds.finance.yahoo.com/rss/2.0/headline?s=^IXIC&region=US&lang=en-US',
        'https://feeds.finance.yahoo.com/rss/2.0/headline?s=NVDA&region=US&lang=en-US',
        'https://www.cnbc.com/id/100003114/device/rss/rss.html', // CNBC 주요 뉴스
        'https://feeds.content.dowjones.io/public/rss/mw_topstories', // MarketWatch
    ],
    // 2026-12 점검: 한경 증권(404)·매경 50300041/50100041(봇 차단)·investing.com(2년째 갱신 없음)을 교체
    kr: [
        'https://www.hankyung.com/feed/economy',
        'https://www.hankyung.com/feed/finance',
        'https://news.einfomax.co.kr/rss/S1N2.xml', // 연합인포맥스 증권
        'https://www.mk.co.kr/rss/50200011/', // 매경 증권
        'https://www.yna.co.kr/rss/market.xml', // 연합뉴스 마켓
    ],
};

const SECTOR_MAP = {
    tech: ['nvidia', 'apple', 'microsoft', 'google', 'meta', 'amazon', 'ai', 'chip', 'semiconductor', '반도체', '기술', 'IT'],
    energy: ['oil', 'energy', 'opec', 'crude', '에너지', '유가', '원유', '전력'],
    finance: ['fed', 'interest rate', 'bank', 'treasury', '금리', '연준', '은행', '금융'],
    auto: ['tesla', 'ev', 'electric vehicle', '전기차', '자동차', '현대차'],
    pharma: ['fda', 'drug', 'pharma', 'biotech', '제약', '바이오'],
    defense: ['defense', '방산', 'military', 'weapons'],
    battery: ['battery', '2차전지', 'lithium', '리튬', '전기차'],
};

const KR_HINTS = ['한국', '코스피', '코스닥', '삼성', '하이닉스', '네이버', '카카오', '현대', 'LG', 'SK', '국내', '원/달러', '원화', '금감원', '한은', '기재부'];

const CACHE_TTL_MS = 5 * 60 * 1000;
const PER_FEED_ITEMS = 6;
let newsCache = null;
let newsCacheAt = 0;

// 영어 키워드는 단어 단위로만 찾는다 ('ai'가 said, 'ev'가 every, 'it'이 with에 걸리지 않게).
function keywordMatcher(keyword) {
    const k = keyword.toLowerCase();
    if (!/^[a-z0-9 ]+$/.test(k)) return (lower) => lower.includes(k);
    const re = new RegExp(`\\b${k}\\b`);
    return (lower) => re.test(lower);
}

const SECTOR_MATCHERS = Object.entries(SECTOR_MAP).map(([sector, keywords]) => [sector, keywords.map(keywordMatcher)]);

function detectSectors(text) {
    const lower = text.toLowerCase();
    const found = [];
    for (const [sector, matchers] of SECTOR_MATCHERS) {
        if (matchers.some((match) => match(lower))) found.push(sector);
    }
    return found.length > 0 ? found : ['general'];
}

function calcImpact(title) {
    const high = ['surge', 'crash', 'crisis', 'ban', 'emergency', 'record', '폭락', '급등', '위기', '제재', 'rate cut', 'rate hike'];
    const mid = ['rise', 'fall', 'drop', 'beat', 'miss', '상승', '하락', '예상', '발표'];
    const t = title.toLowerCase();
    if (high.some((w) => t.includes(w))) return '🔴 높음';
    if (mid.some((w) => t.includes(w))) return '🟡 중간';
    return '🟢 낮음';
}

function isWithinHours(pubDate, hours) {
    if (!pubDate) return true;
    const published = new Date(pubDate);
    if (Number.isNaN(published.getTime())) return true;
    return Date.now() - published.getTime() <= hours * 60 * 60 * 1000;
}

function isWithin24Hours(pubDate) {
    return isWithinHours(pubDate, 24);
}

function isKoreanNews(item) {
    const text = `${item.title || ''} ${item.contentSnippet || ''} ${item.link || ''}`;
    if (/[가-힣]/.test(text)) return true;
    return KR_HINTS.some((h) => text.includes(h));
}

function extractSource(link) {
    try {
        const host = new URL(link).hostname.replace(/^www\./, '');
        const map = {
            'finance.yahoo.com': 'Yahoo Finance',
            'hankyung.com': '한국경제',
            'mk.co.kr': '매일경제',
            'news.einfomax.co.kr': '연합인포맥스',
            'yna.co.kr': '연합뉴스',
            'cnbc.com': 'CNBC',
            'marketwatch.com': 'MarketWatch',
        };
        return map[host] || host;
    } catch {
        return 'RSS';
    }
}

function timeAgo(pubDate) {
    if (!pubDate) return '';
    const diff = Date.now() - new Date(pubDate).getTime();
    if (Number.isNaN(diff) || diff < 0) return '';
    const minutes = Math.floor(diff / 60000);
    if (minutes < 1) return '방금 전';
    if (minutes < 60) return `${minutes}분 전`;
    const hours = Math.floor(minutes / 60);
    if (hours < 24) return `${hours}시간 전`;
    return `${Math.floor(hours / 24)}일 전`;
}

// 일부 피드(연합인포맥스 등)는 제목에 &quot; 같은 HTML 엔티티가 그대로 남아 있다.
function decodeEntities(text) {
    return String(text)
        .replace(/&quot;/g, '"')
        .replace(/&#39;|&apos;/g, "'")
        .replace(/&lt;/g, '<')
        .replace(/&gt;/g, '>')
        .replace(/&amp;/g, '&');
}

function normalizeItem(item, region = 'us') {
    return {
        title: decodeEntities(item.title || '제목 없음'),
        summary: (item.contentSnippet || item.content || item.title || '').slice(0, 400),
        link: item.link || '',
        region,
        source: extractSource(item.link || ''),
        sectors: detectSectors((item.title || '') + ' ' + (item.contentSnippet || '')),
        impact: calcImpact(item.title || ''),
        pubDate: item.pubDate ? new Date(item.pubDate).toLocaleString('ko-KR') : '',
        pubDateRaw: item.pubDate,
        timeAgo: timeAgo(item.pubDate),
    };
}

async function fetchFeedItems(url, perFeed = 15) {
    try {
        const feed = await parser.parseURL(url);
        return feed.items.slice(0, perFeed);
    } catch (e) {
        console.error(`RSS 파싱 실패: ${url}`, e.message);
        return [];
    }
}

// /왜 분석이 부를 때마다 피드를 다시 받지 않게 기간별로 5분 동안 저장해 둔다.
const extendedCache = new Map();

async function fetchNewsExtended(maxAgeHours = 24) {
    const cached = extendedCache.get(maxAgeHours);
    if (cached && Date.now() - cached.at < CACHE_TTL_MS) return cached.result;
    const result = await fetchNewsExtendedFresh(maxAgeHours);
    extendedCache.set(maxAgeHours, { result, at: Date.now() });
    return result;
}

async function fetchNewsExtendedFresh(maxAgeHours) {
    const [usRaw, krRaw] = await Promise.all([
        Promise.all(RSS_FEEDS.us.map((url) => fetchFeedItems(url, 20))),
        Promise.all(RSS_FEEDS.kr.map((url) => fetchFeedItems(url, 20))),
    ]);

    const dedupeRaw = (items) => {
        const seen = new Set();
        return items.filter((item) => {
            const key = (item.title || '').trim();
            if (!key || seen.has(key)) return false;
            seen.add(key);
            return true;
        });
    };

    const within = (item) => isWithinHours(item.pubDate, maxAgeHours);

    const allUs = dedupeRaw(usRaw.flat().filter(within)).map((item) => normalizeItem(item, 'us'));
    const allKr = dedupeRaw(krRaw.flat().filter(within)).map((item) => normalizeItem(item, 'kr'));

    const krFromUs = allUs.filter(isKoreanNews);
    const seenKr = new Set();
    const kr = [...allKr, ...krFromUs].filter((n) => {
        if (seenKr.has(n.title)) return false;
        seenKr.add(n.title);
        return true;
    });

    const us = allUs.filter((n) => !isKoreanNews(n));
    return { kr, us, all: [...kr, ...us] };
}

function publishedAt(n) {
    const t = new Date(n.pubDateRaw).getTime();
    return Number.isNaN(t) ? 0 : t;
}

function byNewest(a, b) {
    return publishedAt(b) - publishedAt(a);
}

// 한국·미국을 번갈아 섞는다 ("전체" 탭이 한국 뉴스로만 채워지지 않게).
function interleave(a, b) {
    const out = [];
    for (let i = 0; i < Math.max(a.length, b.length); i++) {
        if (a[i]) out.push(a[i]);
        if (b[i]) out.push(b[i]);
    }
    return out;
}

async function fetchNewsByRegion({ force = false } = {}) {
    if (!force && newsCache && Date.now() - newsCacheAt < CACHE_TTL_MS) {
        return newsCache;
    }

    // 피드마다 최신 몇 건씩만 받는다. 전체를 최신순으로만 자르면 자주 올라오는 피드가 다 차지한다.
    const [usRaw, krRaw] = await Promise.all([
        Promise.all(RSS_FEEDS.us.map((url) => fetchFeedItems(url, PER_FEED_ITEMS))),
        Promise.all(RSS_FEEDS.kr.map((url) => fetchFeedItems(url, PER_FEED_ITEMS))),
    ]);

    const dedupeRaw = (items) => {
        const seen = new Set();
        return items.filter((item) => {
            const key = (item.title || '').trim();
            if (!key || seen.has(key)) return false;
            seen.add(key);
            return true;
        });
    };

    const allUs = dedupeRaw(usRaw.flat().filter(isWithin24Hours)).map((item) => normalizeItem(item, 'us'));
    const allKr = dedupeRaw(krRaw.flat().filter(isWithin24Hours)).map((item) => normalizeItem(item, 'kr'));

    const krFromUs = allUs.filter(isKoreanNews);
    const seenKr = new Set();
    // 피드 순서대로 자르면 첫 피드 기사만 남으므로, 최신순으로 정렬한 뒤 30건을 고른다.
    const kr = [...allKr, ...krFromUs]
        .filter((n) => {
            if (seenKr.has(n.title)) return false;
            seenKr.add(n.title);
            return true;
        })
        .sort(byNewest)
        .slice(0, 30);

    const us = allUs.filter((n) => !isKoreanNews(n)).sort(byNewest).slice(0, 30);

    newsCache = { kr, us, all: [...kr, ...us] };
    newsCacheAt = Date.now();

    return newsCache;
}

async function warmNewsCache() {
    try {
        await fetchNewsByRegion({ force: true });
        console.log('✅ 뉴스 RSS 캐시 워밍 완료');
    } catch (e) {
        console.error('뉴스 RSS 캐시 워밍 실패:', e.message);
    }
}

async function fetchNews({ limit = 10, region = 'all' } = {}) {
    const { kr, us } = await fetchNewsByRegion();
    if (region === 'kr') return kr.slice(0, limit);
    if (region === 'us') return us.slice(0, limit);
    return interleave(kr, us).slice(0, limit);
}

module.exports = {
    fetchNews,
    fetchNewsByRegion,
    fetchNewsExtended,
    warmNewsCache,
    detectSectors,
    SECTOR_MAP,
};
