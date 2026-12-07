function todayLabel() {
    return new Date().toLocaleDateString('ko-KR', { timeZone: 'Asia/Seoul', month: 'long', day: 'numeric' });
}

// prefix로 시작하는 스레드/고정 메시지만 건드리므로, 같은 채널에서 여러 종류의 일일 스레드가 공존해도 서로 정리하지 않는다.
async function archiveOtherThreads(channel, prefix, keepName) {
    try {
        const active = await channel.threads.fetchActive();
        const stale = active.threads.filter((t) => t.name.startsWith(prefix) && t.name !== keepName);
        for (const thread of stale.values()) {
            if (process.env.DEV_ISSUE_USER_ID) {
                await thread.members.remove(process.env.DEV_ISSUE_USER_ID).catch(() => {});
            }
            await thread.setArchived(true, '최신 일일 스레드로 교체').catch(() => {});
        }
    } catch (e) {
        console.error(`이전 일일 스레드 정리 실패 (${prefix.trim()}):`, e.message);
    }
}

async function unpinOtherAnchors(channel, prefix, keepMessageId) {
    try {
        const { items } = await channel.messages.fetchPins();
        const stale = items
            .map((i) => i.message)
            .filter((m) => m.author?.id === channel.client.user.id && m.content.startsWith(prefix) && m.id !== keepMessageId);
        for (const message of stale) {
            await message.unpin('최신 일일 스레드로 교체').catch(() => {});
        }
    } catch (e) {
        console.error(`이전 고정 메시지 해제 실패 (${prefix.trim()}):`, e.message);
    }
}

// 오늘 날짜 스레드를 찾고, 없으면 안내 메시지(고정)에서 새로 만든다. 새로 만들 때 이전 날짜 스레드는 정리한다.
async function findOrCreateDailyThread(channel, { prefix, reason }) {
    if (typeof channel.threads?.create !== 'function') return null;

    const threadName = `${prefix}${todayLabel()}`;

    try {
        const active = await channel.threads.fetchActive();
        const existing = active.threads.find((t) => t.name === threadName);
        if (existing) {
            await archiveOtherThreads(channel, prefix, threadName);
            return existing;
        }
    } catch (e) {
        console.error(`일일 스레드 조회 실패 (${prefix.trim()}):`, e.message);
    }

    let anchor = null;
    let created = null;
    try {
        anchor = await channel.send({ content: `${threadName}\n아래 스레드에서 업데이트를 확인하세요 👇` });
        created = await anchor.startThread({ name: threadName, autoArchiveDuration: 1440, reason });
        await anchor.pin('일일 스레드 고정').catch((e) => console.error('일일 스레드 고정 실패:', e.message));

        if (process.env.DEV_ISSUE_USER_ID) {
            await created.members
                .add(process.env.DEV_ISSUE_USER_ID)
                .catch((e) => console.error('일일 스레드 자동 참여 실패:', e.message));
        }
    } catch (e) {
        console.error(`일일 스레드 생성 실패, 채널에 직접 전송 (${prefix.trim()}):`, e.message);
        return null;
    }

    await archiveOtherThreads(channel, prefix, threadName);
    await unpinOtherAnchors(channel, prefix, anchor.id);
    return created;
}

module.exports = { findOrCreateDailyThread };
