const { parsed: jarvisEnv = {} } = require('dotenv').config();
const path = require('path');
const cron = require('node-cron');
const { startAssistantBot } = require('../stock-bot/src/assistant/bot');
const { registerScheduler } = require('../stock-bot/src/scheduler');
const { updateStockCache } = require('../stock-bot/src/service/stockSearch');
const devIssueCommand = require('../stock-bot/src/commands/devissue');
const { CARD_BUTTON_PREFIX } = require('../stock-bot/src/ui/devIssueView');
const { runCliAgent } = require('./claudeCli');
const { getEnabledModules } = require('./modules');
const { startScheduleRunner } = require('./scheduleRunner');
const confirm = require('./confirm');
const worklogCard = require('./worklogCard');
const { startHelperBot } = require('./helper');
const { startBlogBot, MEETING_CRON } = require('./blogBot');
const morningBrief = require('./morningBrief');
const contest = require('./trader/contest');
const stockContest = require('./stocks/contest');
const projects = require('./projects');
const weekly = require('./projects/weekly');
const council = require('./council');
const office = require('./office/status');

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
// 버튼·카드 처리 중 디스코드 API 오류 하나로 봇 전체가 꺼지지 않게 기록만 한다.
process.on('unhandledRejection', (err) => console.error('[처리되지 않은 오류]', err?.stack || err));
process.on('exit', stopModules);
process.on('SIGINT', () => process.exit(0));
process.on('SIGTERM', () => process.exit(0));

const briefClients = {}; // 아침 브리핑을 올릴 봇들 { jarvis, friday, edith }

// 답을 준비하는 동안 사무실 화면(office/)에 일하는 모습으로 보이게 한다.
async function jarvisAgent(raw, context = {}, history) {
    // @자비스를 고를 때 봇 대신 같은 이름의 역할이 골라지면 <@&숫자>가 남는다. 지워야 부탁한 말을 알아듣는다.
    const text = raw.replace(/<@&\d+>/g, '').trim() || '안녕';
    if (morningBrief.isBriefRequest(text)) {
        const [mine, ...others] = await morningBrief.makeBrief(MEETING_CRON);
        const messages = [...(history || []), { role: 'user', content: text }, { role: 'assistant', content: [mine, ...others].map((p) => p.text).join('\n\n') }];
        return { reply: mine.text, messages, afterReply: () => morningBrief.sendParts(briefClients, context.channelId, others) };
    }
    if (contest.isContestRequest(text)) {
        const reply = contest.report(await contest.tick());
        return { reply, messages: [...(history || []), { role: 'user', content: text }, { role: 'assistant', content: reply }] };
    }
    if (stockContest.isStockContestRequest(text)) {
        const reply = stockContest.report(await stockContest.latest());
        return { reply, messages: [...(history || []), { role: 'user', content: text }, { role: 'assistant', content: reply }] };
    }
    if (weekly.isWeeklyRequest(text)) {
        const reply = await weekly.run();
        return { reply, messages: [...(history || []), { role: 'user', content: text }, { role: 'assistant', content: reply }] };
    }
    if (council.isCouncilRequest(text)) {
        const reply = '네, 경영 회의를 열게요.';
        const afterReply = async (message) => { council.run(message.channel); }; // 몇 분 걸리므로 기다리지 않는다
        return { reply, messages: [...(history || []), { role: 'user', content: text }, { role: 'assistant', content: reply }], afterReply };
    }
    const title = context.scheduled && /^\[예약 작업 "(.*?)" 자동 실행\]/.exec(text)?.[1];
    const job = office.startJob('jarvis', 'desk', title ? `예약 작업 하는 중: ${office.short(title, 25)}` : '답변 준비하는 중…');
    try {
        const result = await runCliAgent(text, { ...context, onProject: (p) => job.open(p.id, `${office.short(p.name, 25)} 자료 찾아보는 중`) }, history);
        job.end(title ? `예약 작업 "${title}"을(를) 마쳤어요` : '질문에 답했어요');
        return result;
    } catch (err) {
        job.end(title ? `예약 작업 "${title}"을(를) 하지 못했어요` : '질문에 답하지 못했어요');
        throw err;
    }
}

async function main() {
    const modules = getEnabledModules();
    console.log(`🧩 자비스 모듈: ${modules.map((m) => m.label).join(', ') || '(없음)'}`);

    for (const mod of modules) {
        if (!mod.start) continue;
        const stop = await mod.start({ excludeEnv: Object.keys(jarvisEnv) });
        if (stop) stopFns.push(stop);
    }

    const client = startAssistantBot({
        token: process.env.JARVIS_DISCORD_TOKEN,
        tokenName: 'JARVIS_DISCORD_TOKEN',
        agent: jarvisAgent,
        allowedUserIds,
        label: 'Claude 구독 비서',
        greeting: '네, 말씀하세요!',
        // 재시작해도 최근 대화를 이어 가도록 파일에 저장 (Git 제외 폴더)
        historyFile: path.join(__dirname, 'data', 'conversations.json'),
    });

    if (!client) process.exit(1);

    // 주식봇이 하던 자동 게시(브리핑 08:30·11:00·15:30, 이슈 3시간마다)와 매일 08:00 종목 목록 갱신을 자비스가 맡는다.
    // 주식봇(npm start)도 같이 켜 두면 두 번씩 올라가니 주식봇은 끈다.
    cron.schedule('0 8 * * *', () => updateStockCache(), { timezone: 'Asia/Seoul' });
    registerScheduler(client);

    // 자비스가 일을 넘기는 보조봇 (FRIDAY_DISCORD_TOKEN이 있을 때만, helper.config.js)
    const helperClient = startHelperBot({ jarvisClient: client, allowedUserIds });
    // 네이버 블로그 글쓰기 봇 (EDITH_DISCORD_TOKEN이 있을 때만, blogBot.js)
    const blogClient = startBlogBot({ jarvisClient: client, helperClient, allowedUserIds });
    // 평일 아침 브리핑 (BRIEF_CHANNEL_ID가 있을 때만, morningBrief.js)
    Object.assign(briefClients, { jarvis: client, friday: helperClient, edith: blogClient });
    morningBrief.startMorningBrief({ clients: briefClients, userId: allowedUserIds[0], meetingCron: MEETING_CRON });

    // 연결한 프로젝트 파악·진단 보고 (projects/, 연결은 npm run project). 프라이데이가 없으면 자비스가 올린다.
    projects.startProjects({ client: helperClient || client, allowedUserIds });

    // 매주 월요일 20:00 경영 회의: 클로드·GPT·제미나이 (council/)
    council.startCouncil({ client, allowedUserIds });

    // 비트코인 가상 매매 대결 (trader/contest.js, 실제 돈은 쓰지 않음)
    contest.startContest(client);
    // 주식 가상 투자 대결 (stocks/contest.js, 실제 돈은 쓰지 않음)
    stockContest.startStockContest(client);

    // 대화로 등록한 예약 작업(modules/schedule.js)을 실행한다. 예약 모듈을 끈 경우에는 돌리지 않는다.
    if (modules.some((m) => m.name === 'schedule')) {
        client.once('ready', () => startScheduleRunner(client, jarvisAgent));
    }

    // 이슈 카드 ◀ ▶ 넘김 버튼 (자동 게시·자비스 답변 카드 공통, 주식봇 index.js와 같은 처리)
    client.on('interactionCreate', async (interaction) => {
        // 위험한 작업 승인 버튼 (confirm.js)
        if (interaction.isButton() && interaction.customId.startsWith(confirm.BUTTON_PREFIX)) {
            try {
                await confirm.handleConfirm(interaction, modules);
            } catch (err) {
                console.error('[승인] 처리 실패:', err.message);
            }
            return;
        }
        // 업무일지 카드 ◀ ▶ 넘김 버튼 (worklogCard.js)
        if (interaction.isButton() && interaction.customId.startsWith(worklogCard.BUTTON_PREFIX)) {
            try {
                await worklogCard.handleWorklogCard(interaction);
            } catch (err) {
                console.error('[업무일지] 카드 넘기기 처리 실패:', err.message);
            }
            return;
        }
        if (!interaction.isButton() || !interaction.customId.startsWith(CARD_BUTTON_PREFIX)) return;
        try {
            await devIssueCommand.handleCard(interaction);
        } catch (err) {
            console.error('[개발이슈] 카드 넘기기 처리 실패:', err.message);
        }
    });
}

main().catch((err) => {
    console.error('❌ 자비스 시작 실패:', err);
    process.exit(1);
});
