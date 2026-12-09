// 자비스 감시 스크립트 (run-jarvis.cmd가 실행). 자비스가 꺼지면 10초 뒤 다시 띄운다.
// 처음 실행되면 자기 자신을 콘솔 없이(detached) 다시 띄우고 바로 끝난다. 그래야 작업 스케줄러 작업·콘솔이 끝나거나
// Ctrl+C 신호가 와도 감시 스크립트와 자비스가 같이 꺼지지 않는다. 이미 감시 중이면 새로 띄우지 않는다 (logs/supervisor.pid).
// 로그: logs/jarvis.log 는 오늘 로그. 날짜(KST)가 바뀌면 jarvis-YYYY-MM-DD.log 로 바꾸고 7일 지난 파일은 지운다.
// 자비스 출력도 감시 스크립트를 거쳐 쓰므로 자비스가 계속 켜져 있어도 날짜별로 나뉜다.
const fs = require('fs');
const path = require('path');
const { spawn, execFileSync } = require('child_process');

const ROOT = path.join(__dirname, '..');
const LOG_DIR = path.join(ROOT, 'logs');
const LOG_FILE = path.join(LOG_DIR, 'jarvis.log');
const LOG_KEEP_DAYS = 7;
const RESTART_DELAY_MS = 10 * 1000;

process.on('SIGINT', () => log('Ctrl+C 신호를 받았지만 무시합니다.'));
process.on('SIGBREAK', () => log('Ctrl+Break 신호를 받았지만 무시합니다.'));

function stamp(date = new Date()) {
    return date.toLocaleString('sv-SE', { timeZone: 'Asia/Seoul' });
}

// 지금 jarvis.log 가 어느 날짜 로그인지 (처음엔 파일 수정 시각으로 판단)
let logDay = null;

function dayOf(date) {
    return stamp(date).slice(0, 10);
}

function rotateLogIfNewDay() {
    const today = dayOf(new Date());
    if (logDay === null) {
        try { logDay = dayOf(fs.statSync(LOG_FILE).mtime); } catch { logDay = today; }
    }
    if (logDay === today) return;
    try {
        fs.renameSync(LOG_FILE, path.join(LOG_DIR, `jarvis-${logDay}.log`));
    } catch (err) {
        if (err.code !== 'ENOENT') return; // 누가 파일을 열고 있으면 다음 기록 때 다시 시도
    }
    logDay = today;
    pruneOldLogs();
}

function pruneOldLogs() {
    const cutoff = dayOf(new Date(Date.now() - LOG_KEEP_DAYS * 24 * 60 * 60 * 1000));
    for (const name of fs.readdirSync(LOG_DIR)) {
        const m = name.match(/^jarvis-(\d{4}-\d{2}-\d{2})\.log$/);
        if (m && m[1] < cutoff) {
            try { fs.unlinkSync(path.join(LOG_DIR, name)); } catch { /* 지우지 못하면 다음에 다시 */ }
        }
    }
}

// 로그를 못 써도 감시 스크립트가 꺼지면 안 되므로 오류는 무시한다.
function writeLog(chunk) {
    try {
        rotateLogIfNewDay();
        fs.appendFileSync(LOG_FILE, chunk);
    } catch { /* 디스크·권한 문제 등 */ }
}

function log(text) {
    writeLog(`[${stamp()}] ${text}\n`);
}

// 부팅 시 작업은 로그인 세션과 따로 돌아서 관리자 권한 없이는 프로세스를 끌 수 없다.
// 대신 logs 폴더에 파일을 만들면 감시 스크립트가 처리한다: restart.flag = 자비스 재시작, stop.flag = 자비스와 감시 스크립트 모두 종료.
const RESTART_FLAG = path.join(LOG_DIR, 'restart.flag');
const STOP_FLAG = path.join(LOG_DIR, 'stop.flag');
let child = null;
let stopping = false;

function takeFlag(file) {
    if (!fs.existsSync(file)) return false;
    try { fs.unlinkSync(file); } catch { /* 이미 지워졌으면 그대로 */ }
    return true;
}

// 자비스와 자비스가 띄운 DevLog 서버·claude 프로세스까지 같이 끈다.
function killJarvis() {
    if (!child || child.exitCode !== null) return false;
    try { execFileSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' }); } catch { /* 이미 꺼졌으면 그대로 */ }
    return true;
}

function finish() {
    log('감시 스크립트 종료');
    try { fs.unlinkSync(PID_FILE); } catch { /* 없으면 그대로 */ }
    process.exit(0);
}

function watchFlags() {
    setInterval(() => {
        if (takeFlag(STOP_FLAG)) {
            log('stop.flag 요청: 자비스와 감시 스크립트를 끕니다.');
            stopping = true;
            if (!killJarvis()) finish();
        } else if (takeFlag(RESTART_FLAG)) {
            log('restart.flag 요청: 자비스를 다시 시작합니다.');
            killJarvis();
        }
    }, 2000);
}

function start() {
    if (stopping) return;
    log('jarvis start');
    child = spawn(process.execPath, [path.join('jarvis', 'main.js')], {
        cwd: ROOT,
        stdio: ['ignore', 'pipe', 'pipe'],
        detached: true,
        windowsHide: true,
    });
    child.stdout.on('data', writeLog);
    child.stderr.on('data', writeLog);
    child.on('exit', (code, signal) => {
        if (stopping) return finish();
        log(`jarvis exited (${signal || code}), restart in ${RESTART_DELAY_MS / 1000}s`);
        setTimeout(start, RESTART_DELAY_MS);
    });
    child.on('error', (err) => log(`jarvis 실행 실패: ${err.message}`));
}

const PID_FILE = path.join(LOG_DIR, 'supervisor.pid');

// pid가 살아 있고 그게 정말 이 감시 스크립트인지 본다 (재부팅 뒤 같은 pid를 다른 프로세스가 쓸 수 있음).
function isRunning(pid) {
    try {
        process.kill(pid, 0);
    } catch {
        return false;
    }
    try {
        const cmd = execFileSync('powershell', ['-NoProfile', '-Command', `(Get-CimInstance Win32_Process -Filter 'ProcessId=${pid}').CommandLine`], { encoding: 'utf8', windowsHide: true });
        return cmd.includes('run-jarvis.js');
    } catch {
        return false;
    }
}

fs.mkdirSync(LOG_DIR, { recursive: true });
const existing = Number(fs.existsSync(PID_FILE) ? fs.readFileSync(PID_FILE, 'utf8') : 0);
if (existing && existing !== process.pid && isRunning(existing)) {
    log(`감시 스크립트가 이미 실행 중이라 새로 띄우지 않습니다 (pid ${existing}).`);
} else if (!process.argv.includes('--supervise')) {
    const child = spawn(process.execPath, [__filename, '--supervise'], { cwd: ROOT, stdio: 'ignore', detached: true, windowsHide: true });
    child.unref();
} else {
    fs.writeFileSync(PID_FILE, String(process.pid));
    log(`감시 스크립트 시작 (pid ${process.pid})`);
    takeFlag(RESTART_FLAG); // 예전에 남은 요청 파일은 무시
    takeFlag(STOP_FLAG);
    watchFlags();
    start();
}
