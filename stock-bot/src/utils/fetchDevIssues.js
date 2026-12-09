const axios = require('axios');
const RSSParser = require('rss-parser');
const parser = new RSSParser({ timeout: 5000 });

const HN_SEARCH_API = 'https://hn.algolia.com/api/v1/search';
const HN_WINDOW_DAYS = 5;

const CATEGORIES = {
    hot: {
        label: '🔥 핫이슈',
        limit: 5,
        hnFrontPage: true,
        hnKeywords: [],
        rssFeeds: ['https://news.google.com/rss?hl=ko&gl=KR&ceid=KR:ko'],
    },
    dev: {
        label: '💻 개발',
        hnKeywords: ['programming', 'opensource', 'engineering', 'frontend'],
        rssFeeds: ['https://css-tricks.com/feed/', 'https://www.smashingmagazine.com/feed/', 'https://web.dev/feed.xml'],
    },
    ai: {
        label: '🤖 AI',
        hnKeywords: ['AI', 'LLM', 'GPT'],
        rssFeeds: [
            'https://huggingface.co/blog/feed.xml',
            'https://www.theverge.com/rss/ai-artificial-intelligence/index.xml',
            'https://blog.google/technology/ai/rss/',
        ],
    },
    finance: {
        label: '💹 금융',
        hnKeywords: ['fintech', 'trading'],
        rssFeeds: ['https://www.finextra.com/rss/headlines.aspx', 'https://www.yna.co.kr/rss/economy.xml'],
    },
    realestate: {
        label: '🏠 부동산',
        hnKeywords: [],
        rssFeeds: ['https://www.hankyung.com/feed/realestate', 'https://www.mk.co.kr/rss/50300009/'],
    },
    politics: {
        label: '🏛️ 정치',
        hnKeywords: [],
        rssFeeds: ['https://www.yna.co.kr/rss/politics.xml'],
    },
    international: {
        label: '🌍 해외이슈',
        hnKeywords: [],
        rssFeeds: ['https://www.yna.co.kr/rss/international.xml', 'http://feeds.bbci.co.uk/news/world/rss.xml'],
    },
};

const CACHE_TTL_MS = 15 * 60 * 1000;
let issueCache = null;
let issueCacheAt = 0;

function timeAgo(dateLike) {
    if (!dateLike) return '';
    const diff = Date.now() - new Date(dateLike).getTime();
    if (Number.isNaN(diff) || diff < 0) return '';
    const minutes = Math.floor(diff / 60000);
    if (minutes < 1) return '방금 전';
    if (minutes < 60) return `${minutes}분 전`;
    const hours = Math.floor(minutes / 60);
    if (hours < 24) return `${hours}시간 전`;
    return `${Math.floor(hours / 24)}일 전`;
}

function extractSource(link) {
    try {
        const host = new URL(link).hostname.replace(/^www\./, '');
        const map = {
            'huggingface.co': 'Hugging Face',
            'theverge.com': 'The Verge',
            'finextra.com': 'Finextra',
            'blog.google': 'Google AI Blog',
            'css-tricks.com': 'CSS-Tricks',
            'smashingmagazine.com': 'Smashing Magazine',
            'web.dev': 'web.dev',
            'yna.co.kr': '연합뉴스',
            'hankyung.com': '한국경제',
            'mk.co.kr': '매일경제',
            'bbc.co.uk': 'BBC',
            'bbc.com': 'BBC',
        };
        return map[host] || host;
    } catch {
        return 'RSS';
    }
}

async function fetchHnHits(params, category, label) {
    try {
        const res = await axios.get(HN_SEARCH_API, { timeout: 8000, params });
        const hits = res.data?.hits || [];
        return hits.map((hit) => ({
            title: hit.title || '제목 없음',
            link: hit.url || `https://news.ycombinator.com/item?id=${hit.objectID}`,
            summary: '',
            source: 'Hacker News',
            category,
            type: 'hn',
            points: hit.points ?? 0,
            comments: hit.num_comments ?? null,
            pubDateRaw: hit.created_at,
            timeAgo: timeAgo(hit.created_at),
        }));
    } catch (e) {
        console.error(`Hacker News 검색 실패 (${label}):`, e.message);
        return [];
    }
}

function fetchHnByKeyword(keyword, category, limit = 8) {
    const since = Math.floor(Date.now() / 1000) - HN_WINDOW_DAYS * 24 * 60 * 60;
    return fetchHnHits(
        { query: keyword, tags: 'story', numericFilters: `created_at_i>${since}`, hitsPerPage: limit },
        category,
        keyword
    );
}

function fetchHnFrontPage(category, limit = 15) {
    return fetchHnHits({ tags: 'front_page', hitsPerPage: limit }, category, 'front_page');
}

const MIN_HN_POINTS = 50;

async function fetchCategoryHn(category, def, perCategory) {
    const results = def.hnFrontPage
        ? [await fetchHnFrontPage(category)]
        : await Promise.all(def.hnKeywords.map((kw) => fetchHnByKeyword(kw, category)));
    const items = results.flat().filter((item) => item.points >= MIN_HN_POINTS);

    const seen = new Set();
    const deduped = items.filter((item) => {
        if (seen.has(item.link)) return false;
        seen.add(item.link);
        return true;
    });

    deduped.sort((a, b) => b.points - a.points);
    return deduped.slice(0, perCategory);
}

const NOISE_TITLE_PATTERNS = [/disrupt 20\d\d/i, /days left/i, /save \$?\d/i, /prices? go up/i, /ticket/i, /% off/i];

function isNoise(title) {
    return NOISE_TITLE_PATTERNS.some((p) => p.test(title));
}

// Google 뉴스 제목은 "기사 제목 - 매체명" 형태라 매체명을 출처로 분리한다.
function splitGoogleNewsTitle(title) {
    const idx = title.lastIndexOf(' - ');
    return idx > 0 ? { title: title.slice(0, idx), outlet: title.slice(idx + 3) } : { title, outlet: 'Google 뉴스' };
}

async function fetchRssFeed(url, category, perFeed = 4) {
    try {
        const feed = await parser.parseURL(url);
        return feed.items
            .filter((item) => !isNoise(item.title || ''))
            .slice(0, perFeed)
            .map((item) => {
                const google = (item.link || '').startsWith('https://news.google.com/')
                    ? splitGoogleNewsTitle(item.title || '')
                    : null;
                return {
                    title: google ? google.title : item.title || '제목 없음',
                    link: item.link || '',
                    summary: google ? '' : (item.contentSnippet || item.content || '').slice(0, 400),
                    source: google ? google.outlet : extractSource(item.link || url),
                    category,
                    type: 'rss',
                    points: null,
                    comments: null,
                    pubDateRaw: item.pubDate,
                    timeAgo: timeAgo(item.pubDate),
                };
            });
    } catch (e) {
        console.error(`RSS 파싱 실패: ${url}`, e.message);
        return [];
    }
}

async function fetchCategoryRss(category, def, perCategory) {
    const results = await Promise.all(def.rssFeeds.map((url) => fetchRssFeed(url, category)));
    const items = results.flat();

    const seen = new Set();
    const deduped = items.filter((item) => {
        const key = item.title.trim();
        if (!key || seen.has(key)) return false;
        seen.add(key);
        return true;
    });

    deduped.sort((a, b) => new Date(b.pubDateRaw || 0) - new Date(a.pubDateRaw || 0));
    return deduped.slice(0, perCategory);
}

function interleave(a, b) {
    const merged = [];
    for (let i = 0; i < Math.max(a.length, b.length); i++) {
        if (a[i]) merged.push(a[i]);
        if (b[i]) merged.push(b[i]);
    }
    return merged;
}

async function fetchDevIssues({ force = false, perCategory = 3 } = {}) {
    if (!force && issueCache && Date.now() - issueCacheAt < CACHE_TTL_MS) {
        return issueCache;
    }

    // 분야 7개를 하나씩 기다리면 느려서 한꺼번에 가져온다 (결과 순서는 CATEGORIES 순서 그대로).
    const entries = await Promise.all(
        Object.entries(CATEGORIES).map(async ([category, def]) => {
            const limit = def.limit ?? perCategory;
            const [hn, rss] = await Promise.all([
                fetchCategoryHn(category, def, limit),
                fetchCategoryRss(category, def, limit),
            ]);
            // HN items are already filtered to only the more notable ones (see MIN_HN_POINTS),
            // so they take priority; RSS fills any remaining slots up to the limit in total.
            // 핫이슈는 아래에서 다른 카테고리와 겹치는 글을 뺀 뒤 자르므로 후보를 다 남긴다.
            return [category, { label: def.label, items: def.hnFrontPage ? interleave(rss, hn) : [...hn, ...rss].slice(0, limit) }];
        })
    );
    const byCategory = Object.fromEntries(entries);

    const taken = new Set(
        Object.entries(byCategory)
            .filter(([category]) => category !== 'hot')
            .flatMap(([, { items }]) => items.map((item) => item.link))
    );
    byCategory.hot.items = byCategory.hot.items.filter((item) => !taken.has(item.link)).slice(0, CATEGORIES.hot.limit);

    const all = Object.values(byCategory).flatMap((c) => c.items);

    issueCache = { byCategory, all };
    issueCacheAt = Date.now();

    return issueCache;
}

module.exports = { fetchDevIssues, CATEGORIES };
