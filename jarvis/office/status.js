// 민사이공 사무실 화면(office3d.html)에 보여 줄 봇들의 지금 상태. 메모리에만 두고, 재시작하면 비워진다.
// 봇 코드에서는 startJob()으로 일을 시작하고 job.set()으로 단계를 바꾸고 job.end()로 끝낸다.
// bot이 'claude'·'gpt'·'gemini'면 경영 회의에 온 손님 AI다 (council/). 회의 탁자에만 앉는다.
// bot이 'mini'면 프로젝트를 정리하는 미니로봇의 일이다. 끝나면 프라이데이에게 보고하러 간다.
// 단계: files(미니로봇에게 프로젝트 자료 받기, project를 함께 넘긴다) | desk(책상에서 일하기) | news(기사 찾기) | draw(그림 그리기) | meet(회의 탁자, 말하는 봇만 text가 있다)
const BOOT = Date.now();
const MAX_LOG = 30;

const jobs = new Map(); // id → { id, bot, stage, text, step, total }
const log = []; // { n, at, bot, text }
const handoffs = []; // { n, to }
const visits = []; // { n, projects } 프라이데이가 1.5층에 올라가 로봇들의 보고를 들은 일
const reports = []; // { n, project, text } 미니로봇이 일을 마치고 프라이데이에게 보고한 일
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

// project: 연결한 프로젝트 id. 있으면 화면에서 미니로봇이 그 프로젝트 자료를 가져온다.
function startJob(bot, stage, text, project) {
    const id = ++seq;
    let fetches = 1; // 자료를 꺼내러 간 횟수. files 단계가 짧게 지나가도 화면이 놓치지 않는다
    const put = (more) => jobs.set(id, { id, bot, ...more, ...(project && { project, fetches }) });
    put({ stage, text });
    return {
        // step/total: 여러 장 중 몇 번째인지 (그림 그리기)
        set(nextStage, nextText, step, total) {
            if (!jobs.has(id)) return;
            if (nextStage === 'files') fetches += 1;
            put({ stage: nextStage, text: nextText, step, total });
        },
        // 일하다가 연결한 프로젝트의 자료를 찾아본다 (질문에 답할 때)
        open(projectId, nextText) {
            if (!jobs.has(id)) return;
            fetches = project === projectId ? fetches + 1 : 1;
            project = projectId;
            put({ stage: 'files', text: nextText });
        },
        // 여러 번 불러도 처음 한 번만 기록한다. 글을 안 주면 조용히 끝낸다.
        end(logText) {
            if (!jobs.delete(id) || !logText) return;
            note(bot === 'mini' ? 'friday' : bot, logText);
            if (bot !== 'mini') return;
            reports.push({ n: ++seq, project, text: short(logText) });
            if (reports.length > 10) reports.shift();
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

// 프라이데이가 프로젝트들의 서버와 로그를 확인했다. 5분마다 있는 일이라 작업 기록에는 남기지 않는다.
function visit(projects) {
    visits.push({ n: ++seq, projects });
    if (visits.length > 5) visits.shift();
}

const snapshot = () => ({ boot: BOOT, seq, jobs: [...jobs.values()], log, handoffs, trips, visits, reports });

module.exports = { startJob, note, handoff, trip, visit, snapshot, short };
