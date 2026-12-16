// 프라이데이(DevLog 모듈)에 더하는 할 일 도구: 삭제, 수정(제목·마감일·우선순위).
// 주식봇의 devlogTools.js는 그대로 두고 자비스 쪽에서 추가한다. DevLog 서버는 DELETE·PATCH /todos/:id 를 지원한다.
// 제목이 같은 할 일이 여러 개면 지금 마감일(currentDueDate)로 골라낸다.
const { fetchProjects, fetchTodos, updateTodo } = require('../../stock-bot/src/assistant/devlogApi');

const API_BASE = process.env.DEVLOG_API_BASE || 'http://localhost:3000';
const PRIORITY = { high: '높음', normal: '보통', low: '낮음' };

const PICK_PROPS = {
    titleContains: { type: 'string', description: '대상 할 일 제목의 일부 또는 전체' },
    project: { type: 'string', description: '특정 프로젝트로 범위를 좁힐 때 (선택)' },
    currentDueDate: {
        type: 'string',
        description: '같은 제목이 여러 개일 때 지금 마감일로 고르기: "none"(마감일 없는 것) 또는 YYYY-MM-DD (선택)',
    },
};

const TODO_TOOL_DEFINITIONS = [
    {
        name: 'delete_todo',
        description:
            '(DevLog AI) 진행 중인 할 일을 삭제합니다 (되돌릴 수 없음). 제목이 같은 항목이 여러 개면 currentDueDate로 고르고, 그래도 여러 개면 삭제하지 않고 후보를 알려줍니다.',
        input_schema: { type: 'object', properties: PICK_PROPS, required: ['titleContains'] },
    },
    {
        name: 'update_todo',
        description:
            '(DevLog AI) 진행 중인 할 일의 제목·마감일·우선순위를 바꿉니다. 대상 고르는 방법은 delete_todo와 같습니다. 바꿀 값만 넣습니다.',
        input_schema: {
            type: 'object',
            properties: {
                ...PICK_PROPS,
                newTitle: { type: 'string', description: '새 제목 (선택)' },
                newDueDate: { type: 'string', description: '새 마감일 YYYY-MM-DD, 마감일을 없애려면 "none" (선택)' },
                newPriority: { type: 'string', enum: ['high', 'normal', 'low'], description: '새 우선순위 (선택)' },
            },
            required: ['titleContains'],
        },
    },
];
const TODO_TOOL_NAMES = new Set(TODO_TOOL_DEFINITIONS.map((t) => t.name));

// 마감일을 한국 날짜 YYYY-MM-DD로 (없으면 '')
function dueKey(due) {
    if (!due) return '';
    return new Date(due).toLocaleDateString('sv-SE', { timeZone: 'Asia/Seoul' });
}

function describeTodo(t) {
    const due = dueKey(t.dueDate);
    return `"${t.title}" (${due ? `마감 ${due}` : '마감일 없음'}, 우선순위 ${PRIORITY[t.priority] || t.priority})`;
}

async function pickTodo(input) {
    let projectId;
    if (input.project) {
        const projects = await fetchProjects();
        const q = input.project.toLowerCase();
        const hits = projects.filter((p) => p.name.toLowerCase() === q || p.id === input.project);
        const list = hits.length ? hits : projects.filter((p) => p.name.toLowerCase().includes(q));
        if (list.length !== 1) return { error: list.length ? `"${input.project}"와 일치하는 프로젝트가 여러 개예요: ${list.map((p) => p.name).join(', ')}` : `"${input.project}" 프로젝트를 찾을 수 없어요.` };
        projectId = list[0].id;
    }
    const todos = await fetchTodos(projectId);
    const q = input.titleContains.toLowerCase();
    let matches = todos.filter((t) => !t.completed && t.title.toLowerCase().includes(q));
    if (input.currentDueDate) {
        const want = input.currentDueDate === 'none' ? '' : input.currentDueDate;
        matches = matches.filter((t) => dueKey(t.dueDate) === want);
    }
    if (matches.length === 0) return { error: `"${input.titleContains}"와 일치하는 진행 중인 할 일이 없습니다${input.currentDueDate ? ` (마감일 조건: ${input.currentDueDate})` : ''}.` };
    if (matches.length > 1) {
        return { error: `일치하는 할 일이 여러 개예요:\n${matches.map((t) => `- ${describeTodo(t)}`).join('\n')}\n마감일(currentDueDate: "none" 또는 YYYY-MM-DD)이나 더 정확한 제목으로 골라 주세요.` };
    }
    return { todo: matches[0] };
}

async function executeTodoTool(name, input) {
    const { todo, error } = await pickTodo(input);
    if (error) return error;

    if (name === 'delete_todo') {
        const res = await fetch(`${API_BASE}/todos/${todo.id}`, { method: 'DELETE' });
        if (!res.ok) throw new Error(`${res.status}: ${await res.text()}`);
        return `${describeTodo(todo)} 할 일을 삭제했습니다.`;
    }

    const patch = {};
    if (input.newTitle) patch.title = input.newTitle;
    if (input.newDueDate) patch.dueDate = input.newDueDate === 'none' ? null : input.newDueDate;
    if (input.newPriority) patch.priority = input.newPriority;
    if (!Object.keys(patch).length) return '바꿀 값(newTitle, newDueDate, newPriority)이 없어요.';
    const updated = await updateTodo(todo.id, patch);
    return `할 일을 수정했습니다: ${describeTodo(todo)} → ${describeTodo({ ...todo, ...updated })}`;
}

module.exports = { TODO_TOOL_DEFINITIONS, TODO_TOOL_NAMES, executeTodoTool };
