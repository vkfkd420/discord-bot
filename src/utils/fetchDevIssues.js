const axios = require('axios');
const RSSParser = require('rss-parser');
const parser = new RSSParser({ timeout: 5000 });

const HN_SEARCH_API = 'https://hn.algolia.com/api/v1/search';
const HN_WINDOW_DAYS = 5;

const CATEGORIES = {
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
            'https://techcrunch.com/category/artificial-intelligence/feed/',
            'https://blog.google/technology/ai/rss/',
        ],
    },
    finance: {
        label: '💹 금융',
        hnKeywords: ['fintech', 'trading'],
        rssFeeds: ['https://techcrunch.com/category/fintech/feed/', 'https://www.yna.co.kr/rss/economy.xml'],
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
            'techcrunch.com': 'TechCrunch',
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

async function fetchHnByKeyword(keyword, category, limit = 8) {
    try {
        const since = Math.floor(Date.now() / 1000) - HN_WINDOW_DAYS * 24 * 60 * 60;
        const res = await axios.get(HN_SEARCH_API, {
            timeout: 8000,
            params: {
                query: keyword,
                tags: 'story',
                numericFilters: `created_at_i>${since}`,
                hitsPerPage: limit,
            },
        });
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
        console.error(`Hacker News 검색 실패 (${keyword}):`, e.message);
        return [];
    }
}

const MIN_HN_POINTS = 50;

async function fetchCategoryHn(category, def, perCategory) {
    const results = await Promise.all(def.hnKeywords.map((kw) => fetchHnByKeyword(kw, category)));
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

async function fetchRssFeed(url, category, perFeed = 4) {
    try {
        const feed = await parser.parseURL(url);
        return feed.items
            .filter((item) => !isNoise(item.title || ''))
            .slice(0, perFeed)
            .map((item) => ({
                title: item.title || '제목 없음',
                link: item.link || '',
                summary: (item.contentSnippet || item.content || '').slice(0, 400),
                source: extractSource(item.link || url),
                category,
                type: 'rss',
                points: null,
                comments: null,
                pubDateRaw: item.pubDate,
                timeAgo: timeAgo(item.pubDate),
            }));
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

async function fetchDevIssues({ force = false, perCategory = 3 } = {}) {
    if (!force && issueCache && Date.now() - issueCacheAt < CACHE_TTL_MS) {
        return issueCache;
    }

    const byCategory = {};
    for (const [category, def] of Object.entries(CATEGORIES)) {
        const [hn, rss] = await Promise.all([
            fetchCategoryHn(category, def, perCategory),
            fetchCategoryRss(category, def, perCategory),
        ]);
        // HN items are already filtered to only the more notable ones (see MIN_HN_POINTS),
        // so they take priority; RSS fills any remaining slots up to perCategory total.
        byCategory[category] = { label: def.label, items: [...hn, ...rss].slice(0, perCategory) };
    }

    const all = Object.values(byCategory).flatMap((c) => c.items);

    issueCache = { byCategory, all };
    issueCacheAt = Date.now();

    return issueCache;
}

module.exports = { fetchDevIssues, CATEGORIES };
