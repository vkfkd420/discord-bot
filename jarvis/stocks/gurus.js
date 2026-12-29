// 유명 투자자가 미국 정부(SEC)에 분기마다 내는 보유 주식 공시(13F)를 읽는다.
// 공시는 분기가 끝나고 최대 45일 뒤에 나온다. 그래서 산 날이 아니라 공시가 나온 날부터 안 것으로 친다.
const fs = require('fs');
const path = require('path');
const cheerio = require('cheerio');
const { http } = require('./market');

const FILE = path.join(__dirname, '..', 'data', 'stock-filings.json'); // 읽은 공시 보관 (지워도 다시 받는다)
const GURUS = [
    { name: '워런 버핏', ids: [1067983] },
    { name: '빌 애크먼', ids: [1336528] },
    { name: '데이비드 테퍼', ids: [1656456, 1006438] },
    { name: '세스 클라먼', ids: [1061768] },
    { name: '스탠리 드러켄밀러', ids: [1536411] },
];
// 번호가 바뀌었거나 옮겨 적은 자료에 없는 회사. 지금도 같은 회사(또는 이어받은 회사)로 거래되는 것만 적는다
const RENUMBERED = {
    369604103: 'GE', '38259P508': 'GOOGL', '38259P706': 'GOOG', 741503403: 'BKNG', 881624209: 'TEVA', 913017109: 'RTX', '067901108': 'B',
    '013817101': 'HWM', '13645T100': 'CP', '22943F100': 'TCOM', '11271J107': 'BN', '44267D107': 'HHH', '91911K102': 'BHC', '72766Q105': 'ESI',
    '57060U100': 'GDX', '73935A104': 'QQQ',
};
const TOP = 5; // 투자자마다 가장 많이 든 종목 수
const STALE_DAYS = 135; // 이보다 오래된 공시뿐이면 그 투자자는 뺀다

const wait = (ms) => new Promise((r) => setTimeout(r, ms));

function load() {
    try {
        return JSON.parse(fs.readFileSync(FILE, 'utf8'));
    } catch {
        return { filings: {}, tickers: {} };
    }
}

function save(cache) {
    fs.mkdirSync(path.dirname(FILE), { recursive: true });
    fs.writeFileSync(`${FILE}.tmp`, JSON.stringify(cache));
    fs.renameSync(`${FILE}.tmp`, FILE);
}

// 한 투자자의 공시 목록 [{ id, no, filed, period }]
async function listFilings(id, since) {
    const { data } = await http.get(`https://data.sec.gov/submissions/CIK${String(id).padStart(10, '0')}.json`);
    const parts = [data.filings.recent];
    for (const f of data.filings.files) if (f.filingTo >= since) parts.push((await http.get(`https://data.sec.gov/submissions/${f.name}`)).data);
    return parts.flatMap((x) => x.form.map((form, i) => ({ form, id, no: x.accessionNumber[i], filed: x.filingDate[i], period: x.reportDate[i] })))
        .filter((x) => x.form === '13F-HR' && x.filed >= since);
}

// 공시 하나에서 많이 든 주식 (옵션·채권 제외) [{ cusip, issuer, value }]
async function readFiling({ id, no }) {
    const base = `https://www.sec.gov/Archives/edgar/data/${id}/${no.replace(/-/g, '')}`;
    const names = (await http.get(`${base}/index.json`)).data.directory.item.map((x) => x.name);
    const file = names.find((n) => /\.xml$/i.test(n) && n !== 'primary_doc.xml');
    if (!file) return [];
    const { data } = await http.get(`${base}/${file}`, { responseType: 'text' });
    const $ = cheerio.load(data, { xmlMode: true });
    const held = new Map();
    $('*').filter((_, e) => /(^|:)infoTable$/.test(e.name)).each((_, e) => {
        const get = (tag) => $(e).find('*').filter((__, x) => x.name.split(':').pop() === tag).first().text().trim();
        if (get('putCall') || get('sshPrnamtType') !== 'SH') return;
        const cusip = get('cusip').toUpperCase().padStart(9, '0');
        const old = held.get(cusip) || { cusip, issuer: get('nameOfIssuer'), value: 0 };
        old.value += Number(get('value').replace(/,/g, ''));
        held.set(cusip, old);
    });
    return [...held.values()].sort((a, b) => b.value - a.value).slice(0, 15);
}

// 종목 번호(CUSIP)를 종목 기호로 바꾼다. 못 찾으면 null
async function findTickers(cusips, known) {
    const need = [...new Set(cusips)].filter((c) => !(c in known) && !RENUMBERED[c]);
    for (let i = 0; i < need.length; i += 10) {
        if (i) await wait(2600); // 열쇠 없이 쓸 때 1분에 25번까지
        const part = need.slice(i, i + 10);
        const { data } = await http.post('https://api.openfigi.com/v3/mapping', part.map((idValue) => ({ idType: /^[A-Z]/.test(idValue) ? 'ID_CINS' : 'ID_CUSIP', idValue, exchCode: 'US' })));
        part.forEach((c, k) => { known[c] = data[k].data?.[0]?.ticker?.replace('/', '-') || null; });
    }
}

// since 뒤에 나온 공시 전부 [{ guru, filed, period, top: [{ symbol, issuer }] }]
async function filings(since) {
    const cache = load();
    const list = (await Promise.all(GURUS.map(async (g) => (await Promise.all(g.ids.map((id) => listFilings(id, since)))).flat().map((f) => ({ ...f, guru: g.name }))))).flat();
    const queue = list.filter((f) => !cache.filings[f.no]);
    try {
        for (const f of queue) {
            cache.filings[f.no] = await readFiling(f);
            await wait(600); // 빨리 받으면 SEC가 막는다(429). 하나씩 천천히
        }
        const heads = list.map((f) => cache.filings[f.no].slice(0, TOP));
        await findTickers(heads.flat().map((h) => h.cusip), cache.tickers);
    } finally {
        save(cache);
    }
    return list.map((f) => ({ guru: f.guru, filed: f.filed, period: f.period, top: cache.filings[f.no].slice(0, TOP).map((h) => ({ symbol: RENUMBERED[h.cusip] || cache.tickers[h.cusip], issuer: h.issuer })) }));
}

// date에 알 수 있던 공시로 정한 비중 { weights, who: [{ guru, filed, symbols }] }. 투자자마다 같은 돈, 종목마다 같은 돈
function pick(all, date) {
    const oldest = new Date(Date.parse(date) - STALE_DAYS * 864e5).toISOString().slice(0, 10);
    const who = GURUS.flatMap(({ name }) => {
        const f = all.filter((x) => x.guru === name && x.filed <= date && x.top.length).sort((a, b) => a.period.localeCompare(b.period) || a.filed.localeCompare(b.filed)).at(-1);
        const symbols = f && f.filed >= oldest ? f.top.map((t) => t.symbol).filter(Boolean) : [];
        return symbols.length ? [{ guru: name, filed: f.filed, symbols }] : [];
    });
    const weights = {};
    for (const w of who) for (const s of w.symbols) weights[s] = (weights[s] || 0) + 1 / who.length / w.symbols.length;
    return { weights, who };
}

// 공시 마감(2·5·8·11월 14일쯤)이 지난 뒤 종목을 바꾸는 날
const REBALANCE = ['02-17', '05-17', '08-17', '11-17'];

module.exports = { filings, pick, GURUS, REBALANCE };
