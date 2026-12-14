// 블로그 사진 만들기: 제목 썸네일, 시세 차트, 핵심 수치 카드는 SVG로 그려 PNG로 바꾸고(@resvg/resvg-js, 윈도우 맑은 고딕),
// 일러스트는 사용자가 ChatGPT에서 자기 캐릭터 그림체로 그려 넣는다 (이디스는 붙여 넣을 그림 요청문만 만든다). 뉴스 사진·남의 캡처는 쓰지 않는다.
const axios = require('axios');
const { Resvg } = require('@resvg/resvg-js');

const FONT = 'Malgun Gothic';
const UA = { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)' };
const UP = '#e03131'; // 한국식: 오르면 빨강, 내리면 파랑
const DOWN = '#1c7ed6';

function esc(s) {
    return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

function toPng(svg) {
    return new Resvg(svg, { font: { loadSystemFonts: true, defaultFontFamily: FONT } }).render().asPng();
}

function kstDate(d = new Date()) {
    return d.toLocaleDateString('ko-KR', { timeZone: 'Asia/Seoul', year: 'numeric', month: 'long', day: 'numeric' });
}

// 제목 썸네일 (900x900): 짙은 남색 바탕에 큰 흰 글씨 두 줄
// 대표 이미지: 파스텔 메모지형. 분야별 파스텔 바탕에 살짝 기울어진 흰 메모 카드, 마스킹테이프, 반짝이 장식, 둘째 줄 형광펜.
const THUMB_COLORS = {
    경제: ['#e7f0fd', '#1c7ed6'],
    부동산: ['#fff4e6', '#e8590c'],
    'IT·테크': ['#f3f0ff', '#7048e8'],
    연예: ['#fdeef3', '#d6336c'],
    스포츠: ['#e6f4ea', '#2f9e44'],
    사회: ['#f1f3f5', '#495057'],
    '생활·건강': ['#e6fcf5', '#0ca678'],
};

function thumbnailPng(lines, { category = '경제' } = {}) {
    const [l1 = '', l2 = ''] = lines;
    const [bg, accent] = THUMB_COLORS[category] || THUMB_COLORS.경제;
    const label = `${category} 이슈 정리`;
    const size = (t) => (t.length > 9 ? 78 : 88);
    const star = (x, y, r) => `<path d="M${x} ${y - r} l${r * 0.3} ${r * 0.7} l${r * 0.7} ${r * 0.3} l-${r * 0.7} ${r * 0.3} l-${r * 0.3} ${r * 0.7} l-${r * 0.3} -${r * 0.7} l-${r * 0.7} -${r * 0.3} l${r * 0.7} -${r * 0.3} z" fill="#ffd43b"/>`;
    const hlW = Math.min(620, l2.length * 66 + 40); // 둘째 줄 길이에 맞춘 형광펜
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="900" height="900">
  <rect width="900" height="900" fill="${bg}"/>
  <circle cx="110" cy="120" r="14" fill="${accent}" opacity="0.45"/><circle cx="800" cy="790" r="20" fill="${accent}" opacity="0.35"/>
  ${star(772, 150, 40)}${star(128, 786, 26)}
  <rect x="95" y="205" width="710" height="500" rx="36" fill="#fff" transform="rotate(-2 450 455)"/>
  <rect x="330" y="180" width="240" height="56" fill="${accent}" opacity="0.5" transform="rotate(-4 450 208)"/>
  <text x="450" y="300" text-anchor="middle" font-family="${FONT}" font-size="30" font-weight="bold" fill="${accent}">${esc(label)}</text>
  <text x="450" y="${l2 ? 440 : 490}" text-anchor="middle" font-family="${FONT}" font-size="${size(l1)}" font-weight="bold" fill="#333">${esc(l1)}</text>
  ${l2 ? `<rect x="${450 - hlW / 2}" y="520" width="${hlW}" height="34" rx="17" fill="#ffe066"/>
  <text x="450" y="550" text-anchor="middle" font-family="${FONT}" font-size="${size(l2)}" font-weight="bold" fill="#333">${esc(l2)}</text>` : ''}
  <text x="450" y="650" text-anchor="middle" font-family="${FONT}" font-size="28" fill="#999">${esc(kstDate())}</text>
</svg>`;
    return toPng(svg);
}

function fmt(n) {
    if (Math.abs(n) >= 1000) return n.toLocaleString('ko-KR', { maximumFractionDigits: 0 });
    return n.toLocaleString('ko-KR', { maximumFractionDigits: 2 });
}

// 시세 차트 (960x600). Yahoo 일봉 종가로 선 그래프를 그린다. 데이터를 못 받으면 null.
async function chartPng({ symbol, label, range }) {
    const res = await axios.get(`https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(symbol)}`, {
        params: { range, interval: '1d' }, headers: UA, timeout: 15000,
    });
    const r = res.data?.chart?.result?.[0];
    const closes = r?.indicators?.quote?.[0]?.close || [];
    const pts = (r?.timestamp || []).map((t, i) => ({ t: t * 1000, v: closes[i] })).filter((p) => p.v != null);
    if (pts.length < 5) return null;

    const W = 960; const H = 600; const L = 90; const R = 40; const T = 120; const B = 70;
    const vs = pts.map((p) => p.v);
    const min = Math.min(...vs); const max = Math.max(...vs); const pad = (max - min) * 0.08 || 1;
    const lo = min - pad; const hi = max + pad;
    const x = (i) => L + (i / (pts.length - 1)) * (W - L - R);
    const y = (v) => T + (1 - (v - lo) / (hi - lo)) * (H - T - B);
    const first = vs[0]; const last = vs[vs.length - 1];
    const pct = ((last - first) / first) * 100;
    const color = pct >= 0 ? UP : DOWN;
    const line = pts.map((p, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)},${y(p.v).toFixed(1)}`).join(' ');
    const area = `${line} L${x(pts.length - 1).toFixed(1)},${H - B} L${L},${H - B} Z`;
    const grid = [0, 1, 2, 3].map((k) => {
        const v = lo + ((hi - lo) * k) / 3;
        return `<line x1="${L}" x2="${W - R}" y1="${y(v)}" y2="${y(v)}" stroke="#e9ecef"/><text x="${L - 10}" y="${y(v) + 6}" text-anchor="end" font-family="${FONT}" font-size="18" fill="#868e96">${fmt(v)}</text>`;
    }).join('');
    const day = (t) => new Date(t).toLocaleDateString('ko-KR', { timeZone: 'Asia/Seoul', month: 'numeric', day: 'numeric' });
    const ticks = [0, Math.floor((pts.length - 1) / 2), pts.length - 1].map((i) =>
        `<text x="${x(i)}" y="${H - B + 34}" text-anchor="${i === 0 ? 'start' : i === pts.length - 1 ? 'end' : 'middle'}" font-family="${FONT}" font-size="18" fill="#868e96">${day(pts[i].t)}</text>`).join('');
    const rangeName = { '1mo': '1개월', '3mo': '3개월', '6mo': '6개월', '1y': '1년' }[range] || range;
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}">
  <rect width="${W}" height="${H}" fill="#fff"/>
  <text x="${L - 50}" y="58" font-family="${FONT}" font-size="34" font-weight="bold" fill="#212529">${esc(label)} <tspan font-size="22" font-weight="normal" fill="#868e96">최근 ${rangeName}</tspan></text>
  <text x="${W - R}" y="58" text-anchor="end" font-family="${FONT}" font-size="34" font-weight="bold" fill="${color}">${fmt(last)}</text>
  <text x="${W - R}" y="92" text-anchor="end" font-family="${FONT}" font-size="22" fill="${color}">${pct >= 0 ? '▲' : '▼'} ${Math.abs(pct).toFixed(2)}% (기간 중)</text>
  ${grid}
  <path d="${area}" fill="${color}" opacity="0.08"/>
  <path d="${line}" fill="none" stroke="${color}" stroke-width="3.5" stroke-linejoin="round"/>
  <circle cx="${x(pts.length - 1)}" cy="${y(last)}" r="7" fill="${color}"/>
  ${ticks}
  <text x="${W - R}" y="${H - 8}" text-anchor="end" font-family="${FONT}" font-size="14" fill="#adb5bd">일별 종가 기준 · 데이터: Yahoo Finance</text>
</svg>`;
    return toPng(svg);
}

// 핵심 수치 카드 (960 x 높이 가변): 항목마다 라벨·큰 수치·짧은 설명
function numbersPng({ title, items }) {
    const W = 960; const rowH = 130; const top = 130;
    const H = top + items.length * rowH + 50;
    const rows = items.map((it, i) => {
        const y = top + i * rowH;
        return `<rect x="50" y="${y}" width="${W - 100}" height="${rowH - 20}" rx="16" fill="#f8f9fa"/>
  <rect x="50" y="${y}" width="10" height="${rowH - 20}" rx="5" fill="#03c75a"/>
  <text x="90" y="${y + 46}" font-family="${FONT}" font-size="26" fill="#495057">${esc(it.label)}</text>
  ${it.note ? `<text x="90" y="${y + 84}" font-family="${FONT}" font-size="20" fill="#868e96">${esc(it.note.slice(0, 34))}</text>` : ''}
  <text x="${W - 80}" y="${y + 72}" text-anchor="end" font-family="${FONT}" font-size="46" font-weight="bold" fill="${UP}">${esc(it.value)}</text>`;
    }).join('\n');
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}">
  <rect width="${W}" height="${H}" fill="#fff"/>
  <text x="50" y="78" font-family="${FONT}" font-size="36" font-weight="bold" fill="#212529">${esc(title || '한눈에 보는 핵심 수치')}</text>
  ${rows}
</svg>`;
    return toPng(svg);
}

// ChatGPT에 그대로 붙여 넣을 그림 요청문
const GPT_RULES = `- 가로 3:2 비율, 흰 배경에 소품은 장면에 필요한 것만
- 그림 안에 글자·숫자·로고는 넣지 말고(유니폼·모자·현수막에도), 느낌표·물음표·반짝이 같은 기호는 괜찮아
- 장면에 적힌 팀·회사의 색(유니폼 색 등)은 꼭 그대로 지켜줘
- 화면이나 그림 속 차트가 있으면 장면에 적힌 방향(상승/하락)과 색을 꼭 그대로 지켜줘`;

function gptPrompt(scene) {
    return `남자 캐릭터를 지금까지와 똑같은 그림체(선·채색·얼굴·머리 모양)로 그려줘.
장면: ${scene}
${GPT_RULES}`;
}

// 그림이 여러 장이면 한 번에 붙여 넣을 묶음 요청문. list: [{ no, scene }]
function gptPromptAll(list) {
    if (list.length < 2) return list.length ? gptPrompt(list[0].scene) : '';
    const scenes = list.map((i, k) => `${k + 1}번째 (그림 ${i.no}): ${i.scene}`).join('\n');
    return `남자 캐릭터를 지금까지와 똑같은 그림체(선·채색·얼굴·머리 모양)로 아래 장면 ${list.length}장을 그려줘.
한 장 그리면 묻지 말고 바로 다음 장을 이어서, 순서대로 한 장씩 그려줘.
${scenes}
${GPT_RULES}`;
}

// 글의 사진 블록마다 PNG를 만든다. 결과: [{ no, name, png|null, caption, missing, gptPrompt? }] (1번은 썸네일)
// 일러스트는 그림 대신 ChatGPT 요청문(gptPrompt)을 남기고, 사용자가 그려서 그 자리에 넣는다.
async function buildImages(post) {
    const images = [{ no: 1, name: '01-thumbnail.png', png: thumbnailPng(post.thumbnail, { category: post.category || '경제' }), caption: '' }];
    let no = 1;
    for (const b of post.blocks) {
        if (!['chart', 'numbers', 'illustration'].includes(b.type)) continue;
        no++;
        const name = `${String(no).padStart(2, '0')}-${b.type}.png`;
        let png = null;
        let missing = '';
        try {
            if (b.type === 'chart') {
                png = await chartPng(b);
                if (!png) missing = `${b.label} 시세 데이터를 받지 못했어요`;
            } else if (b.type === 'numbers') {
                png = numbersPng(b);
            } else {
                b.imageNo = no;
                images.push({ no, name, png: null, caption: b.caption, scene: b.prompt, gptPrompt: gptPrompt(b.prompt), missing: `GPT로 그릴 그림: ${b.prompt}` });
                continue;
            }
        } catch (err) {
            missing = `사진을 만들지 못했어요 (${err.message})`;
        }
        b.imageNo = no; // HTML에서 같은 번호로 넣는다
        images.push({ no, name, png, caption: b.caption, missing });
    }
    return images;
}

module.exports = { buildImages, thumbnailPng, chartPng, numbersPng, gptPromptAll };
