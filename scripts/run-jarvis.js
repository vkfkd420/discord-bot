// 자비스 감시 스크립트 (run-jarvis.cmd가 실행). 자비스가 꺼지면 10초 뒤 다시 띄운다.
// 처음 실행되면 자기 자신을 콘솔 없이(detached) 다시 띄우고 바로 끝난다. 그래야 작업 스케줄러 작업·콘솔이 끝나거나
// Ctrl+C 신호가 와도 감시 스크립트와 자비스가 같이 꺼지지 않는다. 이미 감시 중이면 새로 띄우지 않는다 (logs/supervisor.pid).
// 로그: logs/jarvis.log (10MB가 넘으면 jarvis.old.log로 교체)
const fs = require('fs');
const path = require('path');
const { spawn, execFileSync } = require('child_process');

const ROOT = path.join(__dirname, '..');
const LOG_DIR = path.join(ROOT, 'logs');
const LOG_FILE = path.join(LOG_DIR, 'jarvis.log');
const OLD_LOG_FILE = path.join(LOG_DIR, 'jarvis.old.log');
const MAX_LOG_BYTES = 10 * 1024 * 1024;
const RESTART_DELAY_MS = 10 * 1000;

process.on('SIGINT', () => log('Ctrl+C 신호를 받았지만 무시합니다.'));
process.on('SIGBREAK', () => log('Ctrl+Break 신호를 받았지만 무시합니다.'));

function stamp() {
    return new Date().toLocaleString('sv-SE', { timeZone: 'Asia/Seoul' });
}

function log(text) {
    fs.appendFileSync(LOG_FILE, `[${stamp()}] ${text}\n`);
}

function rotateLog() {
    try {
        if (fs.statSync(LOG_FILE).size > MAX_LOG_BYTES) fs.renameSync(LOG_FILE, OLD_LOG_FILE);
    } catch { /* 로그 파일이 아직 없으면 그대로 */ }
}

function start() {
    rotateLog();
    log('jarvis start');
    const out = fs.openSync(LOG_FILE, 'a');
    const child = spawn(process.execPath, [path.join('jarvis', 'main.js')], {
        cwd: ROOT,
        stdio: ['ignore', out, out],
        detached: true,
        windowsHide: true,
    });
    fs.closeSync(out);
    child.on('exit', (code, signal) => {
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
    start();
}
