const fs = require('fs');
const path = require('path');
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

// 자동 게시를 마지막으로 보낸 날짜·시각. 자비스가 꺼져 있던 동안 놓친 게시를 켜진 뒤 한 번 보내는 데 쓴다.
const STATE_FILE = path.join(__dirname, 'data', 'autopost-state.json');

function kstNow() {
    const s = new Date().toLocaleString('sv-SE', { timeZone: 'Asia/Seoul' });
    return { date: s.slice(0, 10), time: s.slice(11, 16) };
}

function readState() {
    try {
        return JSON.parse(fs.readFileSync(STATE_FILE, 'utf8'));
    } catch {
        return null; // 처음 실행이거나 읽지 못하면 기록 없음
    }
}

function markSent(kind, label) {
    try {
        const state = readState() || {};
        state[kind] = `${kstNow().date} ${label}`;
        const tmp = `${STATE_FILE}.${process.pid}.tmp`;
        fs.writeFileSync(tmp, JSON.stringify(state, null, 2));
        fs.renameSync(tmp, STATE_FILE);
    } catch (err) {
        console.error('[자동 게시] 기록 저장 실패:', err.message);
    }
}

// 채널을 못 찾은 이유가 로그인 문제인지 설정 문제인지 구분해서 남긴다.
function logNoChannel(client, what, envName) {
    if (!client.isReady()) console.error(`${what}을(를) 보내지 못했습니다: 디스코드에 로그인되어 있지 않습니다.`);
    else console.error(`${what} 채널을 찾을 수 없습니다. ${envName}를 확인하세요.`);
}

async function sendDailyBriefing(client, { label, greeting }) {
    const channel = await client.channels.fetch(process.env.CHANNEL_ID).catch(() => null);
    if (!channel) {
        logNoChannel(client, '브리핑', 'CHANNEL_ID');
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
        markSent('briefing', label);
    } catch (e) {
        console.error(`브리핑 전송 실패 (${label}):`, e.message);
    }
}

async function sendDailyDevIssues(client, { label }) {
    const channel = await client.channels
        .fetch(process.env.DEV_ISSUE_CHANNEL_ID || process.env.CHANNEL_ID)
        .catch(() => null);
    if (!channel) {
        logNoChannel(client, '개발 이슈', 'DEV_ISSUE_CHANNEL_ID/CHANNEL_ID');
        return;
    }

    try {
        await sendDevIssuesToChannel(channel);
        console.log(`[${new Date().toLocaleString('ko-KR')}] 개발 이슈 전송 완료 (${label})`);
        markSent('devIssue', label);
    } catch (e) {
        console.error(`개발 이슈 전송 실패 (${label}):`, e.message);
    }
}

// 오늘 지나간 시각 중 가장 최근 것 (아직 하나도 안 지났으면 null — 어제 것은 다시 보내지 않는다)
function latestPassedSlot(schedule) {
    const { time } = kstNow();
    const passed = schedule.filter((s) => s.label <= time);
    return passed.length ? passed[passed.length - 1] : null;
}

// 켜진 뒤(로그인 완료 후) 한 번: 가장 최근 시각의 게시를 아직 안 보냈으면 지금 보낸다.
// 기록이 아예 없으면(처음 실행) 보내지 않고 지금 상태만 기록한다 — 재시작할 때마다 올라가지 않게.
async function catchUpMissedPosts(client) {
    const state = readState();
    const { date } = kstNow();
    const jobs = [
        { kind: 'briefing', slot: latestPassedSlot(BRIEFING_SCHEDULE) },
        { kind: 'devIssue', slot: latestPassedSlot(DEV_ISSUE_SCHEDULE) },
    ];
    for (const { kind, slot } of jobs) {
        if (!slot) continue;
        if (!state) {
            markSent(kind, slot.label);
            continue;
        }
        if (state[kind] && state[kind] >= `${date} ${slot.label}`) continue;
        console.log(`[자동 게시] 꺼져 있던 동안 놓친 ${kind === 'briefing' ? '브리핑' : '개발 이슈'}(${slot.label})를 지금 보냅니다.`);
        if (kind === 'briefing') {
            await sendDailyBriefing(client, { label: slot.label, greeting: `${slot.greeting} (늦게 보냄 · 원래 ${slot.label})` });
        } else {
            await sendDailyDevIssues(client, { label: slot.label });
        }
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

    const catchUp = () => catchUpMissedPosts(client).catch((err) => console.error('[자동 게시] 놓친 게시 처리 실패:', err.message));
    if (client.isReady()) catchUp();
    else client.once('ready', catchUp);
}

module.exports = { registerScheduler, sendDailyBriefing };
