const { fetchDevIssues } = require('../utils/fetchDevIssues');
const { summarizeDevIssues } = require('./devIssueSummarizer');
const { buildDigestPayload } = require('../ui/devIssueView');
const { saveDigest } = require('./devIssueStore');
const { findOrCreateDailyThread } = require('./dailyThread');

const THREAD_PREFIX = '🗞️ 오늘의 이슈 · ';

// 수집 결과는 15분 동안 같은 것을 돌려주므로(fetchDevIssues 캐시), 그동안은 AI 요약도 다시 만들지 않는다.
let lastDigest = null;

async function generateDevIssueDigest({ perCategory = 3 } = {}) {
    const { all } = await fetchDevIssues({ perCategory });
    if (!all.length) return [];
    if (lastDigest && lastDigest.source === all) return lastDigest.issues;
    const issues = await summarizeDevIssues(all);
    lastDigest = { source: all, issues };
    return issues;
}

async function sendDevIssuesToChannel(channel) {
    const issues = await generateDevIssueDigest();
    if (!issues.length) {
        await channel.send({ content: '❌ 개발자/AI 이슈를 불러오지 못했습니다.' });
        return;
    }

    const thread = await findOrCreateDailyThread(channel, {
        prefix: THREAD_PREFIX,
        reason: '개발자·시사 이슈 다이제스트',
    });
    const target = thread || channel;

    const updatedAt = Date.now();
    const message = await target.send(buildDigestPayload(issues, { updatedAt }));
    saveDigest(message.id, issues, updatedAt);
}

module.exports = { generateDevIssueDigest, sendDevIssuesToChannel };
