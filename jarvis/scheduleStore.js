// 자비스 예약 작업 저장소 (jarvis/data/schedules.json).
// 도구 서버(mcpServer.js, 메시지마다 뜨는 별도 프로세스)가 추가·삭제하고, 자비스 본 프로세스(scheduleRunner.js)가 파일 변경을 보고 다시 등록한다.
const fs = require('fs');
const path = require('path');

const DATA_FILE = path.join(__dirname, 'data', 'schedules.json');

function loadSchedules() {
    let list;
    try {
        list = JSON.parse(fs.readFileSync(DATA_FILE, 'utf8'));
    } catch (err) {
        if (err.code === 'ENOENT') return []; // 아직 파일이 없으면 빈 목록
        // 읽기에 실패했을 때 빈 목록으로 치면 새 예약 저장·정리 때 기존 예약이 전부 지워지므로 실패를 알린다.
        throw new Error(`예약 파일을 읽지 못했어요. 잠시 후 다시 시도해 주세요. (${err.message})`);
    }
    if (!Array.isArray(list)) throw new Error('예약 파일 형식이 올바르지 않아요 (배열이 아님).');
    return list;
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
