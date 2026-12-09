/**
 * STABLE UI v3.0 — /브리핑 형식 고정 (사용자 요청으로 카드 한 장으로 압축)
 * 카드 하나에: 한 줄 결론 → 지수 3줄 → 🔥 핵심 이슈 → 📅 일정 → ⭐ 관심종목 → ✅ 체크포인트.
 * 숫자·일정·시세는 코드가 데이터로 직접 쓰고, AI는 결론·이슈·관심종목 코멘트·체크포인트 문장만 쓴다.
 * 사용자 명시 요청 없이 구성·문구를 바꾸지 말 것.
 */
const ROW_FLAGS = { kr: '🇰🇷', us: '🇺🇸', etc: '🌐' };
const DISCLAIMER = '투자 판단 참고용이며 매수·매도 권유가 아닙니다';

// "▼56.21 (-1.05%)" → "▼1.05%"
function shortChange(change) {
    const pct = String(change || '').match(/\(([+-]?[\d.,]+)%\)/);
    if (!pct) return '';
    return `${String(change).trim().startsWith('▼') ? '▼' : '▲'}${pct[1].replace(/^[+-]/, '')}%`;
}

function formatIndexRows(indices) {
    return Object.entries(ROW_FLAGS)
        .map(([row, flag]) => {
            const items = indices
                .filter((i) => i.row === row && i.data?.price)
                .map((i) => `${i.short || i.label} ${i.unit?.prefix || ''}${i.data.price}${i.unit?.suffix || ''} ${shortChange(i.data.change)}`.trim());
            return items.length ? `${flag} ${items.join(' · ')}` : null;
        })
        .filter(Boolean)
        .join('\n');
}

// 한국·미국 이슈를 나눠 쓴다 (한쪽이 비면 그 줄은 생략).
function formatIssues(issues) {
    const groups = [
        ['🇰🇷 **한국**', issues?.kr],
        ['🇺🇸 **미국**', issues?.us],
    ].filter(([, list]) => list?.length);
    if (!groups.length) return 'AI 분석을 만들지 못했어요. 지수와 일정만 참고해 주세요.';
    return groups
        .map(([label, list]) => [label, ...list.map((issue, i) => `${i + 1}. **${issue.title}**${issue.line ? ` — ${issue.line}` : ''}`)].join('\n'))
        .join('\n');
}

function eventTime(event, todayKey) {
    const time = (String(event.timeKst || '').match(/\d{2}:\d{2}/) || [])[0] || '종일';
    return event.dateKey === todayKey ? time : `내일 ${time}`;
}

// 같은 시각에 나오는 같은 종류 발표(예: FOMC 성명·전망·금리)는 한 줄로 묶는다.
function formatCalendar(calendar, todayKey) {
    if (calendar === null) return '일정 데이터를 불러오지 못했어요.';
    if (!calendar.length) return '다음 한국장 개장 전까지 주요 일정 없음';
    const groups = new Map();
    for (const e of calendar) {
        const key = `${e.dateKey} ${e.timeKst} ${e.category}`;
        if (!groups.has(key)) groups.set(key, []);
        groups.get(key).push(e);
    }
    return [...groups.values()]
        .map((group) => {
            const first = group[0];
            const title = group.length > 1 ? `${first.category} (${group.length}건)` : first.title;
            return `${eventTime(first, todayKey)} ${title} ⭐${first.importance}`;
        })
        .join('\n');
}

// 코멘트는 그 종목 관련 뉴스가 있을 때만 붙인다 (없는데 지어낸 코멘트는 버림).
function formatWatchlist(watchlist, comments = {}) {
    if (!watchlist?.length) return '등록된 관심종목 없음';
    return watchlist
        .map(({ name, quote, related }) => {
            const line = quote ? `${quote.isUp ? '🔺' : '🔻'} ${name} ${quote.price} ${quote.changePct}` : `▫️ ${name} 시세 조회 실패`;
            const comment = related?.length ? String(comments[name] || '').trim() : '';
            return comment ? `${line} — ${comment}` : line;
        })
        .join('\n');
}

// 카드 본문 (디스코드 embed description, 4096자 제한 안쪽)
function buildBriefingText({ analysis, indices, calendar, watchlist, todayKey }) {
    const parts = [
        `### ${analysis?.headline || '투자 브리핑'}`,
        formatIndexRows(indices),
        `**🔥 핵심 이슈**\n${formatIssues(analysis?.issues)}`,
        `**📅 일정**\n${formatCalendar(calendar, todayKey)}`,
        `**⭐ 관심종목**\n${formatWatchlist(watchlist, analysis?.watchlist)}`,
    ];
    if (analysis?.checkpoint) parts.push(`**✅ 체크포인트** ${analysis.checkpoint}`);
    return parts.filter(Boolean).join('\n\n');
}

module.exports = { DISCLAIMER, buildBriefingText };
