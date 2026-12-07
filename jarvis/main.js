const { parsed: jarvisEnv = {} } = require('dotenv').config();
const { startAssistantBot } = require('../stock-bot/src/assistant/bot');
const { runCliAgent } = require('./claudeCli');
const { getEnabledModules } = require('./modules');

// 자비스(Claude 구독 비서)를 실행한다 (주식봇 stock-bot/src/index.js와 별개).
// 개인 구독을 쓰므로 허용한 사용자만 응답하게 한다.
const allowedUserIds = (process.env.CLAUDE_BOT_ALLOWED_USER_IDS || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);

if (allowedUserIds.length === 0) {
    console.error('❌ CLAUDE_BOT_ALLOWED_USER_IDS가 없어 Claude 구독 비서를 시작할 수 없습니다. (응답할 디스코드 사용자 ID, 쉼표 구분)');
    process.exit(1);
}

// 켜진 모듈 중 따로 띄울 서버가 있는 것(DevLog 등)을 먼저 같이 실행하고, 자비스가 꺼질 때 같이 끈다.
const stopFns = [];
function stopModules() {
    while (stopFns.length > 0) {
        try { stopFns.pop()(); } catch { /* 이미 꺼졌으면 무시 */ }
    }
}
process.on('exit', stopModules);
process.on('SIGINT', () => process.exit(0));
process.on('SIGTERM', () => process.exit(0));

async function main() {
    const modules = getEnabledModules();
    console.log(`🧩 자비스 모듈: ${modules.map((m) => m.label).join(', ') || '(없음)'}`);

    for (const mod of modules) {
        if (!mod.start) continue;
        const stop = await mod.start({ excludeEnv: Object.keys(jarvisEnv) });
        if (stop) stopFns.push(stop);
    }

    const client = startAssistantBot({
        token: process.env.DISCORD_BOT_TOKEN,
        tokenName: 'DISCORD_BOT_TOKEN',
        agent: runCliAgent,
        requireAnthropicKey: false,
        allowedUserIds,
        label: 'Claude 구독 비서',
        greeting: '네, 말씀하세요!',
    });

    if (!client) process.exit(1);
}

main().catch((err) => {
    console.error('❌ 자비스 시작 실패:', err);
    process.exit(1);
});
