// 네이버 검색광고 키워드 도구로 최근 30일 검색량을 조회한다 (광고는 집행하지 않는다).
// .env의 NAVER_AD_API_KEY, NAVER_AD_SECRET_KEY, NAVER_AD_CUSTOMER_ID가 모두 있을 때만 쓴다.
const crypto = require('crypto');
const axios = require('axios');
const { similarity } = require('./naverRss');

const PATH = '/keywordstool';
const MAX_HINTS = 5; // 한 번에 물을 수 있는 단어 수

const enabled = () => Boolean(process.env.NAVER_AD_API_KEY && process.env.NAVER_AD_SECRET_KEY && process.env.NAVER_AD_CUSTOMER_ID);

// 키워드 도구는 띄어쓰기·기호 없는 대문자로 다룬다. "초3 성적 통지" → "초3성적통지"
const normalize = (keyword) => String(keyword || '').replace(/[^0-9A-Za-z가-힣]/g, '').toUpperCase();
const count = (value) => Number(String(value).replace(/,/g, '')) || 0; // "< 10"은 0으로 센다

async function request(hints) {
    const timestamp = String(Date.now());
    const signature = crypto.createHmac('sha256', process.env.NAVER_AD_SECRET_KEY.trim()).update(`${timestamp}.GET.${PATH}`).digest('base64');
    try {
        const res = await axios.get(`https://api.searchad.naver.com${PATH}`, {
            timeout: 15000,
            params: { hintKeywords: hints.join(','), showDetail: 1 },
            headers: {
                'X-Timestamp': timestamp,
                'X-API-KEY': process.env.NAVER_AD_API_KEY.trim(),
                'X-Customer': process.env.NAVER_AD_CUSTOMER_ID.trim(),
                'X-Signature': signature,
            },
        });
        return (res.data?.keywordList || []).map((k) => ({ keyword: k.relKeyword, monthly: count(k.monthlyPcQcCnt) + count(k.monthlyMobileQcCnt) }));
    } catch (err) {
        throw new Error(err.response ? `검색량 조회 거절 (${err.response.status} ${err.response.data?.title || err.response.data?.message || ''})`.trim() : `검색량 조회 실패: ${err.message}`);
    }
}

// 단어별 검색량과 비슷한 검색어. Map(정리한 단어 → { monthly, related: [{ keyword, monthly }] }). 못 찾은 단어는 빠진다.
async function searchVolumes(keywords) {
    const hints = [...new Set(keywords.map(normalize).filter((k) => k.length >= 2))];
    const result = new Map();
    let failed = null;
    for (let i = 0; i < hints.length; i += MAX_HINTS) {
        const group = hints.slice(i, i + MAX_HINTS);
        try {
            const list = await request(group);
            for (const hint of group) {
                const own = list.find((k) => normalize(k.keyword) === hint);
                const related = list
                    .filter((k) => !hints.includes(normalize(k.keyword)) && k.monthly >= 100 && similarity(k.keyword, hint) >= 0.4)
                    .sort((a, b) => b.monthly - a.monthly)
                    .slice(0, 3);
                if (own || related.length) result.set(hint, { monthly: own ? own.monthly : null, related });
            }
        } catch (err) {
            failed = err; // 한 묶음이 실패해도 나머지는 조회한다
        }
    }
    if (failed && !result.size) throw failed;
    return result;
}

const times = (n) => (n < 10 ? '20회 미만' : `${n.toLocaleString()}회`);

// "초3성적 월 1,200회 (비슷한 말: 성취평가제 5,400회)" 처럼 한 줄로. 조회된 게 없으면 빈 문자열.
function describe(keywords, volumes) {
    return [...new Set(keywords.map(normalize))].flatMap((k) => {
        const v = volumes.get(k);
        if (!v) return [];
        const near = v.related.map((r) => `${r.keyword} ${times(r.monthly)}`).join(', ');
        return [`${k} ${v.monthly === null ? '자료 없음' : `월 ${times(v.monthly)}`}${near ? ` (비슷한 말: ${near})` : ''}`];
    }).join(' / ');
}

module.exports = { enabled, searchVolumes, describe };
