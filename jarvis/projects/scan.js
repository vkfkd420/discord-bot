// AI 없이 하는 기본 검사와, AI에게 보여 줄 복사본 만들기. 원래 프로젝트 폴더에는 아무것도 쓰지 않는다.
// 복사본에서는 비밀 파일을 빼고, 코드·설정에 적힌 비밀번호·키 값은 가린다.
const { execFile } = require('child_process');
const fs = require('fs');
const path = require('path');

const MAX_FILES = 6000;
const MAX_FILE_SIZE = 400 * 1024;
const SKIP_DIRS = new Set(['node_modules', '.git', 'dist', 'build', 'out', 'target', '.next', '.gradle', '.idea', '.vscode', '.claude', 'venv', '.venv', '__pycache__', 'coverage', 'vendor', 'bin', 'obj', 'logs']);
const SECRET_FILE = /^(\.env(?!\.(example|sample|template)$).*|.*\.(pem|key|p12|pfx|jks|keystore|ppk)|id_(rsa|dsa|ecdsa|ed25519).*|\.npmrc|\.netrc|\.pgpass|credentials.*\.json|service-?account.*\.json)$/i;
const SKIP_FILE = /(\.(png|jpe?g|gif|webp|ico|svg|woff2?|ttf|otf|eot|pdf|zip|jar|war|class|exe|dll|so|db|sqlite3?|mp[34]|wav|mov|xlsx?|docx?|pptx?|csv|map|log|tmp|bak)|\.min\.(js|css)|package-lock\.json|yarn\.lock|pnpm-lock\.yaml|npm-shrinkwrap\.json)$/i;
const CODE_EXT = /\.(js|jsx|ts|tsx|mjs|cjs|vue|svelte|java|kt|py|go|rb|php|cs|c|cpp|h|rs|swift|dart|scala|sql|jsp|html|css|scss)$/i;

const TOKEN_PATTERNS = [
    ['AWS 키', /AKIA[0-9A-Z]{16}/g],
    ['GitHub 토큰', /gh[pousr]_[A-Za-z0-9]{30,}/g],
    ['AI 서비스 키', /sk-[A-Za-z0-9_-]{20,}/g],
    ['Google 키', /AIza[0-9A-Za-z_-]{30,}/g],
    ['Slack 토큰', /xox[baprs]-[A-Za-z0-9-]{10,}/g],
    ['디스코드 토큰', /\b[MNO][A-Za-z0-9_-]{23,}\.[A-Za-z0-9_-]{6}\.[A-Za-z0-9_-]{27,}/g],
    ['로그인 정보가 든 주소', /(?<=:\/\/[^\s:/@"']+:)[^\s:/@"'${}<>]{3,}(?=@[\w.-]+)/g],
];
// password = "..." / password: ... (설정 파일은 따옴표가 없어도)
const KEY_NAME = String.raw`[\w.-]*(?:password|passwd|pwd|secret|token|api[_-]?key|access[_-]?key|private[_-]?key|credential)[\w-]*`;
const QUOTED = new RegExp(String.raw`(${KEY_NAME}["']?\s*(?:[:=]|=>)\s*)(["'\x60])([^"'\x60\r\n]{4,})\2`, 'gi');
const PLAIN = new RegExp(String.raw`^(\s*(?:-\s*)?${KEY_NAME}\s*[:=]\s*)([^\s"'#$\{<][^\s#]{3,})`, 'gim');
const PLAIN_FILE = /\.(ya?ml|properties|ini|conf|cfg|toml|env.*|xml)$/i;
const XML_VALUE = new RegExp(String.raw`(<(${KEY_NAME})>)([^<\s]{4,})(</)`, 'gi');
// 값이 아니라 변수·화면 문구라서 그대로 두는 것
const NOT_VALUE = /^(\*+$|<|\$|\{|process\.|(null|true|false|undefined|none)$)|\s|[가-힣]/i;
// 예시일 수도 있는 단순한 값. AI에게는 가리지만 "비밀번호 발견"으로 알리지는 않는다.
const MAYBE = /^(your|my|test|example|sample|dummy|change|xxx)|^[a-z]+([-_.][a-z]+)*$/i;

const run = (cmd, args, cwd, timeout = 60000) => new Promise((resolve) => {
    execFile(cmd, args, { cwd, timeout, maxBuffer: 32 * 1024 * 1024, windowsHide: true }, (err, stdout) => resolve({ ok: !err, out: String(stdout || '') }));
});
const git = (args, cwd) => run('git', ['-c', 'core.quotepath=off', '-c', 'core.fsmonitor=false', ...args], cwd);

function walk(root) {
    const files = [];
    const dirs = [''];
    while (dirs.length && files.length < MAX_FILES * 2) {
        const dir = dirs.pop();
        for (const e of fs.readdirSync(path.join(root, dir), { withFileTypes: true })) {
            const rel = dir ? `${dir}/${e.name}` : e.name;
            if (e.isDirectory()) {
                if (!SKIP_DIRS.has(e.name)) dirs.push(rel);
            } else if (e.isFile()) files.push(rel);
        }
    }
    return files;
}

// 비밀 값을 가리고 어디에 있었는지 적는다. 값 자체는 어디에도 남기지 않는다. 줄 수는 그대로다.
function mask(text, file) {
    const found = [];
    const note = (kind, offset, source) => found.push({ file, line: source.slice(0, offset).split('\n').length, kind });
    let out = text;
    if (/-----BEGIN [A-Z ]*PRIVATE KEY/.test(out)) {
        out = out.replace(/-----BEGIN [A-Z ]*PRIVATE KEY[\s\S]*?(-----END [A-Z ]*PRIVATE KEY-----|$)/g, (m, _e, at, src) => {
            note('개인 키', at, src);
            return m.replace(/[^\r\n]+/g, '***');
        });
    }
    for (const [kind, re] of TOKEN_PATTERNS) out = out.replace(re, (...a) => { note(kind, a[a.length - 2], a[a.length - 1]); return '***'; });
    out = out.replace(QUOTED, (m, head, q, value, at, src) => {
        if (NOT_VALUE.test(value)) return m;
        if (!MAYBE.test(value)) note('비밀번호·키로 보이는 값', at, src);
        return `${head}${q}***${q}`;
    });
    if (PLAIN_FILE.test(file)) {
        out = out.replace(PLAIN, (m, head, value, at, src) => {
            if (NOT_VALUE.test(value)) return m;
            if (!MAYBE.test(value)) note('비밀번호·키로 보이는 값', at + m.search(/\S/), src);
            return `${head}***`;
        });
        out = out.replace(XML_VALUE, (m, open, _k, value, close, at, src) => {
            if (NOT_VALUE.test(value)) return m;
            if (!MAYBE.test(value)) note('비밀번호·키로 보이는 값', at, src);
            return `${open}***${close}`;
        });
    }
    return { out, found };
}

function copyForAi(root, files, dest) {
    const secrets = [];
    const sizes = [];
    let copied = 0;
    for (const rel of files) {
        const parts = rel.split('/');
        const base = parts[parts.length - 1];
        if (parts.slice(0, -1).some((d) => SKIP_DIRS.has(d)) || SECRET_FILE.test(base) || SKIP_FILE.test(base) || copied >= MAX_FILES) continue;
        const from = path.join(root, rel);
        let stat;
        try { stat = fs.lstatSync(from); } catch { continue; } // 지웠지만 아직 커밋하지 않은 파일
        if (!stat.isFile() || stat.size > MAX_FILE_SIZE) continue;
        const raw = fs.readFileSync(from);
        if (raw.includes(0)) continue; // 글자 파일이 아니다
        const { out, found } = mask(raw.toString('utf8'), rel);
        if (!/\.(example|sample|template)$/i.test(base)) secrets.push(...found);
        if (CODE_EXT.test(base)) sizes.push({ file: rel, lines: out.split('\n').length });
        const to = path.join(dest, rel);
        fs.mkdirSync(path.dirname(to), { recursive: true });
        fs.writeFileSync(to, out);
        copied += 1;
    }
    return { copied, secrets, big: sizes.sort((a, b) => b.lines - a.lines).slice(0, 8), codeLines: sizes.reduce((s, f) => s + f.lines, 0) };
}

// npm 취약점 검사. 라이브러리 이름과 버전만 npm 저장소로 보낸다 (npm install과 같다).
async function audit(root, files) {
    const npm = path.join(path.dirname(process.execPath), 'node_modules', 'npm', 'bin', 'npm-cli.js');
    const locks = files.filter((f) => /(^|\/)package-lock\.json$/.test(f) && f.split('/').length <= 3).slice(0, 6);
    if (!locks.length || !fs.existsSync(npm)) return [];
    return (await Promise.all(locks.map(async (lock) => {
        const dir = path.dirname(lock);
        const { out } = await run(process.execPath, [npm, 'audit', '--json', '--package-lock-only'], path.join(root, dir), 90000);
        try {
            const j = JSON.parse(out);
            const v = Object.values(j.vulnerabilities).filter((x) => ['critical', 'high'].includes(x.severity));
            return {
                dir: dir === '.' ? '맨 위 폴더' : dir,
                critical: j.metadata.vulnerabilities.critical,
                high: j.metadata.vulnerabilities.high,
                easy: v.filter((x) => x.fixAvailable === true).map((x) => x.name),
                names: v.map((x) => x.name),
                direct: v.filter((x) => x.isDirect).map((x) => x.name),
            };
        } catch {
            return { dir: dir === '.' ? '맨 위 폴더' : dir, failed: true };
        }
    })));
}

async function gitFacts(root) {
    const [last, count, recent, people, branch] = await Promise.all([
        git(['log', '-1', '--format=%h|%cs'], root),
        git(['rev-list', '--count', 'HEAD'], root),
        git(['log', '--since=90.days', '--name-only', '--format=', '--no-merges'], root),
        git(['shortlog', '-sn', '--since=1.year', 'HEAD'], root),
        git(['branch', '--show-current'], root),
    ]);
    if (!last.ok) return null;
    const hits = new Map();
    for (const f of recent.out.split('\n').map((s) => s.trim()).filter((s) => CODE_EXT.test(s))) hits.set(f, (hits.get(f) || 0) + 1);
    const [commit, lastDate] = last.out.trim().split('|');
    return {
        commit,
        lastDate,
        branch: branch.out.trim(),
        commits: Number(count.out) || 0,
        hot: [...hits].filter(([f]) => fs.existsSync(path.join(root, f))).sort((a, b) => b[1] - a[1]).slice(0, 6).map(([file, n]) => ({ file, n })),
        people: people.out.split('\n').map((l) => l.trim().split('\t')).filter((p) => p[1]).slice(0, 5).map(([n, name]) => ({ name, n: Number(n) })),
    };
}

async function listFiles(root) {
    const listed = await git(['ls-files', '-co', '--exclude-standard', '.'], root);
    return { isGit: listed.ok, files: [...new Set(listed.ok ? listed.out.split('\n').map((s) => s.trim()).filter(Boolean) : walk(root))] };
}

async function scan(root, dest) {
    const { isGit, files } = await listFiles(root);
    if (!files.length) throw new Error('볼 파일이 없어요. 폴더 위치가 맞는지 확인해 주세요.');
    const tracked = isGit ? (await git(['ls-files', '.'], root)).out.split('\n').map((s) => s.trim()) : [];
    const copy = copyForAi(root, files, dest);
    if (!copy.copied) throw new Error('읽을 수 있는 코드 파일이 없어요.');
    return {
        files: files.length,
        ...copy,
        history: isGit ? await gitFacts(root) : null,
        vulns: audit(root, files), // 오래 걸릴 수 있어 기다리지 않고 약속(Promise)으로 준다
        trackedSecretFiles: tracked.filter((f) => SECRET_FILE.test(path.basename(f)) && path.basename(f) !== '.npmrc'),
        otherLocks: files.filter((f) => /(yarn\.lock|pnpm-lock\.yaml|pom\.xml|build\.gradle(\.kts)?|requirements.*\.txt|poetry\.lock|go\.mod|composer\.json|Gemfile)$/.test(f)).slice(0, 5),
    };
}

module.exports = { scan, mask, git, listFiles, copyForAi, audit, SECRET_FILE };
