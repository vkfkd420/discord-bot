const cron = require('node-cron');
const { generateInvestmentBriefing } = require('./service/briefingGenerator');
const { sendBriefingToChannel } = require('./service/briefingDelivery');
const { sendDevIssuesToChannel } = require('./service/devIssueDelivery');
const { findOrCreateDailyThread } = require('./service/dailyThread');

const BRIEFING_THREAD_PREFIX = '📈 오늘의 주식 · ';

const BRIEFING_SCHEDULE = [
    { cron: '30 8 * * *', label: '08:30', greeting: '☀️ **오전 브리핑**' },
    { cron: '0 11 * * *', label: '11:00', greeting: '🕚 **11시 브리핑**' },
    { cron: '30 15 * * *', label: '15:30', greeting: '🔔 **장 마감 브리핑**' },
];

const DEV_ISSUE_SCHEDULE = [
    { cron: '0 0 * * *', label: '00:00' },
    { cron: '0 3 * * *', label: '03:00' },
    { cron: '0 6 * * *', label: '06:00' },
    { cron: '0 9 * * *', label: '09:00' },
    { cron: '0 12 * * *', label: '12:00' },
    { cron: '0 15 * * *', label: '15:00' },
    { cron: '0 18 * * *', label: '18:00' },
    { cron: '0 21 * * *', label: '21:00' },
];

async function sendDailyBriefing(client, { label, greeting }) {
    const channel = await client.channels.fetch(process.env.CHANNEL_ID).catch(() => null);
    if (!channel) {
        console.error('브리핑 채널을 찾을 수 없습니다. CHANNEL_ID를 확인하세요.');
        return;
    }

    try {
        const briefing = await generateInvestmentBriefing(label);
        const thread = await findOrCreateDailyThread(channel, {
            prefix: BRIEFING_THREAD_PREFIX,
            reason: '투자 브리핑',
        });
        const target = thread || channel;
        await target.send({ content: greeting });
        await sendBriefingToChannel(target, briefing);
        console.log(`[${new Date().toLocaleString('ko-KR')}] 브리핑 전송 완료 (${label})`);
    } catch (e) {
        console.error(`브리핑 전송 실패 (${label}):`, e.message);
    }
}

async function sendDailyDevIssues(client, { label }) {
    const channel = await client.channels
        .fetch(process.env.DEV_ISSUE_CHANNEL_ID || process.env.CHANNEL_ID)
        .catch(() => null);
    if (!channel) {
        console.error('개발 이슈 채널을 찾을 수 없습니다. DEV_ISSUE_CHANNEL_ID/CHANNEL_ID를 확인하세요.');
        return;
    }

    try {
        await sendDevIssuesToChannel(channel);
        console.log(`[${new Date().toLocaleString('ko-KR')}] 개발 이슈 전송 완료 (${label})`);
    } catch (e) {
        console.error(`개발 이슈 전송 실패 (${label}):`, e.message);
    }
}

function registerScheduler(client) {
    const opts = { timezone: 'Asia/Seoul' };

    for (const { cron: expr, label, greeting } of BRIEFING_SCHEDULE) {
        cron.schedule(expr, () => sendDailyBriefing(client, { label, greeting }), opts);
    }

    for (const { cron: expr, label } of DEV_ISSUE_SCHEDULE) {
        cron.schedule(expr, () => sendDailyDevIssues(client, { label }), opts);
    }

    const times = BRIEFING_SCHEDULE.map((s) => s.label).join(', ');
    const devTimes = DEV_ISSUE_SCHEDULE.map((s) => s.label).join(', ');
    console.log(`⏰ 스케줄러 등록 완료 (브리핑 ${times} / 개발 이슈 ${devTimes} Asia/Seoul)`);
}

module.exports = { registerScheduler, sendDailyBriefing };
