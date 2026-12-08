// 기존 AI 비서 도구(주식·DevLog)를 Claude CLI가 쓸 수 있게 MCP 서버(stdio)로 내보낸다.
// 자비스(claudeCli.js)가 메시지마다 이 파일을 띄우고, JARVIS_MODULES로 켜진 모듈(modules/)의 도구만 내보낸다.
//
// stdout은 MCP 메시지 전용이라, 다른 모듈의 console 출력은 전부 stderr로 돌린다.
console.log = (...args) => console.error(...args);
console.info = (...args) => console.error(...args);
console.warn = (...args) => console.error(...args);

const fs = require('fs');
const path = require('path');
require('dotenv').config({ path: path.join(__dirname, '../.env'), quiet: true });

const readline = require('readline');
const { getEnabledModules } = require('./modules');
const { needsConfirm, describe } = require('./confirm');

const SERVER_INFO = { name: 'jarvis-tools', version: '1.0.0' };
const DEFAULT_PROTOCOL_VERSION = '2025-06-18';

// 관심종목은 디스코드 사용자별로 저장되므로, 자비스가 넘겨준 사용자 ID로 실행한다.
// 예약 작업은 대화 중인 채널에 결과를 올리므로 채널 ID도 받는다. 예약 실행 중이면 scheduled가 켜진다.
const context = {
    userId: process.env.JARVIS_DISCORD_USER_ID || '',
    channelId: process.env.JARVIS_DISCORD_CHANNEL_ID || '',
    scheduled: process.env.JARVIS_SCHEDULED_RUN === '1',
};

// 도구가 넘겨준 카드용 원본 데이터를 자비스가 정해 준 파일에 한 줄씩 남긴다. 자비스가 답변 뒤에 카드로 그린다(views.js).
const VIEW_FILE = process.env.JARVIS_VIEW_FILE || '';
if (VIEW_FILE) {
    context.onView = (type, data) => {
        try {
            fs.appendFileSync(VIEW_FILE, `${JSON.stringify({ type, data })}\n`);
        } catch (error) {
            console.error(`[자비스] 카드 데이터 저장 실패: ${error.message}`);
        }
    };
}

const modules = getEnabledModules();
const TOOL_DEFINITIONS = modules.flatMap((m) => m.toolDefinitions);

function findModule(toolName) {
    return modules.find((m) => m.toolNames.has(toolName));
}

function send(message) {
    process.stdout.write(`${JSON.stringify(message)}\n`);
}

function reply(id, result) {
    send({ jsonrpc: '2.0', id, result });
}

function replyError(id, code, message) {
    send({ jsonrpc: '2.0', id, error: { code, message } });
}

async function callTool(params) {
    const name = params?.name;
    const mod = findModule(name);
    if (!mod) {
        return { content: [{ type: 'text', text: `알 수 없는 도구: ${name}` }], isError: true };
    }
    // 지우기처럼 되돌리기 어려운 도구는 실행하지 않고 승인 버튼 카드만 남긴다 (confirm.js).
    if (needsConfirm(name, context)) {
        if (!context.onView) {
            return { content: [{ type: 'text', text: '이 작업은 디스코드에서 승인 버튼을 눌러야 실행할 수 있습니다.' }], isError: true };
        }
        const input = params.arguments || {};
        context.onView('confirm', { tool: name, input, summary: describe(name, input) });
        return { content: [{ type: 'text', text: '아직 실행하지 않았습니다. 답변 아래에 [실행] [취소] 버튼을 띄웠으니, 사용자가 [실행]을 눌러야 처리된다고 짧게 안내하세요. 같은 도구를 다시 부르지 마세요.' }] };
    }
    try {
        const text = await mod.executeTool(name, params.arguments || {}, context);
        return { content: [{ type: 'text', text: String(text) }] };
    } catch (error) {
        return { content: [{ type: 'text', text: `도구 실행 중 오류: ${error.message}` }], isError: true };
    }
}

async function handle(message) {
    const { id, method, params } = message;
    const isRequest = id !== undefined && id !== null;

    switch (method) {
        case 'initialize':
            reply(id, {
                protocolVersion: params?.protocolVersion || DEFAULT_PROTOCOL_VERSION,
                capabilities: { tools: {} },
                serverInfo: SERVER_INFO,
            });
            return;
        case 'ping':
            reply(id, {});
            return;
        case 'tools/list':
            reply(id, {
                tools: TOOL_DEFINITIONS.map((t) => ({
                    name: t.name,
                    description: t.description,
                    inputSchema: t.input_schema,
                })),
            });
            return;
        case 'tools/call':
            reply(id, await callTool(params));
            return;
        default:
            // notifications/initialized 같은 알림에는 응답하지 않는다.
            if (isRequest) replyError(id, -32601, `지원하지 않는 메서드: ${method}`);
    }
}

const rl = readline.createInterface({ input: process.stdin });
rl.on('line', (line) => {
    if (!line.trim()) return;
    let message;
    try {
        message = JSON.parse(line);
    } catch {
        replyError(null, -32700, 'JSON 파싱 실패');
        return;
    }
    handle(message).catch((error) => {
        if (message.id !== undefined && message.id !== null) replyError(message.id, -32603, error.message);
    });
});
rl.on('close', () => process.exit(0));
