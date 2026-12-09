const axios = require('axios');
const cheerio = require('cheerio');
const fs = require('fs');
const path = require('path');

const CACHE_FILE = path.join(__dirname, '../data/krxStocks.json');
const KIND_URL = 'http://kind.krx.co.kr/corpgeneral/corpList.do?method=download&searchType=13';
const NAVER_STOCK_API = 'https://m.stock.naver.com/api/stock';
let stockCache = [];

function marketFromKind(value) {
    if (value.includes('코스닥')) return { market: 'KOSDAQ', suffix: '.KQ' };
    return { market: 'KOSPI', suffix: '.KS' };
}

// KIND 증권시장 상장법인 목록 (로그인 불필요)
async function fetchFromKIND() {
    const res = await axios.get(KIND_URL, {
        responseType: 'arraybuffer',
        timeout: 30000,
        headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)' },
    });

    const html = new TextDecoder('euc-kr').decode(res.data);
    const $ = cheerio.load(html);

    const stocks = [];
    $('table tr').each((_, tr) => {
        const cols = $(tr)
            .find('td')
            .map((__, td) => $(td).text().trim())
            .get();

        const name = cols[0];
        const code = cols[2];
        if (!name || !/^\d{6}$/.test(code)) return;

        const { market, suffix } = marketFromKind(cols[1] || '');
        stocks.push({ name, code, market, suffix });
    });

    return stocks;
}

async function updateStockCache() {
    console.log('📥 KRX 종목 리스트 업데이트 중... (KIND)');

    try {
        const stocks = await fetchFromKIND();
        if (stocks.length === 0) throw new Error('종목 데이터가 비어 있습니다');

        const dir = path.dirname(CACHE_FILE);
        if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });

        fs.writeFileSync(
            CACHE_FILE,
            JSON.stringify({ updated: new Date().toISOString(), stocks }, null, 2)
        );

        stockCache = stocks;
        console.log(`✅ 종목 캐시 업데이트 완료: ${stocks.length}개`);
    } catch (e) {
        console.error('❌ 종목 캐시 업데이트 실패:', e.message);
        if (stockCache.length > 0) {
            console.log(`⚠️ 기존 메모리 캐시 ${stockCache.length}개 유지`);
        }
    }
}

async function loadCache() {
    try {
        if (fs.existsSync(CACHE_FILE)) {
            const data = JSON.parse(fs.readFileSync(CACHE_FILE, 'utf-8'));
            const hoursDiff = (Date.now() - new Date(data.updated)) / 3600000;

            if (hoursDiff < 24 && data.stocks?.length > 0) {
                stockCache = data.stocks;
                console.log(`✅ 종목 캐시 로드: ${stockCache.length}개`);
                return;
            }
        }
    } catch (e) {
        console.error('캐시 파일 로드 실패:', e.message);
    }

    await updateStockCache();

    if (stockCache.length === 0) {
        console.warn('⚠️ 종목 캐시가 비어 있습니다. /주가 검색이 동작하지 않을 수 있습니다.');
    }
}

// 선택 메뉴는 최대 25개까지 넣을 수 있다.
const SEARCH_RESULT_LIMIT = 10;
const NAME_ALIASES = { KT: '케이티' };

function searchStock(query) {
    const q = query.trim();

    if (stockCache.length === 0) {
        return { type: 'none' };
    }

    if (/^\d{6}$/.test(q)) {
        const found = stockCache.find((s) => s.code === q);
        return found ? { type: 'exact', stock: found } : { type: 'none' };
    }

    // 영문 이름 종목(NAVER, LG 등)은 대소문자 상관없이 찾는다. KT처럼 거래소 이름이 한글인 종목은 별칭으로 바꾼다.
    const upper = (NAME_ALIASES[q.toUpperCase()] || q).toUpperCase();
    const exact = stockCache.filter((s) => s.name.toUpperCase() === upper);
    if (exact.length === 1) return { type: 'exact', stock: exact[0], byName: true };
    if (exact.length > 1) return { type: 'multiple', stocks: exact.slice(0, SEARCH_RESULT_LIMIT) };

    const partial = stockCache.filter((s) => s.name.toUpperCase().includes(upper));
    if (partial.length === 0) return { type: 'none' };
    if (partial.length === 1) return { type: 'exact', stock: partial[0] };
    // 캐시 순서대로 자르면 원하는 종목이 빠질 수 있어서, 검색어로 시작하는 짧은 이름부터 보여 준다.
    partial.sort((a, b) => {
        const aStarts = a.name.toUpperCase().startsWith(upper) ? 0 : 1;
        const bStarts = b.name.toUpperCase().startsWith(upper) ? 0 : 1;
        return aStarts - bStarts || a.name.length - b.name.length;
    });
    return { type: 'multiple', stocks: partial.slice(0, SEARCH_RESULT_LIMIT) };
}

function parsePrice(value) {
    return Number(String(value).replace(/,/g, '')) || 0;
}

// 거래량은 basic API에 없어서 integration API에서 읽는다 (/주가 카드에서만 쓰므로 요청할 때만 부른다).
async function fetchVolume(code) {
    try {
        const res = await axios.get(`${NAVER_STOCK_API}/${code}/integration`, {
            headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)' },
            timeout: 10000,
        });
        const info = (res.data?.totalInfos || []).find((x) => x.code === 'accumulatedTradingVolume');
        return info?.value ? `${info.value}주` : '-';
    } catch (e) {
        console.error(`네이버 거래량 조회 실패 [${code}]:`, e.message);
        return '-';
    }
}

async function getQuote(stock, { withVolume = false } = {}) {
    try {
        const [res, volume] = await Promise.all([
            axios.get(`${NAVER_STOCK_API}/${stock.code}/basic`, {
                headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)' },
                timeout: 10000,
            }),
            withVolume ? fetchVolume(stock.code) : '-',
        ]);

        const d = res.data;
        if (!d?.closePrice) return null;

        const price = parsePrice(d.closePrice);
        const change = parsePrice(d.compareToPreviousClosePrice);
        const changePct = parseFloat(d.fluctuationsRatio) || 0;
        const isUp = d.compareToPreviousPrice?.name === 'RISING' || d.compareToPreviousPrice?.name === 'UPPER_LIMIT';
        const isFlat = d.compareToPreviousPrice?.name === 'EVEN' || change === 0;
        const signedChange = isUp ? Math.abs(change) : -Math.abs(change);
        const prevClose = price - signedChange;

        return {
            name: d.stockName || stock.name,
            ticker: `${stock.code}${stock.suffix}`,
            market: d.stockExchangeName || stock.market,
            price: price.toLocaleString('ko-KR') + '원',
            change: (isFlat ? '- ' : isUp ? '▲ ' : '▼ ') + Math.abs(change).toLocaleString('ko-KR') + '원',
            changePct: (changePct >= 0 ? '+' : '') + changePct.toFixed(2) + '%',
            prevClose: prevClose.toLocaleString('ko-KR') + '원',
            volume,
            isUp,
            isFlat,
        };
    } catch (e) {
        console.error(`네이버 시세 조회 실패 [${stock.code}]:`, e.message);
        return null;
    }
}

module.exports = { loadCache, updateStockCache, searchStock, getQuote };
