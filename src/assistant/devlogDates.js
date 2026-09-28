function toDateKey(date) {
    return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}

function addDays(dateKey, delta) {
    const [y, m, d] = dateKey.split('-').map(Number);
    return toDateKey(new Date(y, m - 1, d + delta));
}

function presetRange(preset) {
    const today = toDateKey(new Date());
    const dow = new Date().getDay();

    switch (preset) {
        case 'week':
            return [addDays(today, -dow), today];
        case 'lastWeek': {
            const lastSunday = addDays(today, -dow - 7);
            return [lastSunday, addDays(lastSunday, 6)];
        }
        case 'month': {
            const now = new Date();
            const start = toDateKey(new Date(now.getFullYear(), now.getMonth(), 1));
            return [start, today];
        }
        case 'lastMonth': {
            const now = new Date();
            const start = toDateKey(new Date(now.getFullYear(), now.getMonth() - 1, 1));
            const end = toDateKey(new Date(now.getFullYear(), now.getMonth(), 0));
            return [start, end];
        }
        default:
            return [today, today];
    }
}

module.exports = { toDateKey, addDays, presetRange };
