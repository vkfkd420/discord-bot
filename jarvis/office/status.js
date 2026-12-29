// 민사이공 사무실 화면(office3d.html)에 보여 줄 봇들의 지금 상태. 메모리에만 두고, 재시작하면 비워진다.
// 봇 코드에서는 startJob()으로 일을 시작하고 job.set()으로 단계를 바꾸고 job.end()로 끝낸다.
// 단계: desk(책상에서 일하기) | news(기사 찾기) | draw(그림 그리기) | meet(회의 탁자, 말하는 봇만 text가 있다)
const BOOT = Date.now();
const MAX_LOG = 30;

const jobs = new Map(); // id → { id, bot, stage, text, step, total }
const log = []; // { n, at, bot, text }
const handoffs = []; // { n, to }
const trips = []; // { n } 자비스가 지하방에 보고서를 받으러 간 일
let seq = 0;

const short = (text, max = 40) => {
    const t = String(text || '').replace(/\s+/g, ' ').trim();
    return t.length > max ? `${t.slice(0, max)}…` : t;
};

function note(bot, text) {
    log.push({ n: ++seq, at: Date.now(), bot, text: short(text, 80) });
    if (log.length > MAX_LOG) log.shift();
}

function startJob(bot, stage, text) {
    const id = ++seq;
    jobs.set(id, { id, bot, stage, text });
    return {
        // step/total: 여러 장 중 몇 번째인지 (그림 그리기)
        set(nextStage, nextText, step, total) {
            if (jobs.has(id)) jobs.set(id, { id, bot, stage: nextStage, text: nextText, step, total });
        },
        // 여러 번 불러도 처음 한 번만 기록한다. 글을 안 주면 조용히 끝낸다.
        end(logText) {
            if (jobs.delete(id) && logText) note(bot, logText);
        },
    };
}

// 자비스가 다른 봇에게 일을 넘겼다. to: 'friday' | 'edith'
function handoff(to) {
    handoffs.push({ n: ++seq, to });
    if (handoffs.length > 5) handoffs.shift();
    note('jarvis', `${to === 'edith' ? '이디스' : '프라이데이'}에게 일을 넘겼어요`);
}

// 자비스가 지하방에서 투자 대결 보고서를 받아 온다.
function trip() {
    trips.push({ n: ++seq });
    if (trips.length > 5) trips.shift();
    note('jarvis', '지하방에 보고서를 받으러 갔어요');
}

const snapshot = () => ({ boot: BOOT, seq, jobs: [...jobs.values()], log, handoffs, trips });

module.exports = { startJob, note, handoff, trip, snapshot, short };
