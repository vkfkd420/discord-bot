// 자비스 예약 작업 저장소 (jarvis/data/schedules.json).
// 도구 서버(mcpServer.js, 메시지마다 뜨는 별도 프로세스)가 추가·삭제하고, 자비스 본 프로세스(scheduleRunner.js)가 파일 변경을 보고 다시 등록한다.
const fs = require('fs');
const path = require('path');

const DATA_FILE = path.join(__dirname, 'data', 'schedules.json');

function loadSchedules() {
    try {
        const list = JSON.parse(fs.readFileSync(DATA_FILE, 'utf8'));
        return Array.isArray(list) ? list : [];
    } catch {
        return []; // 아직 파일이 없거나 깨졌으면 빈 목록
    }
}

function saveSchedules(list) {
    fs.mkdirSync(path.dirname(DATA_FILE), { recursive: true });
    // 쓰는 도중에 본 프로세스가 읽지 않도록 임시 파일에 쓰고 바꿔치기한다.
    const tmp = `${DATA_FILE}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(list, null, 2));
    fs.renameSync(tmp, DATA_FILE);
}

function newId() {
    return Math.random().toString(36).slice(2, 8);
}

module.exports = { DATA_FILE, loadSchedules, saveSchedules, newId };
