// 블로그 주제용 뉴스 보관함: 주식·경제 뉴스와 분야별(연예·스포츠 등) 뉴스를 1시간마다 모아
// 최근 7일치를 쌓아 둔다 (jarvis/data/blog-news.json, Git 제외).
const fs = require('fs');
const path = require('path');
const RSSParser = require('rss-parser');
const { fetchNewsByRegion } = require('../../stock-bot/src/utils/fetchNews');

const DATA_FILE = path.join(__dirname, '..', 'data', 'blog-news.json');
const KEEP_DAYS = 7;

function load() {
    try {
        const list = JSON.parse(fs.readFileSync(DATA_FILE, 'utf8'));
        return Array.isArray(list) ? list : [];
    } catch {
        return []; // 처음이거나 깨졌으면 새로 모은다 (뉴스는 다시 모을 수 있는 데이터)
    }
}

function save(list) {
    fs.mkdirSync(path.dirname(DATA_FILE), { recursive: true });
    const tmp = `${DATA_FILE}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(list));
    fs.renameSync(tmp, DATA_FILE);
}

function publishedAt(item) {
    const t = Date.parse(item.publishedAt || '');
    return Number.isNaN(t) ? 0 : t;
}

// 주제 후보용 분야별 피드 (구글 뉴스 한국판). 부동산은 분야 피드가 없어 검색 피드를 쓴다.
const GOOGLE_TOPIC = (t) => `https://news.google.com/rss/headlines/section/topic/${t}?hl=ko&gl=KR&ceid=KR:ko`;
const CATEGORY_FEEDS = {
    경제: GOOGLE_TOPIC('BUSINESS'),
    부동산: `https://news.google.com/rss/search?q=${encodeURIComponent('부동산 when:3d')}&hl=ko&gl=KR&ceid=KR:ko`,
    'IT·테크': GOOGLE_TOPIC('TECHNOLOGY'),
    연예: GOOGLE_TOPIC('ENTERTAINMENT'),
    스포츠: GOOGLE_TOPIC('SPORTS'),
    사회: GOOGLE_TOPIC('NATION'),
    '생활·건강': GOOGLE_TOPIC('HEALTH'),
};
const parser = new RSSParser({ timeout: 15000 });

// 분야별 피드 기사 ("제목 - 언론사" 형식이라 언론사를 떼어 낸다). 실패한 분야는 건너뛴다.
async function fetchCategoryNews() {
    const results = await Promise.all(Object.entries(CATEGORY_FEEDS).map(async ([category, url]) => {
        try {
            const feed = await parser.parseURL(url);
            return feed.items.slice(0, 40).map((it) => {
                const m = String(it.title || '').match(/^(.*) - ([^-]+)$/);
                return {
                    title: (m ? m[1] : it.title || '').trim(),
                    summary: '',
                    link: it.link || '',
                    source: m ? m[2].trim() : '',
                    region: 'kr',
                    category,
                    pubDateRaw: it.pubDate,
                };
            });
        } catch (err) {
            console.error(`[블로그 뉴스] ${category} 피드 실패:`, err.message);
            return [];
        }
    }));
    return results.flat();
}

// 사용자가 말한 분야·키워드로 최근 기사를 검색한다. 실패하면 빈 목록 (보관함 기사만으로 고른다).
async function searchNews(query) {
    try {
        const feed = await parser.parseURL(`https://news.google.com/rss/search?q=${encodeURIComponent(`${query} when:${KEEP_DAYS}d`)}&hl=ko&gl=KR&ceid=KR:ko`);
        return feed.items.slice(0, 100).map((it) => {
            const m = String(it.title || '').match(/^(.*) - ([^-]+)$/);
            const at = Date.parse(it.pubDate || '');
            return {
                title: (m ? m[1] : it.title || '').trim(),
                summary: '',
                link: it.link || '',
                source: m ? m[2].trim() : '',
                region: 'kr',
                category: query,
                publishedAt: new Date(Number.isNaN(at) ? Date.now() : at).toISOString(),
            };
        });
    } catch (err) {
        console.error(`[블로그 뉴스] "${query}" 검색 실패:`, err.message);
        return [];
    }
}

// 지금 피드를 받아 보관함에 더하고, 7일 지난 기사는 뺀다. 더한 건수를 돌려준다.
async function collectNews() {
    const [{ kr, us }, byCategory] = await Promise.all([
        fetchNewsByRegion({ force: true }),
        fetchCategoryNews(),
    ]);
    const list = load();
    const seen = new Set(list.map((n) => n.title));
    let added = 0;
    for (const n of [...kr, ...us, ...byCategory]) {
        if (!n.title || seen.has(n.title)) continue;
        seen.add(n.title);
        const at = Date.parse(n.pubDateRaw || '');
        list.push({
            title: n.title,
            summary: String(n.summary || '').slice(0, 300),
            link: n.link || '',
            source: n.source || '',
            region: n.region,
            category: n.category || '경제', // 주식 뉴스 피드는 경제
            publishedAt: new Date(Number.isNaN(at) ? Date.now() : at).toISOString(),
        });
        added++;
    }
    const cutoff = Date.now() - KEEP_DAYS * 24 * 60 * 60 * 1000;
    save(list.filter((n) => publishedAt(n) >= cutoff));
    return added;
}

// 최근 며칠치 기사 (최신순)
function recentNews(days = KEEP_DAYS) {
    const cutoff = Date.now() - days * 24 * 60 * 60 * 1000;
    return load()
        .filter((n) => publishedAt(n) >= cutoff)
        .sort((a, b) => publishedAt(b) - publishedAt(a));
}

module.exports = { collectNews, recentNews, searchNews };
