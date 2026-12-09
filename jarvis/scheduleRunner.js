// 예약 작업 실행기 (자비스 본 프로세스에서 돈다).
// schedules.json을 읽어 node-cron에 등록하고, 파일이 바뀌면(도구로 추가·삭제) 다시 등록한다.
// 시각이 되면 등록된 요청을 자비스 에이전트로 실행해서, 등록한 채널에 멘션과 함께 답을 올린다.
const fs = require('fs');
const cron = require('node-cron');
const { DATA_FILE, loadSchedules, saveSchedules } = require('./scheduleStore');

const MAX_MESSAGE_LENGTH = 1900;
const tasks = new Map(); // id → { task, key }
const running = new Set();

function splitMessage(text) {
    const chunks = [];
    for (let i = 0; i < text.length; i += MAX_MESSAGE_LENGTH) chunks.push(text.slice(i, i + MAX_MESSAGE_LENGTH));
    return chunks.length ? chunks : [''];
}

async function runSchedule(client, agent, item) {
    if (running.has(item.id)) return; // 앞선 실행이 아직 안 끝났으면 건너뛴다.
    running.add(item.id);
    try {
        const channel = await client.channels.fetch(item.channelId);
        if (!channel?.isTextBased()) throw new Error('채널을 찾지 못했어요.');
        await channel.sendTyping().catch(() => {});

        const { reply, afterReply } = await agent(
            `[예약 작업 "${item.title}" 자동 실행] ${item.prompt}`,
            { userId: item.userId, channelId: item.channelId, scheduled: true },
            [],
        );

        const chunks = splitMessage(reply);
        const first = await channel.send(`<@${item.userId}> ⏰ **${item.title}**\n${chunks[0]}`);
        for (const chunk of chunks.slice(1)) await channel.send(chunk);

        // 카드(views.js)는 message.reply / message.channel / message.author를 쓰므로 첫 메시지를 그대로 넘긴다.
        if (afterReply) {
            const target = { author: { id: item.userId }, channel, reply: (payload) => first.reply(payload) };
            await afterReply(target).catch((err) => console.error('[예약 작업] 카드 전송 실패:', err.message));
        }
    } catch (err) {
        console.error(`[예약 작업] ${item.id} ${item.title} 실행 실패:`, err.message);
        try {
            const channel = await client.channels.fetch(item.channelId);
            await channel.send(`<@${item.userId}> ⚠️ 예약 작업 **${item.title}** 실행에 실패했어요: ${err.message}`);
        } catch { /* 채널도 못 찾으면 로그만 남긴다 */ }
    } finally {
        running.delete(item.id);
        if (item.once) {
            try {
                saveSchedules(loadSchedules().filter((s) => s.id !== item.id));
            } catch (err) {
                console.error(`[예약 작업] 한 번 실행한 예약 ${item.id} 정리 실패:`, err.message);
            }
        }
    }
}

function sync(client, agent) {
    let list;
    try {
        list = loadSchedules();
    } catch (err) {
        // 파일을 못 읽었을 때는 지금 등록된 예약을 그대로 두고 다음 변경 때 다시 읽는다.
        console.error('[예약 작업]', err.message);
        return;
    }
    const seen = new Set();
    for (const item of list) {
        const key = `${item.cron}|${item.prompt}|${item.channelId}|${item.once}`;
        seen.add(item.id);
        const existing = tasks.get(item.id);
        if (existing && existing.key === key) continue;
        if (existing) existing.task.stop();
        if (!cron.validate(item.cron)) {
            console.error(`[예약 작업] ${item.id} cron 식 오류로 건너뜀: ${item.cron}`);
            continue;
        }
        const task = cron.schedule(item.cron, () => runSchedule(client, agent, item), { timezone: 'Asia/Seoul' });
        tasks.set(item.id, { task, key });
    }
    for (const [id, { task }] of tasks) {
        if (!seen.has(id)) {
            task.stop();
            tasks.delete(id);
        }
    }
    console.log(`⏰ 예약 작업 ${tasks.size}개 등록됨`);
}

function startScheduleRunner(client, agent) {
    sync(client, agent);
    // 도구 서버는 다른 프로세스라 파일 변경으로 알아챈다 (Windows에서도 안정적인 폴링 방식).
    fs.watchFile(DATA_FILE, { interval: 2000 }, () => sync(client, agent));
}

module.exports = { startScheduleRunner };
