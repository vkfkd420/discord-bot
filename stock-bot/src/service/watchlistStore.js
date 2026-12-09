const fs = require('fs');
const path = require('path');

const DATA_FILE = path.join(__dirname, '../data/watchlist.json');
const MAX_ITEMS = 20;

function ensureFile() {
    const dir = path.dirname(DATA_FILE);
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
    if (!fs.existsSync(DATA_FILE)) {
        fs.writeFileSync(DATA_FILE, JSON.stringify({ users: {} }, null, 2));
    }
}

// 읽기에 실패했을 때 빈 목록으로 치고 저장하면 다른 사용자 관심목록까지 지워지므로, 실패는 그대로 알린다.
function readAll() {
    ensureFile();
    try {
        return JSON.parse(fs.readFileSync(DATA_FILE, 'utf-8'));
    } catch (err) {
        throw new Error(`관심목록 파일을 읽지 못했습니다. 잠시 후 다시 시도해 주세요. (${err.message})`);
    }
}

// 보여 주기만 하는 곳은 읽기에 실패해도 빈 목록으로 넘어간다 (저장은 하지 않으므로 데이터는 그대로).
function readAllOrEmpty() {
    try {
        return readAll();
    } catch (err) {
        console.error('[관심목록]', err.message);
        return { users: {} };
    }
}

// 자비스 도구 서버는 메시지마다 다른 프로세스라, 쓰는 도중에 읽지 않도록 임시 파일에 쓰고 바꿔치기한다.
function writeAll(data) {
    ensureFile();
    const tmp = `${DATA_FILE}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(data, null, 2));
    fs.renameSync(tmp, DATA_FILE);
}

function itemKey(item) {
    return item.kind === 'kr' ? `kr:${item.code}` : `us:${item.ticker}`;
}

function getUserWatchlist(userId) {
    const data = readAllOrEmpty();
    return data.users[userId] || [];
}

function addToWatchlist(userId, item) {
    const data = readAll();
    const list = data.users[userId] || [];
    const key = itemKey(item);

    if (list.some((entry) => itemKey(entry) === key)) {
        return { ok: false, reason: 'duplicate', item: list.find((e) => itemKey(e) === key) };
    }

    if (list.length >= MAX_ITEMS) {
        return { ok: false, reason: 'limit', count: list.length };
    }

    const entry = { ...item, addedAt: new Date().toISOString() };
    data.users[userId] = [...list, entry];
    writeAll(data);
    return { ok: true, item: entry, count: data.users[userId].length };
}

function removeFromWatchlist(userId, item) {
    const data = readAll();
    const list = data.users[userId] || [];
    const key = itemKey(item);
    const next = list.filter((entry) => itemKey(entry) !== key);

    if (next.length === list.length) {
        return { ok: false, reason: 'not_found' };
    }

    data.users[userId] = next;
    writeAll(data);
    return { ok: true, count: next.length };
}

// 브리핑용: 모든 사용자의 관심종목을 중복 없이 모은다 (디스코드 ID가 아닌 테스트용 키는 제외).
function getAllWatchlistItems() {
    const seen = new Map();
    for (const [userId, list] of Object.entries(readAllOrEmpty().users || {})) {
        if (!/^\d+$/.test(userId)) continue;
        for (const item of list || []) {
            if (!seen.has(itemKey(item))) seen.set(itemKey(item), item);
        }
    }
    return [...seen.values()];
}

module.exports = {
    MAX_ITEMS,
    itemKey,
    getUserWatchlist,
    getAllWatchlistItems,
    addToWatchlist,
    removeFromWatchlist,
};
