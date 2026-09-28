const PRIORITY_LABEL = { high: '🔴 높음', normal: '🟡 보통', low: '⚪ 낮음' };

function parseWorklog(content) {
    if (!content) return null;
    try {
        const parsed = JSON.parse(content);
        if (!parsed || typeof parsed !== 'object' || typeof parsed.commits !== 'number') {
            return null;
        }
        return {
            commits: parsed.commits ?? 0,
            files: parsed.files ?? 0,
            aiQuestions: parsed.aiQuestions ?? 0,
            errors: parsed.errors ?? 0,
            summary: parsed.summary ?? '',
            troubleshooting: parsed.troubleshooting ?? '',
            tomorrow: parsed.tomorrow ?? '',
            note: parsed.note ?? '',
        };
    } catch {
        return null;
    }
}

function formatDueDate(dueDate) {
    if (!dueDate) return null;
    return dueDate.slice(5, 10).replace('-', '/');
}

function truncate(text, max = 90) {
    return text.length > max ? `${text.slice(0, max)}...` : text;
}

const PRIORITY_ORDER = { high: 0, normal: 1, low: 2 };

function sortActiveTodos(todos) {
    return [...todos].sort((a, b) => {
        if (a.priority !== b.priority) {
            return PRIORITY_ORDER[a.priority] - PRIORITY_ORDER[b.priority];
        }
        const aDue = a.dueDate ?? '';
        const bDue = b.dueDate ?? '';
        if (aDue !== bDue) {
            if (!aDue) return 1;
            if (!bDue) return -1;
            return aDue.localeCompare(bDue);
        }
        return a.createdAt.localeCompare(b.createdAt);
    });
}

module.exports = { PRIORITY_LABEL, parseWorklog, formatDueDate, truncate, sortActiveTodos };
