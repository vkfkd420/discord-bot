// 블로그 일러스트를 Codex CLI(ChatGPT 구독 로그인)의 내장 그림 도구로 그린다. API 키는 쓰지 않는다.
// 캐릭터 기준 그림은 jarvis/data/blog-character에 둔 것 중 두 장을 골라 함께 보낸다 (구도가 매번 같아지지 않게).
const { spawn } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const REF_DIR = path.join(__dirname, '..', 'data', 'blog-character');
const WORK_DIR = path.join(os.tmpdir(), 'edith-codex-image');
const CODEX_HOME = process.env.CODEX_HOME || path.join(os.homedir(), '.codex');
const TIMEOUT_MS = 5 * 60 * 1000;
// 그림만 그리면 되므로 명령 실행·브라우저·연결 앱은 모두 끈다.
const DISABLED = ['shell_tool', 'unified_exec', 'apps', 'plugins', 'browser_use', 'computer_use'];
// 디스코드 토큰 같은 봇의 환경 변수는 넘기지 않는다.
const ENV_KEYS = ['PATH', 'PATHEXT', 'SYSTEMROOT', 'COMSPEC', 'TEMP', 'TMP', 'USERPROFILE', 'USERNAME', 'HOMEDRIVE', 'HOMEPATH', 'APPDATA', 'LOCALAPPDATA', 'PROGRAMDATA', 'CODEX_HOME'];

// Codex 앱이 업데이트되면 폴더 이름이 바뀌므로 가장 최근 것을 찾는다.
function resolveCodex() {
    if (process.env.CODEX_CLI_PATH) return process.env.CODEX_CLI_PATH;
    const bin = path.join(process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local'), 'OpenAI', 'Codex', 'bin');
    const found = (fs.existsSync(bin) ? fs.readdirSync(bin) : [])
        .map((d) => path.join(bin, d, 'codex.exe'))
        .filter((p) => fs.existsSync(p))
        .sort((a, b) => fs.statSync(b).mtimeMs - fs.statSync(a).mtimeMs)[0];
    if (!found) throw new Error('Codex 프로그램을 찾지 못했어요');
    return found;
}

function runCodex(args, input, timeoutMs) {
    return new Promise((resolve, reject) => {
        fs.mkdirSync(WORK_DIR, { recursive: true });
        const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => ENV_KEYS.includes(k.toUpperCase())));
        const child = spawn(resolveCodex(), args, { cwd: WORK_DIR, env, windowsHide: true });
        let out = '';
        let err = '';
        let timedOut = false;
        const timer = setTimeout(() => { timedOut = true; child.kill(); }, timeoutMs);
        child.stdout.on('data', (d) => { out += d; });
        child.stderr.on('data', (d) => { err += d; });
        child.stdin.on('error', () => {});
        child.on('error', (e) => { clearTimeout(timer); reject(e); });
        child.on('close', (code) => {
            clearTimeout(timer);
            if (timedOut) reject(new Error('시간이 너무 오래 걸려 멈췄어요'));
            else resolve({ code, out, err });
        });
        child.stdin.end(input);
    });
}

function pickRefs() {
    const files = fs.existsSync(REF_DIR) ? fs.readdirSync(REF_DIR).filter((f) => /\.(png|jpe?g|webp)$/i.test(f)) : [];
    if (!files.length) throw new Error('캐릭터 기준 그림이 없어요 (jarvis/data/blog-character)');
    return files.map((f) => ({ f, r: Math.random() })).sort((a, b) => a.r - b.r).slice(0, 2).map(({ f }) => path.join(REF_DIR, f));
}

async function draw(scene, rules) {
    const prompt = `내장 image_gen 도구로 그림을 딱 한 장만 만들어줘. 다른 작업은 하지 마.
첨부한 그림 속 남자 캐릭터를 똑같은 그림체(선·채색·얼굴·머리 모양·옷)로 그려줘.
첨부한 그림은 캐릭터와 그림체만 참고하고, 자세·구도·배경·소품은 따라 하지 말고 아래 장면에 맞게 새로 잡아줘.
장면: ${scene}
${rules}`;
    const args = ['exec', '--ephemeral', '--skip-git-repo-check', '--ignore-user-config', '--json', '-s', 'read-only', '-C', WORK_DIR,
        ...DISABLED.flatMap((f) => ['--disable', f]), ...pickRefs().flatMap((f) => ['-i', f]), '-'];
    const { code, out, err } = await runCodex(args, prompt, TIMEOUT_MS);

    const events = out.split('\n').flatMap((line) => { try { return [JSON.parse(line)]; } catch { return []; } });
    const thread = events.find((e) => e.type === 'thread.started')?.thread_id || '';
    const dir = /^[\w-]{8,}$/.test(thread) ? path.join(CODEX_HOME, 'generated_images', thread) : null;
    const file = dir && fs.existsSync(dir) ? fs.readdirSync(dir).filter((f) => f.endsWith('.png')).sort().pop() : null;
    if (!file) {
        const failed = events.map((e) => e.error?.message || (e.type === 'error' && e.message)).filter(Boolean).pop();
        const said = events.filter((e) => e.item?.type === 'agent_message').map((e) => e.item.text).pop();
        throw new Error(String(failed || said || err.trim().split('\n').pop() || `Codex 종료 코드 ${code}`).slice(0, 200));
    }
    const png = fs.readFileSync(path.join(dir, file));
    fs.rmSync(dir, { recursive: true, force: true }); // 방금 이 실행이 만든 폴더만 지운다
    return png;
}

// 구독 한도와 로그인 파일을 같이 쓰므로 한 장씩 차례로 그린다.
let queue = Promise.resolve();
function drawIllustration(scene, rules) {
    const job = queue.then(() => draw(scene, rules));
    queue = job.catch(() => {});
    return job;
}

// 글로만 묻고 답을 받는다 (경영 회의). 부를 때마다 새 대화라 그림에는 영향이 없다. 그리던 그림이 있으면 끝난 뒤에 묻는다.
async function ask(prompt) {
    const args = ['exec', '--ephemeral', '--skip-git-repo-check', '--ignore-user-config', '--json', '-s', 'read-only', '-C', WORK_DIR,
        ...DISABLED.flatMap((f) => ['--disable', f]), '-'];
    const { code, out, err } = await runCodex(args, prompt, TIMEOUT_MS);
    const events = out.split('\n').flatMap((line) => { try { return [JSON.parse(line)]; } catch { return []; } });
    const said = events.filter((e) => e.item?.type === 'agent_message').map((e) => e.item.text).pop();
    if (said) return said;
    const failed = events.map((e) => e.error?.message || (e.type === 'error' && e.message)).filter(Boolean).pop();
    throw new Error(String(failed || err.trim().split('\n').pop() || `Codex 종료 코드 ${code}`).slice(0, 200));
}

function askCodex(prompt) {
    const job = queue.then(() => ask(prompt));
    queue = job.catch(() => {});
    return job;
}

async function checkCodex() {
    const { code, out, err } = await runCodex(['login', 'status'], '', 20000);
    if (code !== 0) throw new Error((out + err).trim().split('\n').pop() || '로그인이 필요해요');
}

module.exports = { askCodex, drawIllustration, checkCodex };
