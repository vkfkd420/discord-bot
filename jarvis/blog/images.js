// 블로그 사진 만들기: 제목 썸네일, 시세 차트, 핵심 수치 카드는 SVG로 그려 PNG로 바꾸고(@resvg/resvg-js, 윈도우 맑은 고딕),
// 일러스트는 여기서 자리만 잡고, codexImage.js가 그리거나 사용자가 ChatGPT에서 그려 넣는다. 뉴스 사진·남의 캡처는 쓰지 않는다.
const axios = require('axios');
const { Resvg } = require('@resvg/resvg-js');
const { titlePng, posterPng, overviewPng } = require('./poster');

const FONT = 'Malgun Gothic';
const UA = { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)' };
const UP = '#e03131'; // 한국식: 오르면 빨강, 내리면 파랑
const DOWN = '#1c7ed6';
// 대표 이미지 아래 블로그 서명: 노란 알약 배지에 웃는 얼굴 + 이름
const SIGNATURE_BADGE = `<rect x="350" y="815" width="200" height="58" rx="29" fill="#ffe066"/><circle cx="382" cy="844" r="21" fill="#fff"/><circle cx="375" cy="840" r="3" fill="#333"/><circle cx="389" cy="840" r="3" fill="#333"/><path d="M374 850 q8 7 16 0" fill="none" stroke="#333" stroke-width="2.5" stroke-linecap="round"/><text x="470" y="854" text-anchor="middle" font-family="${FONT}" font-size="27" font-weight="bold" fill="#333">민사이공</text>`;

function esc(s) {
    return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

function toPng(svg) {
    return new Resvg(svg, { font: { loadSystemFonts: true, defaultFontFamily: FONT } }).render().asPng();
}

function kstDate(d = new Date()) {
    return d.toLocaleDateString('ko-KR', { timeZone: 'Asia/Seoul', year: 'numeric', month: 'long', day: 'numeric' });
}

// 대표 이미지 (900x900), 캐릭터 그림이 아직 없거나 못 그렸을 때: 파스텔 메모지형. 분야별 파스텔 바탕에 살짝 기울어진 흰 메모 카드, 마스킹테이프, 반짝이 장식, 둘째 줄 형광펜.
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
    const width = (t) => [...t].reduce((w, ch) => w + (/[\x20-\x7e]/.test(ch) ? 0.62 : 1), 0);
    const size = (t) => Math.min(t.length > 9 ? 78 : 88, Math.floor(630 / Math.max(1, width(t)))); // 카드 밖으로 나가지 않게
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
  ${SIGNATURE_BADGE}
</svg>`;
    return toPng(svg);
}

function fmt(n) {
    if (Math.abs(n) >= 1000) return n.toLocaleString('ko-KR', { maximumFractionDigits: 0 });
    return n.toLocaleString('ko-KR', { maximumFractionDigits: 2 });
}

// 시세 차트 (960x620): 손그림 노트형. 모눈 공책 위에 마커로 그린 듯한 곡선, 꼭대기 손글씨 메모, 지금 값 동그라미, 등락률 도장 스티커.
// Yahoo 일봉 종가를 쓴다. 데이터를 못 받으면 null. 한국식: 오르면 빨강, 내리면 파랑.
async function chartPng({ symbol, label, range }) {
    const res = await axios.get(`https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(symbol)}`, {
        params: { range, interval: '1d' }, headers: UA, timeout: 15000,
    });
    const r = res.data?.chart?.result?.[0];
    const closes = r?.indicators?.quote?.[0]?.close || [];
    const pts = (r?.timestamp || []).map((t, i) => ({ t: t * 1000, v: closes[i] })).filter((p) => p.v != null);
    if (pts.length < 5) return null;

    const W = 960; const H = 620; const L = 80; const R = 80; const T = 190; const B = 90;
    const vs = pts.map((p) => p.v);
    const min = Math.min(...vs); const max = Math.max(...vs); const pad = (max - min) * 0.12 || 1;
    const lo = min - pad; const hi = max + pad;
    const x = (i) => L + (i / (pts.length - 1)) * (W - L - R);
    const y = (v) => T + (1 - (v - lo) / (hi - lo)) * (H - T - B);
    const first = vs[0]; const last = vs[vs.length - 1];
    const pct = ((last - first) / first) * 100;
    const up = pct >= 0;
    const color = up ? '#f03e3e' : '#228be6';
    const soft = up ? '#ffe3e3' : '#d0ebff';
    // 손으로 그린 느낌: 점을 살짝 흔들어 두 겹(굵고 연한 선 + 가는 선)으로 그린다
    const amp = pts.length > 80 ? 0.8 : 2.2; // 점이 많으면(6개월·1년) 덜 흔든다
    const wobble = (k) => pts.map((p, i) => [x(i), y(p.v) + Math.sin(i * 1.7 + k) * amp]);
    const grid = Array.from({ length: Math.ceil(W / 32) }, (_, i) => `<line x1="${i * 32}" y1="0" x2="${i * 32}" y2="${H}" stroke="#e7f0fb"/>`).join('')
        + Array.from({ length: Math.ceil(H / 32) }, (_, i) => `<line x1="0" y1="${i * 32}" x2="${W}" y2="${i * 32}" stroke="#e7f0fb"/>`).join('');
    const day = (t) => new Date(t).toLocaleDateString('ko-KR', { timeZone: 'Asia/Seoul', month: 'numeric', day: 'numeric' });
    const rangeName = { '1mo': '1개월', '3mo': '3개월', '6mo': '6개월', '1y': '1년' }[range] || range;
    const em = (t) => [...String(t)].reduce((w, ch) => w + (/[가-힣]/.test(ch) ? 1 : 0.6), 0);

    // 꼭대기 메모: 오른쪽에 자리가 없으면 왼쪽에 쓴다
    const im = vs.indexOf(max); const mx = x(im); const my = y(max);
    const peak = `여기가 꼭대기! ${fmt(max)}`; const peakW = em(peak) * 22;
    const left = mx + 90 + peakW > W - 20;
    const d = left ? -1 : 1;
    const peakNote = `<path d="M${mx + d * 70} ${my - 10} Q${mx + d * 40} ${my - 40} ${mx + d * 12} ${my - 12}" fill="none" stroke="#495057" stroke-width="3" stroke-linecap="round"/>
  <path d="M${mx + d * 12} ${my - 12} l${d * 14} -2 M${mx + d * 12} ${my - 12} l${d * 2} -14" stroke="#495057" stroke-width="3" stroke-linecap="round"/>
  <text x="${mx + d * 78}" y="${my - 4}" text-anchor="${left ? 'end' : 'start'}" font-family="${FONT}" font-size="22" font-weight="bold" fill="#495057">${esc(peak)}</text>`;
    // 지금 값: 동그라미 + 아래(자리가 없으면 위)에 "지금 …"
    const ex = x(pts.length - 1); const ey = y(last);
    const nowY = ey + 52 > H - 50 ? ey - 34 : ey + 52;
    const showPeak = im < pts.length - 3; // 꼭대기가 곧 지금이면 메모는 생략
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}">
  <rect width="${W}" height="${H}" fill="#fffdf7"/>${grid}
  <rect x="70" y="58" width="${em(label) * 38 + 24}" height="30" fill="#ffe066" opacity="0.8" transform="rotate(-1 100 70)"/>
  <text x="80" y="84" font-family="${FONT}" font-size="38" font-weight="bold" fill="#343a40">${esc(label)}</text>
  <text x="80" y="128" font-family="${FONT}" font-size="22" fill="#868e96">최근 ${rangeName}, 이렇게 움직였어요</text>
  <g transform="rotate(8 ${W - 150} 95)"><circle cx="${W - 150}" cy="95" r="68" fill="${soft}" stroke="${color}" stroke-width="4" stroke-dasharray="2 9" stroke-linecap="round"/>
  <text x="${W - 150}" y="88" text-anchor="middle" font-family="${FONT}" font-size="20" fill="${color}">${rangeName}간</text>
  <text x="${W - 150}" y="122" text-anchor="middle" font-family="${FONT}" font-size="32" font-weight="bold" fill="${color}">${up ? '▲' : '▼'} ${Math.abs(pct).toFixed(1)}%</text></g>
  <path d="${smoothPath(wobble(0))}" fill="none" stroke="${color}" stroke-width="9" stroke-linecap="round" opacity="0.22"/>
  <path d="${smoothPath(wobble(2))}" fill="none" stroke="${color}" stroke-width="4" stroke-linecap="round"/>
  ${showPeak ? peakNote : ''}
  <circle cx="${ex}" cy="${ey}" r="20" fill="none" stroke="#f59f00" stroke-width="4" stroke-dasharray="3 6" stroke-linecap="round"/>
  <text x="${ex - 30}" y="${nowY}" text-anchor="end" font-family="${FONT}" font-size="22" font-weight="bold" fill="#e67700">지금 ${fmt(last)}</text>
  <text x="${L}" y="${H - 34}" font-family="${FONT}" font-size="19" fill="#adb5bd">${day(pts[0].t)}</text>
  <text x="${W - R}" y="${H - 34}" text-anchor="end" font-family="${FONT}" font-size="19" fill="#adb5bd">${day(pts[pts.length - 1].t)}</text>
  <text x="${W - R}" y="${H - 10}" text-anchor="end" font-family="${FONT}" font-size="14" fill="#ced4da">일별 종가 기준 · 데이터: Yahoo Finance</text>
</svg>`;
    return toPng(svg);
}

// 점들을 지나는 부드러운 곡선 (Catmull-Rom → 베지어)
function smoothPath(P) {
    return P.map((p, i) => {
        if (!i) return `M${p[0].toFixed(1)},${p[1].toFixed(1)}`;
        const a = P[i - 2] || P[i - 1]; const b = P[i - 1]; const c = p; const d = P[i + 1] || p;
        return `C${(b[0] + (c[0] - a[0]) / 6).toFixed(1)},${(b[1] + (c[1] - a[1]) / 6).toFixed(1)} ${(c[0] - (d[0] - b[0]) / 6).toFixed(1)},${(c[1] - (d[1] - b[1]) / 6).toFixed(1)} ${c[0].toFixed(1)},${c[1].toFixed(1)}`;
    }).join(' ');
}

// 핵심 수치 카드 (960 x 높이 가변). 디자인 5가지 중 글에 어울리는 것을 이디스가 고른다 (numbers 블록의 design).
// 숫자는 상승·하락 색(빨강·파랑)과 헷갈리지 않게 진한 회색으로 쓴다.
const sparkle = (x, y, r) => `<path d="M${x} ${y - r} l${r * 0.3} ${r * 0.7} l${r * 0.7} ${r * 0.3} l-${r * 0.7} ${r * 0.3} l-${r * 0.3} ${r * 0.7} l-${r * 0.3} -${r * 0.7} l-${r * 0.7} -${r * 0.3} l${r * 0.7} -${r * 0.3} z" fill="#ffd43b"/>`;
const PASTEL = [['#ffe3e3', '#e03131'], ['#fff3bf', '#f08c00'], ['#d3f9d8', '#2f9e44'], ['#d0ebff', '#1c7ed6']];
const NUMBER_DESIGNS = ['badge', 'bubble', 'ticket', 'note', 'minimal'];
// 글자 폭 (한글 1, 숫자·기호 0.6)으로 칸에 맞는 글씨 크기
const textEm = (v) => [...String(v)].reduce((w, ch) => w + (/[가-힣]/.test(ch) ? 1 : 0.6), 0);
const fitSize = (v, width, max) => Math.min(max, Math.floor(width / Math.max(1, textEm(v))));
const svgDoc = (W, H, inner, bg = '#fff') => toPng(`<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}">\n  <rect width="${W}" height="${H}" fill="${bg}"/>\n${inner}\n</svg>`);
const label = (x, y, t, size, fill, extra = '') => `<text x="${x}" y="${y}" ${extra} font-family="${FONT}" font-size="${size}" fill="${fill}">${esc(t)}</text>`;
const centerTitle = (W, t) => label(W / 2, 85, t, 38, '#333', 'text-anchor="middle" font-weight="bold"');

const NUMBER_DRAW = {
    // 동그라미 배지: 색색 원 안에 숫자, 아래 항목·설명
    badge(title, items) {
        const W = 960; const n = items.length; const gap = W / n; const R = Math.min(140, gap / 2 - 22); const top = 150;
        const body = items.map((it, i) => {
            const cx = gap * i + gap / 2; const cy = top + R; const s = fitSize(it.value, R * 1.6, 56);
            return `<circle cx="${cx}" cy="${cy}" r="${R}" fill="${PASTEL[i % 4][0]}"/>
  <circle cx="${cx}" cy="${cy}" r="${R - 12}" fill="none" stroke="#fff" stroke-width="4" stroke-dasharray="10 10"/>
  ${label(cx, cy + s * 0.35, it.value, s, '#333', 'text-anchor="middle" font-weight="bold"')}
  ${label(cx, cy + R + 55, it.label, n > 3 ? 24 : 28, '#444', 'text-anchor="middle" font-weight="bold"')}
  ${it.note ? label(cx, cy + R + 95, it.note, n > 3 ? 18 : 21, '#999', 'text-anchor="middle"') : ''}`;
        }).join('\n');
        return svgDoc(W, top + R * 2 + 150, `${centerTitle(W, title)}\n  ${sparkle(W / 2 - title.length * 17 - 40, 72, 18)}\n  ${body}`);
    },
    // 말풍선: 숫자가 말풍선 안에, 아래 번호·항목
    bubble(title, items) {
        const W = 960; const n = items.length; const gap = (W - 60) / n; const bw = gap - 30; const bh = 150; const y = 140;
        const body = items.map((it, i) => {
            const x = 30 + gap * i + 15; const cx = x + bw / 2; const [bg, ac] = PASTEL[i % 4]; const s = fitSize(it.value, bw - 40, 56);
            return `<rect x="${x}" y="${y}" width="${bw}" height="${bh}" rx="40" fill="${bg}"/><path d="M${cx - 18} ${y + bh - 2} L${cx} ${y + bh + 30} L${cx + 18} ${y + bh - 2} Z" fill="${bg}"/>
  ${label(cx, y + bh / 2 + s * 0.35, it.value, s, '#333', 'text-anchor="middle" font-weight="bold"')}
  <circle cx="${cx}" cy="${y + bh + 62}" r="20" fill="${ac}" opacity="0.85"/>${label(cx, y + bh + 70, String(i + 1), 22, '#fff', 'text-anchor="middle" font-weight="bold"')}
  ${label(cx, y + bh + 118, it.label, 26, '#444', 'text-anchor="middle" font-weight="bold"')}
  ${it.note ? label(cx, y + bh + 152, it.note, 19, '#999', 'text-anchor="middle"') : ''}`;
        }).join('\n');
        return svgDoc(W, y + bh + 180, `${centerTitle(W, title)}\n  ${body}`);
    },
    // 티켓: 절취선 있는 입장권이 한 줄씩. 긴 값도 크게 들어간다
    ticket(title, items) {
        const W = 960; const th = 120; const top = 130; const sx = 300;
        const body = items.map((it, i) => {
            const y = top + i * (th + 24); const [bg, ac] = PASTEL[i % 4]; const s = fitSize(it.value, W - 120 - sx - 50, 54);
            return `<path d="M60 ${y} H${W - 60} V${y + th / 2 - 16} A16 16 0 0 0 ${W - 60} ${y + th / 2 + 16} V${y + th} H60 V${y + th / 2 + 16} A16 16 0 0 0 60 ${y + th / 2 - 16} Z" fill="${bg}"/>
  <line x1="${sx}" y1="${y + 14}" x2="${sx}" y2="${y + th - 14}" stroke="${ac}" stroke-width="3" stroke-dasharray="8 8" opacity="0.5"/>
  ${label(100, y + (it.note ? 56 : 70), it.label, 28, ac, 'font-weight="bold"')}
  ${it.note ? label(100, y + 92, it.note, 19, '#888') : ''}
  ${label((sx + W - 60) / 2, y + th / 2 + s * 0.35, it.value, s, '#333', 'text-anchor="middle" font-weight="bold"')}`;
        }).join('\n');
        return svgDoc(W, top + items.length * (th + 24) + 30, `${label(60, 85, title, 38, '#333', 'font-weight="bold"')}\n  ${body}`);
    },
    // 형광펜 노트: 공책 한 장에 "✔ 항목 ······ 값(형광펜)"
    note(title, items, bg) {
        const W = 960; const top = 170; const rh = 110; const H = top + items.length * rh + 70;
        const body = items.map((it, i) => {
            const y = top + i * rh; const s = fitSize(it.value, 420, 44); const vw = textEm(it.value) * s * 0.95 + 30;
            return `<line x1="90" y1="${y + 88}" x2="${W - 70}" y2="${y + 88}" stroke="#d0ebff" stroke-width="2"/>
  ${label(110, y + 40, `✔ ${it.label}`, 30, '#333', 'font-weight="bold"')}
  ${it.note ? label(148, y + 70, it.note, 19, '#999') : ''}
  <rect x="${W - 100 - vw}" y="${y + 24}" width="${vw}" height="28" rx="8" fill="#ffe066" transform="rotate(-1.5 ${W - 100 - vw / 2} ${y + 38})"/>
  ${label(W - 115, y + 46, it.value, s, '#222', 'text-anchor="end" font-weight="bold"')}`;
        }).join('\n');
        return svgDoc(W, H, `<rect x="40" y="30" width="${W - 80}" height="${H - 60}" rx="24" fill="#fff"/><line x1="80" y1="30" x2="80" y2="${H - 30}" stroke="#ffc9c9" stroke-width="3"/>
  ${[0, 1, 2].map((k) => `<circle cx="${W / 2 - 80 + k * 80}" cy="30" r="12" fill="${bg}"/>`).join('')}
  ${label(110, 115, title, 38, '#333', 'font-weight="bold"')}${sparkle(W - 110, 95, 26)}
  ${body}`, bg);
    },
    // 미니멀 매거진: 큰 숫자, 얇은 세로선, 짧은 색 밑줄
    minimal(title, items, bg, accent) {
        const W = 960; const n = items.length; const gap = (W - 80) / n;
        const body = items.map((it, i) => {
            const x = 40 + gap * i; const cx = x + gap / 2; const s = fitSize(it.value, gap - 30, 66);
            return `${i ? `<line x1="${x}" y1="160" x2="${x}" y2="350" stroke="#dee2e6" stroke-width="2"/>` : ''}
  ${label(cx, 185, it.label, 24, '#868e96', 'text-anchor="middle"')}
  ${label(cx, 255 + s * 0.2, it.value, s, '#212529', 'text-anchor="middle" font-weight="bold"')}
  <rect x="${cx - 22}" y="304" width="44" height="5" rx="2.5" fill="${PASTEL[i % 4][1]}"/>
  ${it.note ? label(cx, 346, it.note, 19, '#adb5bd', 'text-anchor="middle"') : ''}`;
        }).join('\n');
        return svgDoc(W, 395, `${label(40, 70, 'NUMBERS', 20, accent, 'font-weight="bold" letter-spacing="3"')}${label(40, 112, title, 36, '#212529', 'font-weight="bold"')}
  <line x1="40" y1="135" x2="${W - 40}" y2="135" stroke="#212529" stroke-width="2"/>
  ${body}`);
    },
};

function numbersPng({ title, items, design }, { category = '경제' } = {}) {
    const [bg, accent] = THUMB_COLORS[category] || THUMB_COLORS.경제;
    let d = NUMBER_DESIGNS.includes(design) ? design : 'badge';
    // 원·말풍선·가로 나열형은 칸이 좁아 긴 값(한글 6자 넘게)이면 글씨가 작아진다 → 줄형으로 바꾼다
    if (['badge', 'bubble', 'minimal'].includes(d) && items.some((it) => textEm(it.value) > 6)) d = 'ticket';
    return NUMBER_DRAW[d](title || '한눈에 보는 핵심 수치', items, bg, accent);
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

// 포스터·요약 이미지에 적힌 말 (사진 설명과 디스코드 미리보기에 쓴다)
const posterText = (b) => [b.tag, [b.head, b.big, b.tail].filter(Boolean).join(' '), ...b.facts.map((f) => `${f.label} ${f.value}`)].filter(Boolean).join(' · ');
const overviewText = (b) => [`${b.title} ${b.band}`, ...b.items.map((i) => `${i.label} ${i.value}`)].join(' · ');

// 캐릭터 그림이 필요한 자리: [{ imageNo, prompt }]. 제목 이미지(1번)는 맨 뒤에 둬, 번호 없이 보낸 그림이 본문부터 들어가게 한다.
function artSlots(post) {
    const slots = post.blocks.filter((b) => ['illustration', 'poster'].includes(b.type) && b.imageNo).map((b) => ({ imageNo: b.imageNo, prompt: b.prompt }));
    return post.thumbScene ? [...slots, { imageNo: 1, prompt: post.thumbScene }] : slots;
}

// 글의 사진 블록마다 PNG를 만든다. 결과: [{ no, name, png|null, caption, missing, gptPrompt? }] (1번은 썸네일)
// 일러스트는 그림 대신 ChatGPT 요청문(gptPrompt)을 남기고, 사용자가 그려서 그 자리에 넣는다.
// 제목 이미지와 포스터에는 compose(art)가 있어, 그림이 생기면 글자를 얹은 완성본을 만든다 (blogBot의 buildDraftImages).
async function buildImages(post) {
    const images = [{ no: 1, name: '01-thumbnail.png', png: thumbnailPng(post.thumbnail, { category: post.category || '경제' }), caption: '' }];
    if (post.thumbScene) {
        const colors = THUMB_COLORS[post.category] || THUMB_COLORS.경제;
        images[0].scene = post.thumbScene;
        images[0].compose = (art) => titlePng(post.thumbnail, art, `${post.category || '경제'} 이슈 정리`, colors);
    }
    let no = 1;
    let posters = 0;
    for (const b of post.blocks) {
        if (!['chart', 'numbers', 'illustration', 'poster', 'overview'].includes(b.type)) continue;
        no++;
        const name = `${String(no).padStart(2, '0')}-${b.type}.png`;
        let png = null;
        let missing = '';
        try {
            if (b.type === 'chart') {
                png = await chartPng(b);
                if (!png) missing = `${b.label} 시세 데이터를 받지 못했어요`;
            } else if (b.type === 'numbers') {
                png = numbersPng(b, { category: post.category || '경제' });
            } else if (b.type === 'overview') {
                png = overviewPng(b);
            } else if (b.type === 'poster') {
                const index = posters++;
                b.imageNo = no;
                images.push({ no, name, png: null, caption: '', alt: posterText(b), scene: b.prompt, gptPrompt: gptPrompt(b.prompt), missing: `포스터에 넣을 그림: ${b.prompt}`, compose: (art) => posterPng(b, index, art) });
                continue;
            } else {
                b.imageNo = no;
                images.push({ no, name, png: null, caption: b.caption, scene: b.prompt, gptPrompt: gptPrompt(b.prompt), missing: `GPT로 그릴 그림: ${b.prompt}` });
                continue;
            }
        } catch (err) {
            missing = `사진을 만들지 못했어요 (${err.message})`;
        }
        b.imageNo = no; // HTML에서 같은 번호로 넣는다
        images.push({ no, name, png, caption: b.caption || '', missing, ...(b.type === 'overview' && { alt: overviewText(b) }) });
    }
    return images;
}

module.exports = { buildImages, artSlots, posterText, overviewText, thumbnailPng, chartPng, numbersPng, gptPromptAll, GPT_RULES, THUMB_COLORS };
