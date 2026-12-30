// 연결한 프로젝트를 계속 지켜보고, 문제가 있을 때만 알린다. 프로젝트 폴더는 읽기만 한다.
// - 서버: 5분마다 접속해 보고, 두 번 연속 응답이 없으면 알림 (되살아나면 한 번 더)
// - 로그: 5분마다 새로 쌓인 줄만 보고, 같은 실패가 하루 10번이 되면 알림 (종류마다 하루 한 번)
// - 커밋: 10분마다 이 PC에 새로 생긴 커밋을 보고, 위험한 것이 있을 때만 알림
// - 라이브러리: 하루 한 번 취약점을 검사하고, 새로 알려진 것이 있을 때만 알림
// 서버 주소와 로그 파일은 npm run project -- watch <이름> <주소나 파일> 로 정한다.
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const office = require('../office/status');
const { ask, locate, BASE } = require('./diagnose');
const { audit, copyForAi, git, listFiles, mask, SECRET_FILE } = require('./scan');
const store = require('./store');

const FAILS_TO_ALERT = 2;
const REPEATS_TO_ALERT = 10;
const MAX_LOG_READ = 2 * 1024 * 1024;
const MAX_DIFF = 80 * 1000;
const FAIL_LINE = /error|exception|fatal|실패|오류|에러/i;
const FINE_LINE = /\b0\s*(개|건)?\s*(실패|오류|에러|errors?|failed|failures?)|(실패|오류|에러|errors?|failed)\s*[:=]?\s*0\b/i;

const REVIEW = `${BASE}

할 일: 방금 들어온 커밋의 변경 내용(diff)을 보고, 그대로 두면 사고가 날 수 있는 것만 찾습니다. 필요하면 현재 폴더에서 주변 코드를 읽어 확인합니다.
- 찾을 것: 로그인·권한 확인을 없애거나 빠뜨림, 외부 입력이 SQL·명령·파일 경로·HTML로 그대로 들어감, 바깥에 여는 서버, 개인정보나 비밀값 노출, 데이터가 지워지거나 틀어지는 버그.
- 이번 변경 때문에 생긴 문제만 씁니다. 원래 있던 문제, 취향, 사소한 개선은 쓰지 않습니다. 확실하지 않으면 쓰지 않습니다. 대부분의 커밋은 빈 배열이 정답입니다.
{"items": [{"title": "개발을 몰라도 알 수 있는 제목 (35자 이내)", "file": "경로", "line": 숫자, "quote": "바뀐 뒤의 코드 한 줄 그대로", "why": "무슨 일이 생길 수 있는지 (쉬운 말 2문장)", "todo": "할 일 한 문장"}]}`;

const FILE = store.reportFile('watch-state', 'json');
const loadState = () => (fs.existsSync(FILE) ? JSON.parse(fs.readFileSync(FILE, 'utf8')) : {});

// 프로젝트 하나의 감시 기록만 고쳐 저장한다. 오래 걸리는 일(AI, npm) 뒤에도 다른 기록을 덮어쓰지 않게 매번 다시 읽는다.
function remember(id, change) {
    const all = loadState();
    all[id] ||= {};
    const result = change(all[id]);
    store.write(FILE, JSON.stringify(all, null, 2));
    return result;
}

const isUrl = (target) => /^https?:\/\//i.test(target);
const today = () => new Date().toLocaleDateString('sv-SE', { timeZone: 'Asia/Seoul' });

async function alive(url) {
    try {
        const res = await fetch(url, { redirect: 'manual', signal: AbortSignal.timeout(10000) });
        await res.body?.cancel();
        return res.status < 500 ? null : `오류 응답 (${res.status})`;
    } catch (err) {
        return err.name === 'TimeoutError' ? '10초 동안 응답 없음' : '접속 안 됨';
    }
}

async function checkServer(project, url) {
    const problem = await alive(url);
    return remember(project.id, (s) => {
        s.servers ||= {};
        const old = s.servers[url] || { fails: 0 };
        const now = { fails: problem ? old.fails + 1 : 0, down: old.down, at: new Date().toISOString() };
        s.servers[url] = now;
        if (problem && now.fails >= FAILS_TO_ALERT && !old.down) {
            now.down = now.at;
            return { kind: 'server', urgent: true, title: `🔴 ${project.name} 서버가 응답하지 않아요`, text: `${url}\n${problem} · 두 번 연속 확인했어요.` };
        }
        if (!problem && old.down) {
            delete now.down;
            const minutes = Math.max(1, Math.round((Date.now() - new Date(old.down)) / 60000));
            return { kind: 'server', good: true, title: `🟢 ${project.name} 서버가 다시 살아났어요`, text: `${url}\n약 ${minutes}분 동안 멈춰 있었어요.` };
        }
        return null;
    });
}

// 숫자·시간·주소가 달라도 같은 실패로 센다.
const kindOf = (line) => line
    // eslint-disable-next-line no-control-regex
    .replace(/\u001b\[[0-9;]*m/g, '')
    .replace(/https?:\/\/\S+/g, '주소')
    .replace(/[0-9a-f]{8,}(-[0-9a-f]{4,})*/gi, '#')
    .replace(/\d+/g, '#')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 200);

function checkLog(project, file) {
    const size = fs.existsSync(file) ? fs.statSync(file).size : null;
    return remember(project.id, (s) => {
        s.logs ||= {};
        const log = s.logs[file] ||= { offset: size ?? 0, day: '', kinds: {} }; // 처음에는 지금부터 쌓이는 것만 본다
        if (size === null) return null;
        if (size < log.offset) log.offset = 0; // 날짜가 바뀌어 새 파일이 됐다
        if (log.day !== today()) Object.assign(log, { day: today(), kinds: {} });
        if (size === log.offset) return null;

        const from = Math.max(log.offset, size - MAX_LOG_READ);
        const buf = Buffer.alloc(size - from);
        const fd = fs.openSync(file, 'r');
        try { fs.readSync(fd, buf, 0, buf.length, from); } finally { fs.closeSync(fd); }
        const end = buf.lastIndexOf(10) + 1; // 쓰는 중인 마지막 줄은 다음에 본다
        log.offset = from + end;

        const alerts = [];
        for (const line of buf.subarray(0, end).toString('utf8').split('\n')) {
            if (!FAIL_LINE.test(line) || FINE_LINE.test(line)) continue;
            const text = mask(kindOf(line), 'x.log').out;
            const key = crypto.createHash('sha1').update(text).digest('hex').slice(0, 10);
            const kind = log.kinds[key] ||= { n: 0, text };
            kind.n += 1;
            if (kind.n === REPEATS_TO_ALERT && !(s.muted || []).includes(key)) alerts.push({ key, text });
        }
        if (!alerts.length) return null;
        return {
            kind: 'log', mute: alerts.map((a) => a.key).slice(0, 5),
            title: `🟡 ${project.name}에서 같은 실패가 반복돼요`,
            text: `${path.basename(file)} · 오늘 ${REPEATS_TO_ALERT}번 이상 나왔어요.\n${alerts.slice(0, 5).map((a) => `\`${a.text.replace(/`/g, "'")}\``).join('\n')}`,
        };
    });
}

// 새 커밋에서 추가된 줄만 보고 비밀번호·키를 찾는다. 값은 남기지 않는다.
function secretsIn(diff) {
    const found = new Set();
    let file = '';
    for (const line of diff.split('\n')) {
        if (line.startsWith('+++ ')) file = line.slice(4).replace(/^b\//, '').trim();
        else if (line.startsWith('+') && !/\.(example|sample|template)$/i.test(file) && mask(line.slice(1), file).found.length) found.add(file);
    }
    return [...found];
}

// AI에게 보낼 diff에서 비밀 값을 가린다. 줄 앞의 +·-·빈칸을 떼고 봐야 설정 파일의 따옴표 없는 비밀번호도 가려진다.
function maskDiff(diff) {
    return diff.split(/^(?=diff --git )/m).map((part) => {
        const file = /^\+\+\+ b\/(.*)$/m.exec(part)?.[1]?.trim() || '';
        return mask(part, file).out.split('\n').map((l) => (/^[+\- ]/.test(l) ? l[0] + mask(l.slice(1), file).out : l)).join('\n');
    }).join('');
}

async function checkCommits(project) {
    const head = await git(['rev-parse', 'HEAD'], project.path);
    if (!head.ok) return null; // 깃 저장소가 아니거나 아직 커밋이 없다
    const now = head.out.trim();
    const base = loadState()[project.id]?.commit || store.loadReport(project.id)?.facts.history?.commit;
    if (!base) return remember(project.id, (s) => { s.commit = now; return null; });
    if (now.startsWith(base)) return null;

    const range = `${base}..${now}`;
    const log = await git(['log', '--format=%h %s', '--no-merges', range], project.path);
    const done = (alert) => remember(project.id, (s) => { Object.assign(s, { commit: now, commitAt: new Date().toISOString() }); return alert; });
    if (!log.ok || !log.out.trim()) return done(null); // 기록을 고쳐 썼거나 예전 커밋으로 돌아갔다
    const commits = log.out.trim().split('\n');
    const changed = (args) => git(['diff', '--no-ext-diff', '--no-textconv', '--no-color', '--diff-filter=ACMR', ...args], project.path);
    const names = (await changed(['--name-only', range])).out.split('\n').map((s) => s.trim()).filter(Boolean);
    const secretFiles = names.filter((f) => SECRET_FILE.test(path.basename(f)) && path.basename(f) !== '.npmrc');
    const rest = names.filter((f) => !secretFiles.includes(f) && !/(package-lock\.json|yarn\.lock|pnpm-lock\.yaml|\.min\.(js|css)|\.map)$/.test(f));
    const diff = rest.length ? (await changed(['-U3', range, '--', ...rest.slice(0, 200).map((f) => `:(literal)${f}`)])).out : '';

    const items = [];
    if (secretFiles.length) items.push({ title: '비밀 파일이 깃에 올라갔어요', where: secretFiles.slice(0, 5).join(', '), why: '푸시했다면 저장소를 볼 수 있는 사람은 누구나 볼 수 있어요.', todo: '깃에서 빼고, 들어 있던 비밀번호와 키를 새로 발급받기' });
    const leaked = secretsIn(diff);
    if (leaked.length) items.push({ title: '비밀번호나 키로 보이는 값이 코드에 들어갔어요', where: leaked.slice(0, 5).join(', '), why: '푸시했다면 코드를 볼 수 있는 사람은 누구나 쓸 수 있어요.', todo: '실제 값이면 환경 변수로 옮기고 새로 발급받기' });

    let aiFailed = false;
    if (diff.trim()) {
        const job = office.startJob('mini', 'files', `${office.short(project.name, 25)} 새 커밋 확인하는 중`, project.id);
        const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'project-check-')));
        try {
            copyForAi(project.path, (await listFiles(project.path)).files, dir);
            const safe = maskDiff(diff);
            const cut = safe.length > MAX_DIFF ? `${safe.slice(0, MAX_DIFF)}\n(변경이 커서 여기까지만 보여 줌)` : safe;
            const data = await ask(dir, `커밋:\n${commits.slice(0, 20).join('\n')}\n\n변경 내용:\n${cut}`, REVIEW);
            for (const i of (Array.isArray(data.items) ? data.items : []).slice(0, 5)) {
                const at = i?.title && locate(dir, i);
                if (at) items.push({ title: String(i.title).slice(0, 80), where: `${at.file}:${at.line}`, why: String(i.why || '').slice(0, 300), todo: String(i.todo || '').slice(0, 200) });
            }
        } catch (err) {
            console.error(`[감시] ${project.name} 커밋 확인 실패:`, err.message);
            aiFailed = true;
        } finally {
            job.end(aiFailed ? `${project.name} 새 커밋을 확인하지 못했어요` : `${project.name} 새 커밋을 확인했어요`);
            fs.rmSync(dir, { recursive: true, force: true });
        }
    }
    // AI가 답을 못 했으면 다음에 다시 본다. 세 번 실패하면 넘어가고 알린다.
    if (aiFailed && !items.length) {
        const tries = remember(project.id, (s) => { s.tries = (s.tries || 0) + 1; return s.tries; });
        if (tries < 3) return null;
        items.push({ title: '새 커밋을 확인하지 못했어요', where: range.slice(0, 80), why: 'AI가 세 번 모두 답하지 못했어요.', todo: '급한 변경이면 직접 확인하기' });
    }
    remember(project.id, (s) => { delete s.tries; });
    console.log(`[감시] ${project.name} 새 커밋 ${commits.length}개 확인: 위험 ${items.length}개`);
    if (!items.length) return done(null);
    return done({
        kind: 'commit', urgent: true, todos: items.map((i) => `${i.title} (${i.where})`),
        title: `🟠 ${project.name} 새 커밋을 확인해 주세요`,
        text: `${commits.slice(0, 3).map((c) => `\`${c.replace(/`/g, "'").slice(0, 90)}\``).join('\n')}${commits.length > 3 ? `\n외 ${commits.length - 3}개` : ''}`,
        items,
    });
}

async function checkLibraries(project) {
    const found = await audit(project.path, (await listFiles(project.path)).files);
    if (!found.length || found.some((v) => v.failed)) return null; // 일부만 검사된 결과로 비교하면 틀린 알림이 간다
    const names = [...new Set(found.flatMap((v) => v.names))];
    return remember(project.id, (s) => {
        const known = s.libraries;
        s.libraries = names;
        s.librariesAt = new Date().toISOString();
        const fresh = known ? names.filter((n) => !known.includes(n)) : []; // 처음 검사한 것은 보고서에 이미 있다
        if (!fresh.length) return null;
        return {
            kind: 'library', title: `🟡 ${project.name} 라이브러리에 새 취약점이 알려졌어요`,
            text: `${fresh.slice(0, 10).join(', ')}${fresh.length > 10 ? ` 외 ${fresh.length - 10}개` : ''}\n실제로 위험한지는 쓰는 방법에 따라 달라요.`,
            todos: [`취약점이 알려진 라이브러리 올리기: ${fresh.slice(0, 5).join(', ')}`],
        };
    });
}

const mute = (id, keys) => remember(id, (s) => { s.muted = [...new Set([...(s.muted || []), ...keys])]; });

// 대기하다가 다시 볼 때: 쉬는 동안 쌓인 로그와 서버 기록은 넘기고 지금부터 본다. 커밋은 밀린 것도 본다.
const restart = (id) => remember(id, (s) => { delete s.logs; delete s.servers; });

// 감시하는 서버 중에 멈춘 것이 있는지
function isDown(project) {
    const servers = loadState()[project.id]?.servers || {};
    return (project.watch || []).some((t) => servers[t]?.down);
}

// 감시하는 로그에서 오늘 여러 번 반복된 실패의 종류 수 (그만 알리기로 한 것은 뺀다)
function repeated(project) {
    const s = loadState()[project.id] || {};
    const kinds = (project.watch || []).map((t) => s.logs?.[t]).filter((l) => l?.day === today()).flatMap((l) => Object.entries(l.kinds));
    return kinds.filter(([key, k]) => k.n >= REPEATS_TO_ALERT && !(s.muted || []).includes(key)).length;
}

// 보고서 페이지의 프로젝트 목록에 보일 감시 상태 (글자 줄 목록)
function status(project) {
    const s = loadState()[project.id] || {};
    const time = (at) => (at ? new Date(at).toLocaleString('ko-KR', { timeZone: 'Asia/Seoul', dateStyle: 'short', timeStyle: 'short' }) : '');
    return [
        ...(project.watch || []).map((t) => {
            if (!isUrl(t)) return `📄 로그 ${t}`;
            const v = s.servers?.[t];
            return `${!v ? '⏳' : v.down ? '🔴' : '🟢'} 서버 ${t}${v ? ` (${time(v.at)} 확인)` : ''}`;
        }),
        s.commitAt ? `📝 새 커밋 마지막 확인: ${time(s.commitAt)}` : '📝 새 커밋이 생기면 확인해요',
        s.librariesAt ? `📦 라이브러리 마지막 검사: ${time(s.librariesAt)}` : '📦 라이브러리는 매일 아침 검사해요',
    ];
}

module.exports = { checkServer, checkLog, checkCommits, checkLibraries, isDown, isUrl, maskDiff, mute, remember, repeated, restart, status };
