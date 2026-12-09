// 자비스 모듈: 예약 작업 ("매일 아침 8시에 관심종목 시세 알려줘")
// 등록한 시각이 되면 자비스가 그 요청을 스스로 실행해서, 등록한 채널에 답을 올린다 (scheduleRunner.js).
const cron = require('node-cron');
const { loadSchedules, saveSchedules, newId } = require('../scheduleStore');

const MAX_PER_USER = 20;

const TOOL_DEFINITIONS = [
    {
        name: 'add_schedule',
        description: '정해진 시각에 자비스가 실행할 요청을 예약합니다. 사용자가 "매일/매주/몇 시에 ~해줘"처럼 반복·예약 실행을 분명히 요청했을 때만 쓰세요. 결과는 지금 대화 중인 채널에 올라갑니다.',
        input_schema: {
            type: 'object',
            properties: {
                cron: {
                    type: 'string',
                    description: '한국 시간(KST) 기준 5자리 cron 식 "분 시 일 월 요일". 분은 숫자 하나여야 합니다(최대 1시간에 한 번). 예: 매일 08:00 → "0 8 * * *", 평일 15:40 → "40 15 * * 1-5", 매주 금요일 17:00 → "0 17 * * 5", 12월 9일 09:00 → "0 9 9 12 *"',
                },
                prompt: {
                    type: 'string',
                    description: '그 시각에 자비스에게 보낼 요청 문장. 예약 시점의 대화 맥락이 없어도 이해되게 완전한 문장으로 쓰세요. 예: "내 관심종목 시세 알려줘"',
                },
                title: { type: 'string', description: '목록에 보일 짧은 이름. 예: "아침 관심종목 시세"' },
                once: { type: 'boolean', description: '한 번만 실행하고 지울지 여부 ("내일 9시에 한 번" 같은 요청). 기본 false' },
            },
            required: ['cron', 'prompt', 'title'],
        },
    },
    {
        name: 'list_schedules',
        description: '사용자가 등록한 예약 작업 목록(ID, 시각, 요청)을 보여줍니다.',
        input_schema: { type: 'object', properties: {} },
    },
    {
        name: 'remove_schedule',
        description: '예약 작업을 ID로 삭제합니다. ID를 모르면 먼저 list_schedules로 확인하세요. 사용자가 삭제를 분명히 요청했을 때만 쓰세요.',
        input_schema: {
            type: 'object',
            properties: { id: { type: 'string', description: '삭제할 예약 ID' } },
            required: ['id'],
        },
    },
];

function formatItem(s) {
    return `- [${s.id}] ${s.title} | cron \`${s.cron}\`${s.once ? ' (1회)' : ''} | 요청: ${s.prompt}`;
}

function nextRunAt(expr) {
    const task = cron.schedule(expr, () => {}, { timezone: 'Asia/Seoul' });
    try {
        return task.getNextRun()?.toISOString() || null;
    } finally {
        task.stop();
        task.destroy?.();
    }
}

function addSchedule(input, context) {
    if (context.scheduled) return '예약 실행 중에는 예약을 추가할 수 없습니다.';
    if (!context.userId || !context.channelId) return '사용자나 채널 정보를 알 수 없어 예약할 수 없습니다.';

    const expr = String(input.cron || '').trim();
    const fields = expr.split(/\s+/);
    if (fields.length !== 5 || !cron.validate(expr)) {
        return `cron 식이 올바르지 않습니다: "${expr}" (5자리 "분 시 일 월 요일")`;
    }
    // Claude 구독 사용량을 아끼려고 1시간에 한 번보다 자주 도는 예약은 막는다.
    if (!/^\d{1,2}$/.test(fields[0])) {
        return '분 자리는 숫자 하나만 쓸 수 있습니다 (최대 1시간에 한 번).';
    }
    const prompt = String(input.prompt || '').trim();
    if (!prompt) return '예약할 요청 내용이 비어 있습니다.';

    const list = loadSchedules();
    if (list.filter((s) => s.userId === context.userId).length >= MAX_PER_USER) {
        return `예약은 한 사람당 최대 ${MAX_PER_USER}개까지입니다. 안 쓰는 예약을 먼저 지워 주세요.`;
    }

    const item = {
        id: newId(),
        title: String(input.title || prompt).slice(0, 50),
        cron: expr,
        prompt,
        once: Boolean(input.once),
        // 1회 예약은 실행될 시각을 적어 둔다. 그 시각에 자비스가 꺼져 있었으면 다음 해에 실행되지 않게 실행기가 알리고 정리한다.
        ...(input.once ? { runAt: nextRunAt(expr) } : {}),
        userId: context.userId,
        channelId: context.channelId,
        createdAt: new Date().toISOString(),
    };
    list.push(item);
    saveSchedules(list);
    return `예약했습니다.\n${formatItem(item)}`;
}

function listSchedules(context) {
    const mine = loadSchedules().filter((s) => s.userId === context.userId);
    if (mine.length === 0) return '등록된 예약 작업이 없습니다.';
    return `예약 작업 ${mine.length}개 (한국 시간 기준)\n${mine.map(formatItem).join('\n')}`;
}

function removeSchedule(input, context) {
    if (context.scheduled) return '예약 실행 중에는 예약을 지울 수 없습니다.';
    const id = String(input.id || '').trim();
    const list = loadSchedules();
    const target = list.find((s) => s.id === id && s.userId === context.userId);
    if (!target) return `ID가 ${id}인 예약을 찾지 못했습니다.`;
    saveSchedules(list.filter((s) => s !== target));
    return `삭제했습니다: ${target.title}`;
}

module.exports = {
    name: 'schedule',
    label: '예약 작업',
    toolDefinitions: TOOL_DEFINITIONS,
    toolNames: new Set(TOOL_DEFINITIONS.map((t) => t.name)),
    async executeTool(name, input, context) {
        switch (name) {
            case 'add_schedule': return addSchedule(input, context);
            case 'list_schedules': return listSchedules(context);
            case 'remove_schedule': return removeSchedule(input, context);
            default: return `알 수 없는 도구: ${name}`;
        }
    },
    // 실행은 자비스 본 프로세스(main.js → scheduleRunner.js)가 맡는다.
    start: null,
};
