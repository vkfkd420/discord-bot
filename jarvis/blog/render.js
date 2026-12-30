// 블로그 초안을 HTML 파일로 만든다. 브라우저로 열어 [본문 복사] → 네이버 편집기에 붙여넣기.
// 서식은 붙여넣기에서 살아남도록 인라인 스타일만 쓴다. 사진은 파일에 직접 넣고(data URI), 같은 번호의 PNG도 따로 첨부한다.
const { gptPromptAll, THUMB_COLORS } = require('./images');
const RED = '#e03131';
const HL = '#fff3a3';
const TABLE_COLORS = ['#e03131', '#1c7ed6', '#2f9e44', '#f08c00']; // 표 머리 칸 글자색 (비교 대상마다 다르게)

function esc(s) {
    return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

// **굵게**, [[red:…]], [[hl:…]] → 인라인 스타일
function inline(text) {
    return esc(text)
        .replace(/\*\*(.+?)\*\*/g, '<b>$1</b>')
        .replace(/\[\[red:(.+?)\]\]/g, `<span style="color:${RED};font-weight:bold">$1</span>`)
        .replace(/\[\[hl:(.+?)\]\]/g, `<span style="background-color:${HL};font-weight:bold">$1</span>`);
}

const P = 'margin:0 0 22px;font-size:16px;line-height:1.9;color:#333';

// 구글 뉴스 주소는 다른 곳으로 넘기는 우회 링크라, 네이버가 스팸으로 볼 수 있어 글에 걸지 않는다.
const isRedirect = (link) => /^https?:\/\/news\.google\.com\//.test(link || '');

function imageHtml(img) {
    if (!img) return '';
    if (img.gptPrompt) {
        return `<p style="${P};border:2px dashed #7c5cff;padding:14px;color:#7c5cff;text-align:center">🎨 그림 ${img.no} 자리${img.drawing ? ' — 그리는 중이에요…' : ''}${img.caption ? `<br><span style="font-size:13px">(${esc(img.caption)})</span>` : ''}</p>`;
    }
    if (!img.png) {
        return `<p style="${P};border:2px dashed ${RED};padding:14px;color:${RED}">📷 사진 ${img.no} 자리 — ${esc(img.missing || img.caption)}</p>`;
    }
    // 네이버는 붙여넣은 본문 속 데이터 사진(data:)은 올리지 않는다. 디스코드에 올린 사진 주소(img.url)가 있으면 그 주소로 걸어
    // [본문 복사] 한 번에 사진까지 들어가게 하고, 없으면 "사진 N 붙여넣기" 표시로 바꾼다 (copyPost).
    // 주소가 만료돼 안 보이면 data 사진으로 바꿔 보여 준다. [사진 N] 복사는 항상 data 사진을 쓴다.
    const data = `data:${img.mime || 'image/png'};base64,${img.png.toString('base64')}`;
    const src = img.url || data;
    return `<p class="${img.url ? 'photo-url' : 'photo'}" data-no="${img.no}" style="margin:0 0 6px;text-align:center"><img id="img${img.no}" src="${esc(src)}" data-src="${data}" onerror="this.onerror=null;this.parentNode.className='photo';this.src=this.dataset.src" alt="${esc(img.alt || img.caption)}" style="max-width:100%"></p>
<p style="margin:0 0 26px;text-align:center;font-size:13px;color:#999">${esc(img.caption)}</p>`;
}

function blockHtml(b, imagesByNo, posterLook) {
    switch (b.type) {
    case 'text':
        return `<p style="${P}">${inline(b.text)}</p>`;
    case 'heading':
        if (posterLook) return `<p style="margin:44px 0 20px;text-align:center;font-size:20px;font-weight:bold;line-height:1.6;color:#222">${inline(b.text)}</p>`;
        return `<p style="margin:40px 0 6px;font-size:30px;color:#bbb;line-height:1">❝</p>
<p style="margin:0 0 26px;font-size:20px;font-weight:bold;color:#222">${inline(b.text)}</p>`;
    case 'question':
        return `<p style="${P};color:${RED};font-style:italic;font-weight:bold">${inline(b.text)}</p>`;
    case 'table': {
        // 한 줄 카드형: 세로선 없이 줄마다 둥근 회색 막대. 줄 사이 틈은 흰 테두리로 만든다 (네이버가 둥근 모서리를 지워도 틈은 남게).
        const align = (i) => (i ? 'center' : 'left');
        const th = b.headers.map((h, i) => `<td style="padding:4px 14px;font-size:13px;font-weight:bold;color:${i ? TABLE_COLORS[(i - 1) % TABLE_COLORS.length] : '#999'};text-align:${align(i)}">${inline(h)}</td>`).join('');
        const last = b.headers.length - 1;
        const rows = b.rows.map((r) => `<tr>${r.map((c, i) => `<td style="background:#f6f7f9;padding:14px;border-top:8px solid #fff;text-align:${align(i)};${i ? 'color:#333' : 'font-weight:bold;color:#555'}${i === 0 ? ';border-radius:12px 0 0 12px' : i === last ? ';border-radius:0 12px 12px 0' : ''}">${inline(c)}</td>`).join('')}</tr>`).join('');
        return `<table style="width:100%;border-collapse:collapse;margin:0 0 26px;font-size:15px"><tr>${th}</tr>${rows}</table>`;
    }
    case 'news':
        return `<p style="${P};border:1px solid #ddd;border-radius:8px;padding:14px 16px;background:#fafafa">${isRedirect(b.link) ? `📰 <b>${esc(b.title)}</b>` : `🔗 <a href="${esc(b.link)}" style="color:#1c7ed6;font-weight:bold;text-decoration:none">${esc(b.title)}</a>`}<br><span style="font-size:13px;color:#999">${esc(b.source)}</span></p>`;
    case 'recap': {
        const groups = b.groups.map((g) => `<b>🔹 ${inline(g.title)}</b><br>${g.lines.map(inline).join('<br>')}`).join('<br><br>');
        return `<table style="width:100%;border-collapse:collapse;margin:44px 0 34px"><tr><td style="border:3px solid #d5d9de;padding:26px 14px;text-align:center;font-size:16px;line-height:2;color:#333"><b style="font-size:18px">📌 한눈에 보기</b><br><br>${groups}</td></tr></table>`;
    }
    default:
        return imageHtml(imagesByNo.get(b.imageNo));
    }
}

// 3줄 요약은 내용이 긴 유형에만 넣는다. Q&A·비교·체크리스트는 글 자체가 한눈에 보이고, 모든 글이 똑같이 시작하지 않게 한다.
const SUMMARY_STYLES = new Set(['정리형', '타임라인형']);

// 본문 HTML (네이버에 붙여 넣을 부분)
function articleHtml(post, images) {
    const byNo = new Map(images.map((i) => [i.no, i]));
    const parts = [imageHtml(byNo.get(1))];
    if (post.summary?.length && SUMMARY_STYLES.has(post.style)) {
        // 대표 이미지 바로 아래 3줄 요약: 심플한 카드형 (연한 바탕·얇은 테두리, 줄마다 작은 번호 배지)
        const [bg, accent] = THUMB_COLORS[post.category] || THUMB_COLORS.경제;
        const n = post.summary.length;
        const rows = post.summary.map((t, i) => {
            const pad = `padding:${i ? 6 : 4}px 0 ${i === n - 1 ? 18 : 6}px`;
            return `<tr><td style="width:40px;${pad} 22px;vertical-align:top"><span style="display:inline-block;width:24px;height:24px;line-height:24px;border-radius:6px;background:${bg};color:${accent};font-size:13px;font-weight:bold;text-align:center">${i + 1}</span></td><td style="${pad} 22px;padding-left:8px;font-size:15px;line-height:1.7;color:#444">${inline(t)}</td></tr>`;
        }).join('');
        parts.push(`<table style="width:100%;border-collapse:separate;margin:10px 0 32px;background:#f8fafc;border:1px solid #e3e8ef;border-radius:14px"><tr><td colspan="2" style="padding:18px 22px 10px;font-size:17px;font-weight:bold;color:#1e293b"><span style="color:${accent}">✨</span> 오늘 글, 3줄로 먼저 보기</td></tr>${rows}</table>`);
    }
    for (const b of post.blocks) parts.push(blockHtml(b, byNo, post.blocks.some((x) => x.type === 'poster')));
    if (post.closing?.length) {
        // 마무리: 위아래 가는 선 사이에 가운데 정렬 짧은 줄 + 댓글 부탁
        const C = 'margin:0 0 12px;text-align:center;font-size:16px;line-height:1.9;color:#333';
        parts.push(`<p style="margin:40px 0 28px;border-top:1px solid #ddd"></p>`);
        parts.push(...post.closing.map((t) => `<p style="${C}">${inline(t)}</p>`));
        parts.push(`<p style="${C};margin-top:22px;font-weight:bold">💬 댓글로 여러분 생각도 들려주세요</p>`);
        parts.push(`<p style="margin:28px 0 30px;border-top:1px solid #ddd"></p>`);
    }
    if (post.sources.length) {
        // 글마다 바깥 링크가 여러 개 붙지 않게 제목과 언론사만 적는다.
        const links = post.sources.slice(0, 5).map((s) => `${esc(s.title)} (${esc(s.source)})`).join('<br>');
        parts.push(`<p style="margin:30px 0 14px;font-size:13px;line-height:1.8;color:#888">참고 기사<br>${links}</p>`);
    }
    parts.push(`<p style="margin:0 0 22px;font-size:13px;color:#888">${esc(post.disclaimer)}</p>`);
    if (post.tags.length) parts.push(`<p style="margin:0;font-size:14px;color:#1c7ed6">${post.tags.map((t) => `#${esc(t)}`).join(' ')}</p>`);
    return parts.join('\n');
}

// 본문 밖(복사되지 않는 곳)에 ChatGPT 그림 요청문을 모아 둔다.
function gptPromptsHtml(images) {
    const list = images.filter((i) => i.gptPrompt);
    if (!list.length) return '';
    // 2장 이상이면 한 번에 붙여 넣을 묶음 요청문을 맨 위에 둔다.
    const all = list.length > 1 ? `<div style="margin-top:12px;padding:12px;background:#f3f0ff;border-radius:8px">
  <b>🎨 그림 ${list.map((i) => i.no).join('·')} 한 번에</b> <button onclick="copyText(document.getElementById('gptAll').innerText,this)" style="background:#7c5cff;color:#fff;border:0;padding:5px 12px;font-weight:bold;cursor:pointer">전체 요청문 복사</button>
  <span style="color:#868e96;font-size:13px">ChatGPT에 한 번만 붙여 넣으면 차례로 그려요. 다 그려지면 그림들을 한꺼번에 초안 카드에 답장으로 보내 주세요.</span>
  <pre id="gptAll" style="white-space:pre-wrap;background:#fff;border:1px solid #ddd;padding:10px;margin:6px 0 0;font-family:inherit;font-size:14px">${esc(gptPromptAll(list))}</pre>
</div>
<div style="margin-top:10px;color:#868e96;font-size:13px">한 장씩 따로 그리려면 아래 요청문을 쓰세요.</div>` : '';
    const items = all + list.map((i) => `<div style="margin-top:12px">
  <b>🎨 그림 ${i.no}</b> <button onclick="copyText(document.getElementById('gpt${i.no}').innerText,this)">요청문 복사</button>
  <pre id="gpt${i.no}" style="white-space:pre-wrap;background:#f8f7ff;border:1px solid #ddd;padding:10px;margin:6px 0 0;font-family:inherit;font-size:14px">${esc(i.gptPrompt)}</pre>
</div>`).join('');
    return `<div style="max-width:760px;margin:24px auto 0;background:#fff;padding:20px 28px;border:2px solid #7c5cff">
  <b style="color:#7c5cff">ChatGPT로 그릴 그림</b> <span style="color:#868e96;font-size:13px">요청문을 ChatGPT에 붙여 넣어 그린 뒤, 디스코드 초안 카드에 답장으로 첨부해 주세요. 그림을 넣은 HTML을 다시 보내 드려요. (이 상자는 본문 복사에 포함되지 않아요)</span>
  ${items}
</div>`;
}

// 위쪽 고정 막대의 [사진 N] 버튼: 누르면 그 사진이 클립보드에 복사돼 네이버에 Ctrl+V로 붙여 넣을 수 있다.
function photoButtonsHtml(images) {
    const list = images.filter((i) => i.png);
    if (!list.length) return '';
    return `<div style="margin-top:8px">사진 복사: ${list.map((i) => `<button onclick="copyImage(${i.no},this)" style="margin-left:4px;background:#7c5cff;color:#fff;border:0;padding:4px 10px;cursor:pointer">사진 ${i.no}</button>`).join('')}
  <span style="margin-left:10px;color:#adb5bd">사진이 빠졌거나 "📷 사진 N" 표시가 있으면 그 자리에 Ctrl+V</span></div>`;
}

// 그림을 그리는 동안 보여 줄 안내. 5초마다 이 주소를 다시 읽어, 그림이 들어간 새 초안이 저장되면 저절로 새로고침한다.
// (디스코드에 첨부된 파일로 열었을 때는 다시 읽을 주소가 없어 안내만 보인다)
function drawingHtml() {
    return `<div id="drawing" style="max-width:760px;margin:24px auto 0;background:#f3f0ff;padding:16px 28px;border:2px solid #7c5cff;box-sizing:content-box;color:#5f3dc4;font-size:15px;line-height:1.7">
  <b>🎨 그림을 그리는 중이에요</b> (한 장에 1분쯤)<br>다 그리면 이 페이지가 저절로 새로고침돼요. 네이버에는 그다음에 넣어 주세요.
</div>
<script>
if(location.protocol==='http:')setInterval(function(){
  fetch(location.href,{cache:'no-store'}).then(function(r){return r.ok?r.text():''}).then(function(t){
    if(t.trim().endsWith('</html>')&&t.indexOf('<div id="drawing"')<0)location.reload();
  }).catch(function(){});
},5000);
</script>`;
}

// drawing: 이디스가 빈 그림 자리를 그리는 중이면 true
function postToHtml(post, allImages, { drawing = false } = {}) {
    const images = allImages.map((i) => (drawing && i.gptPrompt ? { ...i, drawing } : i));
    return `<!DOCTYPE html>
<html lang="ko"><head><meta charset="utf-8"><title>${esc(post.title)}</title></head>
<body style="margin:0;background:#f1f3f5;font-family:'Malgun Gothic',sans-serif">
<div style="position:sticky;top:0;background:#212529;color:#fff;padding:12px 20px;font-size:14px;z-index:1">
  <b>제목</b>: <span id="title">${esc(post.title)}</span>
  <button onclick="copyText(document.getElementById('title').innerText,this)" style="margin-left:8px">제목 복사</button>
  <button onclick="copyPost(this)" style="margin-left:8px;background:#03c75a;color:#fff;border:0;padding:6px 14px;font-weight:bold;cursor:pointer">본문 복사</button>
  <span style="margin-left:10px;color:#adb5bd">네이버 편집기 본문에 붙여넣기(Ctrl+V)</span>
  ${photoButtonsHtml(images)}
</div>
<div style="max-width:760px;margin:24px auto 0;background:#fff;padding:20px 28px;border:2px solid #03c75a">
  <div style="font-size:13px;color:#03c75a;font-weight:bold">제목 — 네이버 제목 칸에 붙여 넣어 주세요</div>
  <div style="margin-top:8px;font-size:24px;font-weight:bold;color:#222">${esc(post.title)}</div>
  <button onclick="copyText(document.getElementById('title').innerText,this)" style="margin-top:10px;background:#03c75a;color:#fff;border:0;padding:6px 14px;font-weight:bold;cursor:pointer">제목 복사</button>
  ${post.tags.length ? `<div style="margin-top:16px;font-size:13px;color:#03c75a;font-weight:bold">태그 — 네이버 태그 칸에 붙여 넣어 주세요</div>
  <div id="tags" style="margin-top:6px;font-size:15px;color:#1c7ed6">${post.tags.map((t) => `#${esc(t)}`).join(' ')}</div>
  <button onclick="copyText(document.getElementById('tags').innerText,this)" style="margin-top:8px;background:#1c7ed6;color:#fff;border:0;padding:6px 14px;font-weight:bold;cursor:pointer">태그 복사</button>` : ''}
</div>
${drawing ? drawingHtml() : gptPromptsHtml(images)}
<div id="post" style="max-width:760px;margin:24px auto;background:#fff;padding:40px 48px">
${articleHtml(post, images)}
</div>
<script>
function done(btn){var t=btn.innerText;btn.innerText='복사됨 ✓';setTimeout(function(){btn.innerText=t},1500)}
function copyText(text,btn){navigator.clipboard.writeText(text).then(function(){done(btn)})}
function copyPost(btn){
  // 사진은 붙여넣기로 올라가지 않으니 "사진 N 붙여넣기" 표시로 바꾼 사본을 복사한다.
  var el=document.getElementById('post').cloneNode(true);
  el.querySelectorAll('.photo').forEach(function(p){
    var m=document.createElement('p');m.style.cssText='margin:0 0 6px;text-align:center;color:#7c5cff;font-weight:bold';
    m.textContent='📷 사진 '+p.getAttribute('data-no')+' 붙여넣기';p.replaceWith(m);
  });
  // 주소로 건 사진에 숨겨 둔 원본 데이터(data-src)는 빼고 복사한다 (네이버 붙여넣기 5MB 제한).
  el.querySelectorAll('img').forEach(function(i){i.removeAttribute('data-src');i.removeAttribute('onerror');});
  el.style.position='fixed';el.style.left='-9999px';document.body.appendChild(el);
  var r=document.createRange();r.selectNodeContents(el);
  var s=window.getSelection();s.removeAllRanges();s.addRange(r);document.execCommand('copy');s.removeAllRanges();el.remove();done(btn);
}
function copyImage(no,btn){
  // 클립보드는 PNG만 받으므로 webp·jpg 그림도 캔버스로 PNG로 바꿔서 복사한다.
  var img=new Image();img.src=document.getElementById('img'+no).dataset.src;
  new Promise(function(ok,fail){img.onload=ok;img.onerror=function(){fail(new Error('사진을 읽지 못했어요'))}})
    .then(function(){var c=document.createElement('canvas');c.width=img.naturalWidth;c.height=img.naturalHeight;
      c.getContext('2d').drawImage(img,0,0);return new Promise(function(ok){c.toBlob(ok,'image/png')})})
    .then(function(b){return navigator.clipboard.write([new ClipboardItem({'image/png':b})])})
    .then(function(){done(btn)}).catch(function(e){alert('사진을 복사하지 못했어요: '+e.message+'\\n아래 본문의 사진에서 오른쪽 클릭 → 이미지 복사로 복사해 주세요.')});
}
</script>
</body></html>`;
}

module.exports = { postToHtml };
