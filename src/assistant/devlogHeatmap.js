const WEEKS = 18;
const DAY_MS = 24 * 60 * 60 * 1000;
const WEEKDAY_LABELS = ['일', '월', '화', '수', '목', '금', '토'];
const LEVEL_CHARS = ['·', '░', '▒', '▓', '█'];

function dateKey(d) {
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function startOfDay(d) {
    const copy = new Date(d);
    copy.setHours(0, 0, 0, 0);
    return copy;
}

function addDays(d, days) {
    const copy = new Date(d);
    copy.setDate(copy.getDate() + days);
    return copy;
}

function levelFor(count, max) {
    if (count <= 0) return 0;
    if (max <= 0) return 1;
    const ratio = count / max;
    if (ratio > 0.75) return 4;
    if (ratio > 0.5) return 3;
    if (ratio > 0.25) return 2;
    return 1;
}

function buildHeatmap(events) {
    const counts = new Map();
    for (const event of events) {
        const key = dateKey(new Date(event.occurredAt));
        counts.set(key, (counts.get(key) ?? 0) + 1);
    }

    const today = startOfDay(new Date());
    let gridStart = addDays(today, -(WEEKS * 7 - 1));
    while (gridStart.getDay() !== 0) {
        gridStart = addDays(gridStart, -1);
    }

    const totalDays = Math.round((today.getTime() - gridStart.getTime()) / DAY_MS) + 1;
    const days = [];
    for (let i = 0; i < totalDays; i++) {
        const date = addDays(gridStart, i);
        days.push({ key: dateKey(date), count: counts.get(dateKey(date)) ?? 0 });
    }
    while (days.length % 7 !== 0) {
        days.push({ key: '', count: -1 });
    }

    const weeks = [];
    for (let i = 0; i < days.length; i += 7) {
        weeks.push(days.slice(i, i + 7));
    }

    const max = Math.max(0, ...days.map((d) => d.count));
    const totalActivity = days.reduce((sum, d) => sum + Math.max(0, d.count), 0);

    const lines = WEEKDAY_LABELS.map((label, weekday) => {
        const row = weeks
            .map((week) => {
                const day = week[weekday];
                if (!day || day.count === -1) return ' ';
                return LEVEL_CHARS[levelFor(day.count, max)];
            })
            .join('');
        return `${label} ${row}`;
    });

    return {
        grid: lines.join('\n'),
        totalActivity,
        rangeLabel: `${gridStart.toISOString().slice(0, 10)} ~ ${today.toISOString().slice(0, 10)}`,
    };
}

module.exports = { buildHeatmap };
