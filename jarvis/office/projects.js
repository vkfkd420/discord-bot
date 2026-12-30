// 사무실 화면의 1.5층 벽과 목록에 보여 줄 연결된 프로젝트. 화면에서 플러그를 뽑으면 대기(paused)로 바꾼다.
const path = require('path');
const office = require('./status');
const discover = require('../projects/discover');
const store = require('../projects/store');
const watch = require('../projects/watch');

const REPORT_BASE = `http://127.0.0.1:${Number(process.env.PROJECT_PORT) || 3940}`;
const counts = new Map(); // id → { at, line }. 보고서는 새로 나왔을 때만 다시 읽는다

function countLine(project) {
    const at = `${project.reportAt} ${project.fixedAt}`; // 고친 문제를 옮겼을 때도 다시 센다
    if (counts.get(project.id)?.at !== at) {
        const items = store.loadReport(project.id)?.items || [];
        const n = (level) => items.filter((i) => i.level === level).length;
        counts.set(project.id, { at, line: `급함 ${n('높음')} · 이번 주 ${n('보통')} · 천천히 ${n('낮음')}` });
    }
    return counts.get(project.id).line;
}

// light: off(플러그를 뽑아 대기 중) | busy(파악 중) | bad(서버가 멈췄거나 파악 실패) | ok
// list: 연결한 것, found: 벽에 걸기만 한 것 (연결 전)
function data() {
    const every = store.load();
    const list = every.filter((p) => !p.hidden);
    const waiting = list.filter((p) => p.state === 'new' && !p.paused);
    const used = new Set(every.map((p) => discover.keyOf(p.path)));
    return {
        home: REPORT_BASE,
        found: store.loadBoard().map((dir) => ({ key: discover.keyOf(dir), name: path.basename(dir), group: discover.groupOf(dir) })).filter((f) => !used.has(f.key))
            .map((f) => ({ ...f, id: f.key, on: false, light: 'free', line: '연결 안 함', url: null })),
        list: list.map((p) => {
            const key = discover.keyOf(p.path);
            const [light, line] = p.paused && p.state !== 'running' ? ['off', '플러그를 뽑아서 대기 중']
                : p.state === 'new' ? ['busy', waiting.indexOf(p) > 0 ? `파악을 기다리는 중 (앞에 ${waiting.indexOf(p)}개)` : '파악을 기다리는 중']
                : p.state === 'running' ? ['busy', '파악하는 중']
                    : watch.isDown(p) ? ['bad', '서버가 응답하지 않아요']
                        : p.state === 'error' ? ['bad', '파악하지 못했어요']
                            : ['ok', countLine(p)];
            return { id: p.id, key, group: discover.groupOf(p.path), name: p.name, on: !p.paused, light, line, url: p.reportAt ? `${REPORT_BASE}/${p.id}` : null };
        }),
    };
}

// 플러그를 뽑으면 파악과 감시를 쉬고, 꽂으면 다시 시작한다. 보고서와 연결은 그대로 둔다.
function plug(id, on) {
    const old = store.load().find((p) => p.id === id);
    if (!old) { // 처음 꽂는 프로젝트. 벽에 걸어 둔 폴더만 연결한다
        const dir = on && store.loadBoard().find((f) => discover.keyOf(f) === id);
        if (!dir) return false;
        const name = path.basename(dir);
        const { project } = store.add(dir, store.find(name) ? `${discover.groupOf(dir)}/${name}` : name);
        store.setBoard(dir, false);
        office.note('friday', `${project.name} 플러그를 꽂았어요. 파악해 볼게요`);
        console.log(`[프로젝트] ${project.name} 연결`);
        return true;
    }
    if (Boolean(old.paused) !== on) return true;
    if (on) watch.restart(id);
    store.update(id, { paused: on ? undefined : true });
    office.note('friday', on ? `${old.name} 플러그를 꽂았어요. 다시 지켜볼게요` : `${old.name} 플러그를 뽑았어요. 대기할게요`);
    console.log(`[프로젝트] ${old.name} ${on ? '다시 시작' : '대기'}`);
    return true;
}

// '프로젝트 추가' 창에 보일 이름들. picked: 벽에 걸려 있음, locked: 꽂혀 있어서 뗄 수 없음
async function names() {
    const linked = new Map(store.load().map((p) => [discover.keyOf(p.path), p]));
    const board = new Set(store.loadBoard().map(discover.keyOf));
    const list = (await discover.all()).map(({ key, name, path: dir, at }) => {
        const p = linked.get(key);
        return { key, name, group: discover.groupOf(dir), at, picked: p ? !p.hidden : board.has(key), locked: Boolean(p && !p.paused) };
    });
    return { folders: store.loadFolders().length, list };
}

// 벽에 걸거나 뗀다. 연결했던 것은 플러그를 뽑은 뒤에만 뗄 수 있고, 떼도 보고서와 연결 기록은 남는다.
async function pick(key, on) {
    const old = store.load().find((p) => discover.keyOf(p.path) === key);
    if (old) {
        if (!on && !old.paused) return false;
        store.update(old.id, { hidden: on ? undefined : true });
        return true;
    }
    const dir = (await discover.all()).find((f) => f.key === key)?.path || store.loadBoard().find((f) => discover.keyOf(f) === key);
    if (!dir) return false;
    store.setBoard(dir, on);
    return true;
}

// GET /office/projects → 목록, GET /office/projects/names → 고를 이름들, POST /office/projects/pick { id, on } → 벽에 걸기·떼기, POST /office/projects/plug { id, on } → 플러그 꽂기·뽑기
// 로그인이 없으므로 다른 웹사이트가 몰래 누르지 못하게, 이 PC 주소로 연 우리 화면의 요청(x-office)만 받는다.
function handle(req, res) {
    const send = (code, body) => {
        res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
        res.end(JSON.stringify(body));
    };
    const answer = async (run) => {
        try { await run(); } catch (err) {
            console.error('[프로젝트] 사무실 화면 처리 실패:', err.message);
            send(500, null);
        }
    };
    const url = req.url.split('?')[0];
    if (url === '/office/projects' && req.method === 'GET') return answer(() => send(200, data()));
    if (!/^(127\.0\.0\.1|localhost)(:\d+)?$/.test(req.headers.host || '') || req.headers['x-office'] !== '1') return send(403, null);
    if (url === '/office/projects/names' && req.method === 'GET') return answer(async () => send(200, await names()));
    const act = { '/office/projects/plug': plug, '/office/projects/pick': pick }[url];
    if (!act || req.method !== 'POST') return send(404, null);
    let body = '';
    req.on('data', (chunk) => { body += chunk; if (body.length > 1000) req.destroy(); });
    req.on('end', () => answer(async () => {
        let ask = null;
        try { ask = JSON.parse(body); } catch { /* 아래에서 400 */ }
        if (typeof ask?.id !== 'string' || typeof ask.on !== 'boolean') return send(400, null);
        return await act(ask.id, ask.on) ? send(200, data()) : send(404, null);
    }));
    return undefined;
}

module.exports = { data, handle };
