// 노션 API로 페이지의 블록을 읽고 쓴다. 연결을 허락한 페이지(NOTION_WEEKLY_PAGE)와 그 아래만 볼 수 있다.
const API = process.env.NOTION_API_BASE || 'https://api.notion.com/v1';
const MAX_BLOCKS = 100; // 노션이 한 번에 받는 수

const enabled = () => Boolean(process.env.NOTION_TOKEN && process.env.NOTION_WEEKLY_PAGE);

function pageId() {
    const last = String(process.env.NOTION_WEEKLY_PAGE).split(/[?#]/)[0].replace(/-/g, '');
    const id = /([0-9a-f]{32})\/?$/i.exec(last)?.[1];
    if (!id) throw new Error('.env의 NOTION_WEEKLY_PAGE가 노션 페이지 주소가 아니에요.');
    return id;
}

const HELP = {
    401: '노션 키가 맞지 않아요. .env의 NOTION_TOKEN을 확인해 주세요.',
    403: '노션 연결에 권한이 모자라요. 콘텐츠 읽기·입력·업데이트를 켜 주세요.',
    404: '노션 페이지를 찾지 못했어요. 그 페이지의 ··· → 연결에서 프라이데이를 추가해 주세요.',
};

async function call(method, path, body, tries = 3) {
    const res = await fetch(`${API}${path}`, {
        method,
        headers: { Authorization: `Bearer ${process.env.NOTION_TOKEN}`, 'Notion-Version': '2022-06-28', 'Content-Type': 'application/json' },
        body: body && JSON.stringify(body),
        signal: AbortSignal.timeout(30000),
    });
    if (res.ok) return res.json();
    if (res.status === 429 && tries > 1) { // 너무 빨리 부르면 노션이 잠깐 막는다
        await new Promise((resolve) => setTimeout(resolve, (Number(res.headers.get('retry-after')) || 1) * 1000));
        return call(method, path, body, tries - 1);
    }
    const { message } = await res.json().catch(() => ({}));
    throw new Error(HELP[res.status] || `노션 오류 (${res.status}): ${String(message || '').slice(0, 200)}`);
}

// ---- 적을 블록 만들기 ----
const rich = (s, color) => (s ? [{ type: 'text', text: { content: String(s).slice(0, 1900) }, ...(color && { annotations: { color } }) }] : []);
const bold = (s) => rich(s).map((t) => ({ ...t, annotations: { bold: true } }));
const toRich = (v) => (Array.isArray(v) ? v : rich(v));
const block = (type, text, more) => ({ object: 'block', type, [type]: type === 'divider' ? {} : { rich_text: toRich(text), ...more } });
const row = (cells) => ({ object: 'block', type: 'table_row', table_row: { cells: cells.map(toRich) } });
// rows: 첫 줄은 제목. 칸은 글이나 rich의 결과
const table = (rows) => ({ object: 'block', type: 'table', table: { table_width: rows[0].length, has_column_header: true, children: rows.map(row) } });

// ---- 읽기 ----
const plain = (list) => (list || []).map((t) => t.plain_text).join('');
const textOf = (b) => plain(b[b.type]?.rich_text);

async function childrenOf(parent) {
    const list = [];
    let cursor = '';
    do {
        const page = await call('GET', `/blocks/${parent}/children?page_size=100${cursor && `&start_cursor=${cursor}`}`);
        list.push(...page.results);
        cursor = page.has_more ? page.next_cursor : '';
    } while (cursor);
    return list;
}

// 안쪽 블록까지 읽어 kids에 붙인다.
async function withKids(blocks) {
    const list = [];
    for (const b of blocks) list.push({ ...b, kids: b.has_children && b.type !== 'child_page' ? await withKids(await childrenOf(b.id)) : [] });
    return list;
}

const COPY = { // 옮길 수 있는 블록과 같이 옮길 설정
    paragraph: ['color'], heading_1: ['color'], heading_2: ['color'], heading_3: ['color', 'is_toggleable'], quote: ['color'], toggle: ['color'], callout: ['color'],
    bulleted_list_item: ['color'], numbered_list_item: ['color'], to_do: ['checked', 'color'], code: ['language'], divider: [],
    table: ['table_width', 'has_column_header', 'has_row_header'], table_row: [],
};
const copyRich = (list) => list.map((t) => {
    if (t.type !== 'text') throw new Error('글 속에 옮길 수 없는 것이 있어요 (멘션·수식)');
    return { type: 'text', text: { content: t.text.content, link: t.text.link }, annotations: t.annotations };
});

// withKids로 읽은 블록을 새로 적을 수 있는 모양으로 바꾼다. 옮길 수 없는 것(이미지 등)이 있으면 오류를 낸다.
// depth: 새로 적을 곳에서 몇 번째 안쪽인지 (노션은 한 번에 두 번째 안쪽까지만 받는다)
function copyOf(b, depth = 0) {
    if (!COPY[b.type]) throw new Error(`옮길 수 없는 블록이 있어요 (${b.type})`);
    if (depth > 2 || b.kids.length > MAX_BLOCKS) throw new Error('너무 깊거나 긴 글이 있어요');
    const old = b[b.type];
    const made = Object.fromEntries(COPY[b.type].filter((k) => old[k] !== undefined).map((k) => [k, old[k]]));
    if (old.rich_text) made.rich_text = copyRich(old.rich_text);
    if (old.cells) made.cells = old.cells.map(copyRich);
    if (old.icon?.type === 'emoji') made.icon = { type: 'emoji', emoji: old.icon.emoji };
    if (b.kids.length) made.children = b.kids.map((k) => copyOf(k, depth + 1));
    return { object: 'block', type: b.type, [b.type]: made };
}

// ---- 쓰기 ----
// after 블록 바로 아래에 차례로 넣는다. after가 없으면 끝. 넣은 블록들을 돌려준다.
async function insert(parent, children, after) {
    const made = [];
    for (let i = 0; i < children.length; i += MAX_BLOCKS) {
        const last = made.at(-1)?.id || after;
        const part = children.slice(i, i + MAX_BLOCKS);
        const { results } = await call('PATCH', `/blocks/${parent}/children`, { children: part, ...(last && { after: last }) });
        made.push(...results.slice(0, part.length));
    }
    return made;
}

// 노션 휴지통으로 보낸다.
async function remove(blocks) {
    for (const b of blocks) await call('DELETE', `/blocks/${b.id}`);
}

module.exports = { block, bold, call, childrenOf, copyOf, enabled, insert, pageId, plain, remove, rich, row, table, textOf, withKids };
