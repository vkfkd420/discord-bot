const { fetchDevIssues } = require('../utils/fetchDevIssues');
const { summarizeDevIssues } = require('./devIssueSummarizer');
const { buildDevIssuePayloads } = require('../ui/devIssueView');

async function generateDevIssueDigest({ perCategory = 3 } = {}) {
    const { all } = await fetchDevIssues({ perCategory });
    if (!all.length) return [];
    return summarizeDevIssues(all);
}

function todayLabel() {
    const now = new Date();
    return now.toLocaleDateString('ko-KR', { timeZone: 'Asia/Seoul', month: 'long', day: 'numeric' });
}

function nowLabel() {
    const now = new Date();
    return now.toLocaleTimeString('ko-KR', { timeZone: 'Asia/Seoul', hour: '2-digit', minute: '2-digit', hour12: false });
}

const THREAD_PREFIX = '🗞️ 오늘의 이슈 · ';

async function archiveOtherDevIssueThreads(channel, keepName) {
    try {
        const active = await channel.threads.fetchActive();
        const stale = active.threads.filter((t) => t.name.startsWith(THREAD_PREFIX) && t.name !== keepName);
        for (const thread of stale.values()) {
            if (process.env.DEV_ISSUE_USER_ID) {
                await thread.members.remove(process.env.DEV_ISSUE_USER_ID).catch(() => {});
            }
            await thread.setArchived(true, '최신 이슈 스레드로 교체').catch(() => {});
        }
    } catch (e) {
        console.error('이전 개발 이슈 스레드 정리 실패:', e.message);
    }
}

async function unpinOtherDevIssueAnchors(channel, keepMessageId) {
    try {
        const { items } = await channel.messages.fetchPins();
        const stale = items
            .map((i) => i.message)
            .filter(
                (m) => m.author?.id === channel.client.user.id && m.content.startsWith(THREAD_PREFIX) && m.id !== keepMessageId
            );
        for (const message of stale) {
            await message.unpin('최신 이슈 스레드로 교체').catch(() => {});
        }
    } catch (e) {
        console.error('이전 개발 이슈 고정 메시지 해제 실패:', e.message);
    }
}

async function findOrCreateTodayThread(channel) {
    if (typeof channel.threads?.create !== 'function') return null;

    const threadName = `${THREAD_PREFIX}${todayLabel()}`;

    try {
        const active = await channel.threads.fetchActive();
        const existing = active.threads.find((t) => t.name === threadName);
        if (existing) {
            await archiveOtherDevIssueThreads(channel, threadName);
            return existing;
        }
    } catch (e) {
        console.error('개발 이슈 스레드 조회 실패:', e.message);
    }

    let anchor = null;
    let created = null;
    try {
        anchor = await channel.send({ content: `${threadName}\n아래 스레드에서 업데이트를 확인하세요 👇` });
        created = await anchor.startThread({
            name: threadName,
            autoArchiveDuration: 1440,
            reason: '개발자·시사 이슈 다이제스트',
        });
        await anchor.pin('오늘의 이슈 스레드 고정').catch((e) => console.error('이슈 스레드 고정 실패:', e.message));

        if (process.env.DEV_ISSUE_USER_ID) {
            await created.members
                .add(process.env.DEV_ISSUE_USER_ID)
                .catch((e) => console.error('이슈 스레드 자동 참여 실패:', e.message));
        }
    } catch (e) {
        console.error('개발 이슈 스레드 생성 실패, 채널에 직접 전송:', e.message);
        return null;
    }

    await archiveOtherDevIssueThreads(channel, threadName);
    await unpinOtherDevIssueAnchors(channel, anchor.id);
    return created;
}

async function sendDevIssuesToChannel(channel) {
    const issues = await generateDevIssueDigest();
    if (!issues.length) {
        await channel.send({ content: '❌ 개발자/AI 이슈를 불러오지 못했습니다.' });
        return;
    }

    const payloads = buildDevIssuePayloads(issues);
    const thread = await findOrCreateTodayThread(channel);
    const target = thread || channel;

    await target.send({ content: `⏰ **${nowLabel()} 업데이트**` });
    for (const payload of payloads) {
        await target.send(payload);
    }
}

module.exports = { generateDevIssueDigest, sendDevIssuesToChannel };
