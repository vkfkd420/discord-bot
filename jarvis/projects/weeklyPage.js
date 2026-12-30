// 노션 업무일지 페이지의 짜임새. 페이지의 다른 글과 사람이 고친 글은 덮어쓰지 않는다.
//   안내 글
//   📅 2027년 1월 한눈에 (표: 주마다 한 줄)
//   1월 2주 …       이번 주. 큰 제목(heading_1)부터 구분선까지
//   ▶ 1월 1주 …     같은 달의 지난 주. 접어 둔다
//   2026년 12월     달이 바뀌면 만드는 월별 페이지. 프로젝트별로 모으고, 주별 원문도 접어서 옮긴다
// 옮길 때는 새로 적은 것을 확인한 뒤에만 원래 것을 지운다.
const { block, bold, call, childrenOf, copyOf, insert, pageId, plain, remove, rich, row, table, textOf, withKids } = require('./notion');

const GUIDE = '🗓️ 주간 업무 정리 · 새로운 주가 맨 위에 와요';
const WEEK = /^(\d+)월 \d주 \(\d+\/\d+~\d+\/\d+\)$/;
const MONTH = /^📅 (\d+)년 (\d+)월 한눈에$/;
const DETAIL = '자세한 내용';

const monthOf = (title) => Number(WEEK.exec(title)[1]);
const weekName = (title) => /\d주/.exec(title)[0];

// 페이지에 있는 주들 (위에서부터). 펼친 주는 제목부터 구분선까지, 접은 주는 블록 하나다.
function weeksIn(page) {
    const list = [];
    let open = null;
    for (const b of page) {
        if (b.type === 'heading_1') {
            open = WEEK.test(textOf(b)) ? { title: textOf(b), blocks: [], folded: false, ended: false } : null;
            if (open) list.push(open);
        } else if (b.type === 'heading_3' && b.heading_3.is_toggleable && WEEK.test(textOf(b))) {
            list.push({ title: textOf(b), blocks: [b], folded: true, ended: true });
        }
        if (!open) continue;
        open.blocks.push(b);
        if (b.type === 'divider') {
            open.ended = true;
            open = null;
        }
    }
    return list;
}

// 달마다의 한눈 표: { year, month, heading, table }
const monthsIn = (page) => page.flatMap((b, i) => {
    const [, year, month] = (b.type === 'heading_2' && MONTH.exec(textOf(b))) || [];
    return year && page[i + 1]?.type === 'table' ? [{ year: Number(year), month: Number(month), heading: b, table: page[i + 1] }] : [];
});

const fold = (title, copies) => block('heading_3', title, { is_toggleable: true, children: copies });

// 접어 둘 내용. 펼친 주는 제목과 구분선을 뺀다.
async function insideOf(week) {
    const [first, ...rest] = await withKids(week.blocks);
    return week.folded ? first.kids : rest.filter((b) => b.type !== 'divider');
}

// 이번 주를 적는다. week: { title, year, blocks, row: [한 일, 남은 것] }
async function writeWeek(week, me) {
    const parent = pageId();
    const page = await childrenOf(parent);
    const url = (await call('GET', `/pages/${parent}`)).url;
    const link = (b) => `${url}#${b.id.replace(/-/g, '')}`;
    const human = (list) => list.some((b) => b.last_edited_by?.id !== me || human(b.kids || []));
    const old = weeksIn(page).filter((w) => w.title === week.title);
    // 표의 칸과 접어 둔 글 안쪽을 고친 것도 본다 (안쪽을 고쳐도 바깥 블록의 고친 사람은 그대로다)
    for (const w of old) if (human(await withKids(w.blocks))) return { url: link(w.blocks[0]), kept: true };

    const guide = page.find((b) => textOf(b) === GUIDE) || (await insert(parent, [block('paragraph', rich(GUIDE, 'gray'))]))[0];
    const cells = [bold(week.title.replace(' (', '\n').replace(')', '')), ...week.row];
    let month = monthsIn(page).find((m) => m.year === week.year && m.month === monthOf(week.title));
    if (!month) {
        const [heading, made] = await insert(parent, [block('heading_2', `📅 ${week.year}년 ${monthOf(week.title)}월 한눈에`), table([['주', '한 일', '남은 것'], cells])], guide.id);
        month = { heading, table: made };
    } else {
        const rows = await childrenOf(month.table.id);
        const mine = rows.find((r) => plain(r.table_row.cells[0]) === plain(cells[0].map((t) => ({ plain_text: t.text.content }))));
        if (!mine) await insert(month.table.id, [row(cells)], rows[0].id);
        else if (mine.last_edited_by?.id === me) await call('PATCH', `/blocks/${mine.id}`, { table_row: row(cells).table_row });
    }
    const made = await insert(parent, [block('heading_1', week.title), ...week.blocks, block('divider')], month.table.id);
    await remove(old.flatMap((w) => w.blocks)); // 새것을 적은 뒤에 예전 초안을 지운다
    return { url: link(made[0]), kept: false };
}

// 같은 달의 지난 주를 이번 주 아래에 접어 둔다. 접지 못한 주의 제목을 돌려준다.
async function foldPast(title) {
    const parent = pageId();
    const weeks = weeksIn(await childrenOf(parent));
    const end = weeks.find((w) => w.title === title)?.blocks.at(-1);
    const failed = [];
    if (end?.type !== 'divider') return failed;
    for (const w of weeks.filter((x) => !x.folded && x.title !== title && monthOf(x.title) === monthOf(title)).reverse()) {
        try {
            if (!w.ended) throw new Error('끝을 나타내는 구분선이 없어요'); // 다른 글까지 옮기지 않게
            const inside = await insideOf(w);
            const [made] = await insert(parent, [fold(w.title, inside.map((b) => copyOf(b, 1)))], end.id);
            if ((await childrenOf(made.id)).length !== inside.length) throw new Error('옮긴 글이 원래와 달라요');
            await remove(w.blocks);
        } catch (err) {
            console.error(`[주간 정리] ${w.title} 접기 실패:`, err.message);
            failed.push(w.title);
        }
    }
    return failed;
}

// 주별 글에서 프로젝트마다 한 일을 모은다 (사람이 고친 글 그대로): Map(프로젝트 → { works, details })
function byProject(weeks) {
    const projects = new Map();
    const of = (name) => projects.get(name) || projects.set(name, { works: [], details: [] }).get(name);
    for (const { title, inside } of weeks) {
        const names = new Map(); // 일 이름 → 프로젝트들
        for (const r of inside.find((b) => b.type === 'table')?.kids.slice(1) || []) {
            const [work, , where] = r.table_row.cells.map((c) => plain(c).trim());
            if (!work) continue;
            const list = (where || '').split(',').map((s) => s.trim()).filter(Boolean);
            names.set(work.replace(/^(✅|🔄|↩️?)\s/, ''), list);
            for (const name of list.length ? list : ['기타']) of(name).works.push(`${work} (${weekName(title)})`);
        }
        const from = inside.findIndex((b) => textOf(b) === DETAIL);
        for (const work of from < 0 ? [] : inside.slice(from + 1).filter((b) => b.type === 'toggle')) {
            const list = [...names].find(([name]) => textOf(work).startsWith(name))?.[1] || [];
            for (const b of work.kids.filter((k) => k.type === 'bulleted_list_item')) {
                const [, text, tag] = /^(.*?)(?: · ([^·]+))?$/s.exec(textOf(b));
                const tagged = (tag || '').split(',').map((s) => s.trim()).filter((s) => list.includes(s));
                const what = tagged.length ? text : textOf(b);
                for (const name of tagged.length ? tagged : list.length === 1 ? list : ['여러 프로젝트']) of(name).details.push(`${what} (${weekName(title)})`);
            }
        }
    }
    return projects;
}

function monthBlocks(weeks, overview) {
    const projects = [...byProject(weeks)];
    const main = projects.filter(([, p]) => p.works.length);
    return [
        ...(main.length ? [block('heading_2', '프로젝트별 한 일'), table([['프로젝트', '한 일'], ...main.map(([name, p]) => [bold(name), p.works.join('\n')])])] : []),
        ...projects.filter(([, p]) => p.details.length).map(([name, p]) => block('heading_3', `${name} 자세히`, { is_toggleable: true, children: p.details.slice(0, 100).map((d) => block('bulleted_list_item', d)) })),
        block('heading_2', '주별 정리'),
        ...(overview ? [copyOf(overview)] : []),
        ...weeks.filter((w) => w.copies).map((w) => fold(w.title, w.copies)),
    ];
}

// 지난달들을 월별 페이지로 옮긴다: { moved: ['2026년 12월'], failed: [옮기지 못하고 그대로 둔 주] }
async function archiveMonths({ title, year }) {
    const parent = pageId();
    const page = await childrenOf(parent);
    const now = monthOf(title);
    const past = weeksIn(page).filter((w) => monthOf(w.title) !== now);
    const result = { moved: [], failed: [] };
    for (const month of new Set(past.map((w) => monthOf(w.title)))) {
        const name = `${month > now ? year - 1 : year}년 ${month}월`;
        const folder = page.find((b) => b.type === 'child_page' && b.child_page.title === name);
        const weeks = past.filter((w) => monthOf(w.title) === month).reverse(); // 1주부터
        let made = null;
        try {
            for (const w of weeks) {
                w.inside = await insideOf(w);
                try {
                    if (!w.ended) throw new Error('끝을 나타내는 구분선이 없어요');
                    w.copies = w.inside.map((b) => copyOf(b, 1));
                } catch (err) { // 이미지처럼 옮길 수 없는 것이 있는 주는 그대로 둔다. 프로젝트별 정리에는 넣는다
                    console.error(`[주간 정리] ${w.title} 옮기기 실패:`, err.message);
                }
            }
            const ready = weeks.filter((w) => w.copies);
            if (folder && !ready.length) continue; // 지난번에 이미 알렸다
            const overview = folder ? null : monthsIn(page).find((m) => `${m.year}년 ${m.month}월` === name);
            const blocks = folder ? ready.map((w) => fold(w.title, w.copies)) : monthBlocks(weeks, overview && (await withKids([overview.table]))[0]);
            if (!folder) made = await call('POST', '/pages', { parent: { page_id: parent }, icon: { type: 'emoji', emoji: '📁' }, properties: { title: { title: rich(name) } } });
            await insert((folder || made).id, blocks);
            const written = weeksIn(await childrenOf((folder || made).id));
            for (const w of ready) {
                const copy = written.filter((x) => x.title === w.title).at(-1);
                if (!copy || (await childrenOf(copy.blocks[0].id)).length !== w.inside.length) throw new Error(`${w.title}을 옮긴 글이 원래와 달라요`);
            }
            made = null; // 여기부터는 되돌리지 않는다
            await remove([...ready.flatMap((w) => w.blocks), ...(overview ? [overview.heading, overview.table] : [])]);
            result.moved.push(name);
            result.failed.push(...weeks.filter((w) => !w.copies).map((w) => w.title));
        } catch (err) {
            console.error(`[주간 정리] ${name} 정리 실패:`, err.message);
            if (made) await call('PATCH', `/pages/${made.id}`, { archived: true }).catch(() => {}); // 만들다 만 페이지는 치우고 다음 주에 다시 한다
            result.failed.push(name);
        }
    }
    return result;
}

// 이번 주를 적고, 지난 주는 접고, 지난달은 월별 페이지로 옮긴다: { url, kept, moved, failed }
async function saveWeek(week) {
    const saved = await writeWeek(week, (await call('GET', '/users/me')).id);
    const tidy = async (work, empty) => work().catch((err) => {
        console.error('[주간 정리] 지난 정리를 옮기지 못함:', err.message);
        return empty;
    });
    const left = await tidy(() => foldPast(week.title), ['지난 주']);
    const { moved, failed } = await tidy(() => archiveMonths(week), { moved: [], failed: ['지난달'] });
    return { ...saved, moved, failed: [...left, ...failed] };
}

module.exports = { DETAIL, saveWeek };
