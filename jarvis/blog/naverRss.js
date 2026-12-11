// 네이버 블로그 공개 RSS(rss.blog.naver.com/{ID}.xml)로 새로 올라온 글을 읽는다. 로그인 없이 읽기만 한다.
const axios = require('axios');

function tag(xml, name) {
    const m = xml.match(new RegExp(`<${name}>(?:<!\\[CDATA\\[)?([\\s\\S]*?)(?:\\]\\]>)?</${name}>`));
    return m ? m[1].trim() : '';
}

// 최근 글 목록: [{ title, link, at(ISO) }]
async function fetchBlogPosts(blogId) {
    const res = await axios.get(`https://rss.blog.naver.com/${encodeURIComponent(blogId)}.xml`, {
        timeout: 15000,
        headers: { 'User-Agent': 'Mozilla/5.0' },
        responseType: 'text',
    });
    return [...String(res.data).matchAll(/<item>([\s\S]*?)<\/item>/g)].map((m) => {
        const at = new Date(tag(m[1], 'pubDate'));
        return { title: tag(m[1], 'title'), link: tag(m[1], 'link').split('?')[0], at: isNaN(at) ? null : at.toISOString() };
    }).filter((p) => p.title && p.link && p.at);
}

// 제목 비슷한 정도 (글자 두 개씩 묶어 겹치는 비율, 0~1). 올릴 때 제목을 조금 고쳐도 알아보게 한다.
function similarity(a, b) {
    const grams = (s) => {
        const t = String(s).replace(/[^0-9A-Za-z가-힣%]/g, '');
        const set = new Set();
        for (let i = 0; i < t.length - 1; i++) set.add(t.slice(i, i + 2));
        return set;
    };
    const x = grams(a);
    const y = grams(b);
    if (!x.size || !y.size) return 0;
    let common = 0;
    for (const g of x) if (y.has(g)) common++;
    return (2 * common) / (x.size + y.size);
}

module.exports = { fetchBlogPosts, similarity };
