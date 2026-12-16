// 자비스 모듈: DevLog (할 일·프로젝트·업무일지·리포트)
// 도구 코드는 주식봇의 devlogTools.js를 그대로 쓰고, 도구가 부르는 DevLog 서버(devlog/)는 자비스가 시작할 때 같이 띄운다.
const { spawn } = require('child_process');
const fs = require('fs');
const path = require('path');
const { DEVLOG_TOOL_DEFINITIONS, DEVLOG_TOOL_NAMES, executeDevlogTool } = require('../../stock-bot/src/assistant/devlogTools');
const { TODO_TOOL_DEFINITIONS, TODO_TOOL_NAMES, executeTodoTool } = require('./devlogTodoTools');

const API_BASE = process.env.DEVLOG_API_BASE || 'http://localhost:3000';
// 기본값은 이 저장소의 devlog/ 폴더
const APP_DIR = process.env.DEVLOG_APP_DIR || path.join(__dirname, '../../devlog');
const START_TIMEOUT_MS = 60 * 1000;

async function isServerUp() {
    try {
        await fetch(API_BASE, { signal: AbortSignal.timeout(2000) });
        return true;
    } catch {
        return false;
    }
}

function pipeLog(stream, write) {
    stream.setEncoding('utf8');
    stream.on('data', (chunk) => {
        for (const line of chunk.split(/\r?\n/)) {
            if (line.trim()) write(`[DevLog] ${line}`);
        }
    });
}

// DevLog-AI 서버를 띄우고, 끌 때 쓸 함수를 돌려준다. 이미 떠 있으면 그대로 쓴다.
// excludeEnv: 자비스 .env에서 읽은 값들. DevLog는 자기 .env를 써야 하므로 자식에게 넘기지 않는다.
async function start({ excludeEnv = [] } = {}) {
    if (await isServerUp()) {
        console.log(`ℹ️ DevLog 서버가 이미 실행 중이라 그대로 씁니다. (${API_BASE})`);
        return null;
    }
    const entry = path.join(APP_DIR, 'dist', 'main.js');
    if (!fs.existsSync(entry)) {
        console.error(`❌ DevLog 서버 파일이 없습니다: ${entry} (devlog 폴더에서 npm install, npm run build 필요)`);
        return null;
    }

    const env = { ...process.env };
    for (const key of excludeEnv) delete env[key];

    const child = spawn(process.execPath, [entry], { cwd: APP_DIR, env, windowsHide: true });
    pipeLog(child.stdout, console.log);
    pipeLog(child.stderr, console.error);
    child.on('exit', (code) => console.error(`[DevLog] 서버 종료 (코드 ${code})`));

    const deadline = Date.now() + START_TIMEOUT_MS;
    while (Date.now() < deadline && child.exitCode === null) {
        if (await isServerUp()) {
            console.log(`✅ DevLog 서버 실행 완료 (${API_BASE})`);
            return () => child.kill();
        }
        await new Promise((r) => setTimeout(r, 1000));
    }
    console.error('❌ DevLog 서버가 제시간에 뜨지 않았습니다. DevLog 도구는 실패할 수 있어요.');
    return () => child.kill();
}

module.exports = {
    name: 'devlog',
    label: 'DevLog',
    // 할 일 삭제·수정 도구는 자비스 쪽(devlogTodoTools.js)에서 더한다
    toolDefinitions: [...DEVLOG_TOOL_DEFINITIONS, ...TODO_TOOL_DEFINITIONS],
    toolNames: new Set([...DEVLOG_TOOL_NAMES, ...TODO_TOOL_NAMES]),
    executeTool: (name, input, context) => (TODO_TOOL_NAMES.has(name) ? executeTodoTool(name, input) : executeDevlogTool(name, input, context)),
    start,
};
