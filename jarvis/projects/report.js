// 진단 보고서 화면. 앞부분은 처음 온 사람이 파악하는 데 필요한 것, 뒷부분은 문제 목록이다.
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const lines = (s) => esc(s).replace(/\n/g, '<br>');
const GROUPS = [['높음', '🔴 급함', 'r'], ['보통', '🟡 이번 주', 'y'], ['낮음', '⚪ 천천히', 'g']];

const CSS = `*{box-sizing:border-box}body{margin:0;background:#eef1f5;color:#1f2733;font:16px/1.7 "Pretendard","Malgun Gothic",sans-serif;word-break:keep-all;overflow-wrap:anywhere}
main{max-width:880px;margin:0 auto;padding:36px 20px 80px}h1{font-size:30px;margin:0 0 4px;line-height:1.35}h2{font-size:21px;margin:46px 0 12px}h3{margin:6px 0;font-size:18px;line-height:1.45}p{margin:6px 0}.s{color:#657184;font-size:14px}
.c{background:#fff;border-radius:12px;padding:20px 22px;margin:12px 0}.big{font-size:18px}.chip{display:inline-block;background:#e0e7f1;border-radius:20px;padding:3px 12px;margin:4px 6px 0 0;font-size:14px}
.sum{display:grid;grid-template-columns:repeat(3,1fr);gap:12px;margin:18px 0}.sum a{background:#fff;border-radius:12px;padding:14px 16px;color:inherit;text-decoration:none;font-size:14px}.sum b{display:block;font-size:26px;line-height:1.3}
.tag{font-size:13px;font-weight:700;border-radius:20px;padding:3px 11px}.r{background:#ffe3e3;color:#b42318}.y{background:#fff1c9;color:#805400}.g{background:#e4e9f0;color:#46536a}.ok{background:#dcf5e5;color:#1b7a43}.v{font-size:13px;font-weight:700;margin-left:8px;color:#1b7a43}.v.q{color:#805400}
code{background:#eef2f7;border-radius:5px;padding:2px 7px;font:13px/1.7 Consolas,monospace;color:#3a475c}.do{border-top:1px solid #e8ecf1;margin-top:12px;padding-top:12px}
table{width:100%;border-collapse:collapse;background:#fff;border-radius:12px;overflow:hidden}td{padding:11px 16px;border-bottom:1px solid #edf0f4;font-size:15px;vertical-align:top}td:first-child{width:38%}ol,ul{margin:0;padding-left:22px}li{margin:5px 0}
@media(max-width:560px){.sum{grid-template-columns:1fr}td{display:block;width:auto!important;padding:8px 14px}td:first-child{border:0;padding-bottom:0}}`;

const page = (title, body) => `<!doctype html><html lang="ko"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(title)}</title><style>${CSS}</style></head><body><main>${body}</main></body></html>`;
const section = (title, body) => (body ? `<h2>${title}</h2>${body}` : '');
const table = (rows) => (rows.length ? `<table>${rows.map(([a, b]) => `<tr><td><code>${esc(a)}</code></td><td>${esc(b)}</td></tr>`).join('')}</table>` : '');
const bullets = (items, tag = 'ul') => (items.length ? `<div class="c"><${tag}>${items.map((i) => `<li>${esc(i)}</li>`).join('')}</${tag}></div>` : '');

function itemHtml(i, cls) {
    const where = i.file ? `<code>${esc(i.file)}:${i.line}</code><br><code>${esc(i.quote)}</code>` : `<code>${lines(i.where)}</code>`;
    const verdict = i.verdict === '맞음' ? '<span class="v">✔ 다시 확인함</span>' : '<span class="v q">? 확인 필요</span>';
    return `<div class="c"><span class="tag ${cls}">${esc(i.area)}</span>${verdict}<h3>${esc(i.title)}</h3><p>${esc(i.why)}</p><p>${where}</p>${i.note ? `<p class="s">확인한 내용: ${esc(i.note)}</p>` : ''}<p class="do"><b>할 일</b> ${esc(i.todo)}</p></div>`;
}

function fixedHtml(i) {
    const day = new Date(i.fixedAt).toLocaleDateString('ko-KR', { timeZone: 'Asia/Seoul', dateStyle: 'medium' });
    return `<div class="c"><span class="tag ok">${esc(day)} 확인</span><h3><s>${esc(i.title)}</s></h3><p>${esc(i.fixedNote)}</p><p><code>${i.file ? `${esc(i.file)}:${i.line}` : lines(i.where)}</code></p></div>`;
}

function reportHtml({ name, path, at, overview: o, items, facts, skipped, fixed = [] }) {
    const h = facts.history;
    const count = (level) => items.filter((i) => i.level === level).length;
    const when = new Date(at).toLocaleString('ko-KR', { timeZone: 'Asia/Seoul', dateStyle: 'long', timeStyle: 'short' });
    return page(`${name} 보고서`, `<h1>${esc(name)}</h1><p class="s">${esc(when)} · ${esc(path)} · 파일 ${facts.files}개 · 코드 ${facts.codeLines.toLocaleString()}줄${h ? ` · 커밋 ${h.commits}개 (마지막 ${esc(h.lastDate)})` : ''}</p>
<div class="c big">${esc(o.what)}<div>${o.stack.map((s) => `<span class="chip">${esc(s)}</span>`).join('')}</div></div>
<div class="sum">${GROUPS.map(([level, label], n) => `<a href="#g${n}">${label}<b>${count(level)}개</b></a>`).join('')}</div>
${skipped.length ? `<p class="s">⚠️ 이번에 못 한 것: ${esc(skipped.join(', '))}</p>` : ''}
${section('🚀 켜는 방법', table(o.run.map((r) => [r.cmd, r.note])))}
${section('🔑 켜기 전에 필요한 것', bullets(o.needs))}
${section('📖 여기부터 읽으세요', table(o.startHere.map((s) => [s.path, s.why])))}
${section('🗂 폴더별로 하는 일', table(o.structure.map((s) => [s.path, s.role])))}
${section('🔄 요청 하나가 처리되는 순서', bullets(o.flow, 'ol'))}
${section('🔌 연결된 곳', bullets(o.outside))}
${section('🔥 최근 3개월 동안 많이 바뀐 파일', table((h?.hot || []).map((f) => [f.file, `${f.n}번 바뀜`])))}
${section('👥 최근 1년 동안 작업한 사람', bullets((h?.people || []).map((p) => `${p.name} (커밋 ${p.n}개)`)))}
${section('🙋 팀에 물어볼 것', bullets(o.ask))}
${GROUPS.map(([level, label, cls], n) => {
        const mine = items.filter((i) => i.level === level);
        return mine.length ? `<h2 id="g${n}">${label}</h2>${mine.map((i) => itemHtml(i, cls)).join('')}` : '';
    }).join('')}
${section('✅ 고친 것', fixed.map(fixedHtml).reverse().join(''))}
<p class="s" style="margin-top:36px">AI가 코드를 읽고 쓴 보고서예요. 틀릴 수 있으니 고치기 전에 해당 코드를 확인해 주세요. 비밀 파일은 AI에게 보내지 않았고, 코드에서 찾은 비밀번호·키 값은 가렸어요.</p>`);
}

module.exports = { reportHtml, page, esc };
