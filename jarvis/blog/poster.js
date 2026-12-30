// 캐릭터 그림에 제목·숫자를 얹어 만드는 이미지: 제목 이미지(메모지 + 그림), 정보 포스터, 숫자 세 칸 요약.
// 글자는 AI가 그리지 않고 여기서 얹는다 (한글이 깨지거나 숫자가 틀리지 않게).
const fs = require('fs');
const os = require('os');
const path = require('path');
const { Resvg } = require('@resvg/resvg-js');

const TEXT_FONT = 'Malgun Gothic';
// 제목 글씨: 메이플스토리 서체(넥슨, 상업적 이용 가능). 이 컴퓨터에 없으면 맑은 고딕으로 나온다.
const TITLE_FONT_FILE = path.join(os.homedir(), 'AppData', 'Local', 'Microsoft', 'Windows', 'Fonts', 'Maplestory Bold.ttf');
const TITLE_FONT = fs.existsSync(TITLE_FONT_FILE) ? 'Maplestory' : TEXT_FONT;
const HIGHLIGHT = '#ffe45c';
// 포스터 색: 한 글 안에서 차례로 돌려 쓴다
const POSTER_COLORS = [
    { top: '#c9f2d3', bottom: '#f2fdf4', main: '#2f9e44', dark: '#14532d' },
    { top: '#bfe0ff', bottom: '#f0f8ff', main: '#1c7ed6', dark: '#12325c' },
    { top: '#e2d6ff', bottom: '#f9f6ff', main: '#7048e8', dark: '#3b2585' },
    { top: '#ffe3c9', bottom: '#fff8f1', main: '#e8590c', dark: '#7a2e06' },
];

const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
// 글자 폭 어림값 (숫자·영문·기호는 좁고, 한글·화살표는 넓다)
const em = (t) => [...String(t)].reduce((w, ch) => w + (/[ ·]/.test(ch) ? 0.35 : /[!-~]/.test(ch) ? 0.62 : 1), 0);
const fit = (t, width, max) => Math.min(max, Math.floor(width / Math.max(1, em(t))));

function toPng(width, height, body) {
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">${body}</svg>`;
    const fontFiles = TITLE_FONT === TEXT_FONT ? [] : [TITLE_FONT_FILE];
    return new Resvg(svg, { font: { loadSystemFonts: true, fontFiles, defaultFontFamily: TEXT_FONT } }).render().asPng();
}

const text = (x, y, size, t, fill, { font = TEXT_FONT, extra = '' } = {}) => `<text x="${x}" y="${y}" text-anchor="middle" font-family="${font}" font-weight="bold" font-size="${size}" fill="${fill}" ${extra}>${esc(t)}</text>`;
const title = (x, y, size, t, fill, extra) => text(x, y, size, t, fill, { font: TITLE_FONT, extra });
const outlined = (x, y, size, t, fill) => title(x, y, size, t, '#fff', 'stroke="#fff" stroke-width="16" stroke-linejoin="round"') + title(x, y, size, t, fill);
const star = (x, y, r) => `<path d="M${x} ${y - r} l${r * 0.3} ${r * 0.7} l${r * 0.7} ${r * 0.3} l-${r * 0.7} ${r * 0.3} l-${r * 0.3} ${r * 0.7} l-${r * 0.3} -${r * 0.7} l-${r * 0.7} -${r * 0.3} l${r * 0.7} -${r * 0.3} z" fill="#ffd43b"/>`;
const rays = (x, y, color, flip = 1) => `<g transform="translate(${x} ${y}) scale(${flip} 1)" stroke="${color}" stroke-width="11" stroke-linecap="round"><path d="M0 0 L-26 -34"/><path d="M26 -14 L18 -56"/><path d="M-14 26 L-54 14"/></g>`;
const signature = (y) => `<g transform="translate(368 ${y})"><rect width="164" height="48" rx="24" fill="#ffe066"/><circle cx="26" cy="24" r="17" fill="#fff"/><circle cx="20" cy="21" r="2.5" fill="#333"/><circle cx="32" cy="21" r="2.5" fill="#333"/><path d="M19 28 q7 6 14 0" fill="none" stroke="#333" stroke-width="2.2" stroke-linecap="round"/>${text(98, 32, 22, '민사이공', '#333')}</g>`;
const gradient = (top, bottom) => `<defs><linearGradient id="bg" x2="0" y2="1"><stop stop-color="${top}"/><stop offset="1" stop-color="${bottom}"/></linearGradient></defs>`;

// art: { data: Buffer, mime }
function picture(art, x, y, w, h, stroke) {
    return `<clipPath id="art"><rect x="${x}" y="${y}" width="${w}" height="${h}" rx="30"/></clipPath>
<image href="data:${art.mime};base64,${art.data.toString('base64')}" x="${x}" y="${y}" width="${w}" height="${h}" preserveAspectRatio="xMidYMid slice" clip-path="url(#art)"/>
<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="30" fill="none" stroke="${stroke}" stroke-width="7"/>`;
}

// 제목 이미지 (900x900): 기울어진 메모지에 제목 두 줄과 캐릭터 그림
function titlePng([line1 = '', line2 = ''], art, label, [bg, accent]) {
    const size2 = fit(line2, 640, 76);
    const mark = Math.min(680, em(line2) * size2 + 30);
    return toPng(900, 900, `<rect width="900" height="900" fill="${bg}"/>
<rect x="60" y="80" width="780" height="728" rx="40" fill="#fff" transform="rotate(-1.5 450 444)"/>
<rect x="330" y="52" width="240" height="54" fill="${accent}" opacity="0.5" transform="rotate(-4 450 79)"/>
${text(450, 164, 30, label, accent)}
${title(450, line2 ? 258 : 310, fit(line1, 660, 88), line1, '#333')}
${line2 ? `<rect x="${450 - mark / 2}" y="320" width="${mark}" height="32" rx="16" fill="#ffe066"/>${title(450, 346, size2, line2, '#333')}` : ''}
${picture(art, 145, 388, 610, 396, bg)}
${star(838, 84, 40)}${star(62, 812, 30)}${signature(834)}`);
}

// 조사로 시작하는 말은 앞말에 붙인다 ("협력사" + "를 노려요" → "협력사를 노려요")
const joinTail = (t) => (!t || /^(을|를|이|가|은|는|도|만|에|의|로|으로|부터|까지|에서)\s/.test(t) ? t : ` ${t}`);

// 정보 포스터 한 장. 그림을 못 그렸으면 그림 칸 없이 짧게 만든다.
function posterPng({ tag, head, big, tail, facts }, index, art) {
    const { top, bottom, main, dark } = POSTER_COLORS[index % POSTER_COLORS.length];
    const band = big + joinTail(tail);
    const bandSize = fit(band, 680, 78);
    const factsY = art ? 946 : 410;
    const height = factsY + (facts.length ? 244 : 80);
    const cell = 800 / Math.max(1, facts.length);
    const cells = facts.map((f, i) => {
        const x = 50 + cell * i + cell / 2;
        return `${i ? `<path d="M${50 + cell * i} ${factsY + 26} v112" stroke="#dde3ea" stroke-width="3"/>` : ''}${text(x, factsY + 58, fit(f.label, cell - 40, 27), f.label, '#667085')}${title(x, factsY + 118, fit(f.value, cell - 36, 44), f.value, main)}`;
    }).join('');
    const tagSize = fit(tag, 700, 30);
    const tagWidth = em(tag) * tagSize + 70;
    return toPng(900, height, `${gradient(top, bottom)}<rect width="900" height="${height}" fill="url(#bg)"/>
<circle cx="60" cy="${height - 80}" r="150" fill="#fff" opacity="0.35"/><circle cx="850" cy="80" r="130" fill="#fff" opacity="0.35"/>
${tag ? `<rect x="${450 - tagWidth / 2}" y="38" width="${tagWidth}" height="60" rx="30" fill="${dark}"/>${text(450, 79, tagSize, tag, '#fff')}` : ''}
${outlined(450, 194, fit(head, 640, 78), head, dark)}
<rect x="70" y="228" width="760" height="136" rx="68" fill="${main}"/>
<text x="450" y="${296 + bandSize * 0.34}" text-anchor="middle" font-family="${TITLE_FONT}" font-weight="bold" font-size="${bandSize}"><tspan fill="${HIGHLIGHT}">${esc(big)}</tspan><tspan fill="#fff">${esc(joinTail(tail))}</tspan></text>
${rays(84, 214, main)}${rays(816, 214, main, -1)}
${art ? picture(art, 50, 394, 800, 522, '#fff') : ''}
${facts.length ? `<rect x="50" y="${factsY}" width="800" height="164" rx="30" fill="#fff" stroke="${main}" stroke-width="4"/>${cells}` : ''}
${signature(height - 63)}`);
}

// 첫 문단 아래 요약: 큰 제목과 색깔 칸 2~3개
function overviewPng({ title: head, band, items }) {
    const colors = [POSTER_COLORS[0].main, POSTER_COLORS[1].main, POSTER_COLORS[2].main];
    const w = (828 - 18 * (items.length - 1)) / items.length;
    const boxes = items.map((it, i) => {
        const x = 36 + i * (w + 18); const c = x + w / 2; const color = colors[i];
        return `<rect x="${x}" y="236" width="${w}" height="200" rx="24" fill="#fff" stroke="${color}" stroke-width="5"/><path d="M${x} 300 v-40 a24 24 0 0 1 24 -24 h${w - 48} a24 24 0 0 1 24 24 v40 z" fill="${color}"/>
${text(c, 280, fit(it.label, w - 30, 30), it.label, '#fff')}${title(c, it.note ? 366 : 386, fit(it.value, w - 30, 44), it.value, color)}${it.note ? text(c, 412, fit(it.note, w - 30, 25), it.note, '#555') : ''}`;
    }).join('');
    const bandSize = fit(band, 480, 52);
    return toPng(900, 480, `${gradient('#7cc8ff', '#e6f6ff')}<rect width="900" height="480" fill="url(#bg)"/><circle cx="850" cy="40" r="130" fill="#fff" opacity="0.3"/>
${outlined(450, 100, fit(head, 500, 66), head, '#1b2f6b')}
<rect x="180" y="124" width="540" height="84" rx="42" fill="#e8590c"/>${title(450, 166 + bandSize * 0.35, bandSize, band, '#fff')}
${rays(166, 120, HIGHLIGHT)}${rays(734, 120, HIGHLIGHT, -1)}${boxes}`);
}

module.exports = { titlePng, posterPng, overviewPng };
