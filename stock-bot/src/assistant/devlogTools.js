const {
    createTodo,
    discoverProjects,
    fetchAllReports,
    fetchAllWorklogDocuments,
    fetchAutoDraftSetting,
    fetchConnectors,
    fetchDocument,
    fetchDocuments,
    fetchEvents,
    fetchProjects,
    fetchTodoRecommendations,
    fetchTodos,
    generateReport,
    quickRegisterProject,
    runAllSync,
    updateAutoDraftSetting,
    updateProject,
    updateTodo,
} = require('./devlogApi');
const { formatDueDate, parseWorklog, PRIORITY_LABEL, sortActiveTodos, truncate } = require('./devlogFormat');
const { buildSummary } = require('./devlogSummary');
const { buildHeatmap } = require('./devlogHeatmap');
const { presetRange } = require('./devlogDates');

// Anthropic Messages API의 tool-use 스키마. description은 모델이 언제/어떻게 써야 할지 판단하는
// 유일한 단서라서, 애매한 표현("최근", "지금") 대신 실제 동작을 구체적으로 적어둔다.
const DEVLOG_TOOL_DEFINITIONS = [
    {
        name: 'list_projects',
        description: '(DevLog AI) 등록된 프로젝트 전체 목록과 상태(활성/비활성화)를 봅니다.',
        input_schema: { type: 'object', properties: {} },
    },
    {
        name: 'get_todos',
        description: '(DevLog AI) 오늘 할 일 목록과 AI 추천 항목을 봅니다. 완료된 항목은 제외됩니다.',
        input_schema: {
            type: 'object',
            properties: { project: { type: 'string', description: '특정 프로젝트 이름 (생략하면 전체 프로젝트 통합)' } },
        },
    },
    {
        name: 'add_todo',
        description: '(DevLog AI) 오늘 할 일을 새로 등록합니다.',
        input_schema: {
            type: 'object',
            properties: {
                title: { type: 'string', description: '할 일 내용' },
                project: { type: 'string', description: '연결할 프로젝트 이름 (생략하면 프로젝트 없는 일반 할 일)' },
                priority: { type: 'string', enum: ['high', 'normal', 'low'], description: '우선순위 (기본 normal)' },
                dueDate: { type: 'string', description: '마감일 YYYY-MM-DD (선택)' },
            },
            required: ['title'],
        },
    },
    {
        name: 'complete_todo',
        description:
            '(DevLog AI) 진행 중인 할 일 중 제목이 일치/포함되는 항목을 완료 처리합니다. 여러 개 또는 0개가 일치하면 완료하지 않고 후보를 알려줍니다.',
        input_schema: {
            type: 'object',
            properties: {
                titleContains: { type: 'string', description: '완료 처리할 할 일 제목의 일부 또는 전체' },
                project: { type: 'string', description: '특정 프로젝트로 범위를 좁힐 때 (선택)' },
            },
            required: ['titleContains'],
        },
    },
    {
        name: 'get_summary',
        description: '(DevLog AI) 오늘의 요약 카드(연속 활동일, 수정 파일 수, 커밋 수, 세션 수, 에러 수, 업무일지 수)를 봅니다.',
        input_schema: {
            type: 'object',
            properties: { project: { type: 'string', description: '특정 프로젝트 이름 (생략하면 전체 프로젝트 통합)' } },
        },
    },
    {
        name: 'get_heatmap',
        description: '(DevLog AI) 최근 18주 활동 히트맵을 텍스트(음영 블록)로 봅니다.',
        input_schema: {
            type: 'object',
            properties: { project: { type: 'string', description: '특정 프로젝트 이름 (생략하면 전체 프로젝트 통합)' } },
        },
    },
    {
        name: 'get_latest_report',
        description: '(DevLog AI) 가장 최근에 생성된 기간 보고서 그룹을 봅니다.',
        input_schema: { type: 'object', properties: {} },
    },
    {
        name: 'generate_report',
        description: '(DevLog AI) 기간 보고서를 등록된 모든 프로젝트에 대해 생성합니다.',
        input_schema: {
            type: 'object',
            properties: {
                preset: { type: 'string', enum: ['week', 'lastWeek', 'month', 'lastMonth'], description: '기간 프리셋' },
                startDate: { type: 'string', description: 'preset 대신 직접 지정할 시작일 YYYY-MM-DD' },
                endDate: { type: 'string', description: 'preset 대신 직접 지정할 종료일 YYYY-MM-DD' },
            },
        },
    },
    {
        name: 'sync_connectors',
        description: '(DevLog AI) 모든 git 커넥터를 지금 바로 동기화하고 상태(정상/에러)를 확인합니다.',
        input_schema: { type: 'object', properties: {} },
    },
    {
        name: 'add_project',
        description: '(DevLog AI) 로컬 git 저장소 경로로 새 프로젝트를 등록합니다 (커넥터 등록과 초기 동기화까지 한 번에 처리됨).',
        input_schema: {
            type: 'object',
            properties: {
                name: { type: 'string', description: '프로젝트 이름' },
                path: { type: 'string', description: '로컬 경로, 예: C:/workspace/my-project' },
            },
            required: ['name', 'path'],
        },
    },
    {
        name: 'discover_projects',
        description: '(DevLog AI) 상위 폴더 아래(최대 2단계)에서 아직 등록 안 된 git 저장소 후보를 찾습니다. 등록은 하지 않고 후보 목록만 알려줍니다.',
        input_schema: {
            type: 'object',
            properties: { path: { type: 'string', description: '찾아볼 상위 폴더 (생략하면 기존 프로젝트가 모여있는 폴더를 추측)' } },
        },
    },
    {
        name: 'archive_project',
        description: '(DevLog AI) 프로젝트를 비활성화하거나 다시 활성화합니다 (토글, 되돌릴 수 있음).',
        input_schema: {
            type: 'object',
            properties: { project: { type: 'string', description: '대상 프로젝트 이름' } },
            required: ['project'],
        },
    },
    {
        name: 'get_autodraft_settings',
        description: '(DevLog AI) 자동 업무일지 초안 생성 스케줄 설정을 봅니다.',
        input_schema: { type: 'object', properties: {} },
    },
    {
        name: 'update_autodraft_settings',
        description: '(DevLog AI) 자동 업무일지 초안 생성 스케줄을 바꿉니다.',
        input_schema: {
            type: 'object',
            properties: {
                enabled: { type: 'boolean', description: '켜기/끄기' },
                time: { type: 'string', description: '실행 시각 24시간제 HH:mm, 예: 18:00' },
                days: { type: 'string', description: '실행 요일 콤마 구분, 0=일~6=토, 예: 1,2,3,4,5' },
            },
        },
    },
];

function resolveProject(projects, query) {
    if (!query) return {};
    const exact = projects.find((p) => p.name.toLowerCase() === query.toLowerCase() || p.id === query);
    if (exact) return { project: exact };
    const contains = projects.filter((p) => p.name.toLowerCase().includes(query.toLowerCase()));
    if (contains.length === 1) return { project: contains[0] };
    if (contains.length > 1) {
        return { error: `"${query}"와 일치하는 프로젝트가 여러 개예요: ${contains.map((p) => p.name).join(', ')}. 정확한 이름으로 다시 말씀해주세요.` };
    }
    return { error: `"${query}" 프로젝트를 찾을 수 없어요. 등록된 이름을 확인해보세요.` };
}

function parentDir(p) {
    const normalized = p.replace(/\\/g, '/').replace(/\/$/, '');
    const idx = normalized.lastIndexOf('/');
    return idx > 0 ? normalized.slice(0, idx) : normalized;
}

function groupKey(doc) {
    return `${doc.periodStart}__${doc.periodEnd}`;
}

function describeAutodraft(setting) {
    const dayLabels = ['일', '월', '화', '수', '목', '금', '토'];
    const days = setting.daysOfWeek
        .split(',')
        .filter((d) => d !== '')
        .map((d) => dayLabels[Number(d)] ?? d)
        .join(', ');
    return `상태: ${setting.enabled ? '켜짐' : '꺼짐'} / 실행 시각: ${setting.time} / 실행 요일: ${days || '없음'} / 마지막 실행일: ${setting.lastRunDate ?? '없음'}`;
}

async function executeDevlogTool(name, input) {
    switch (name) {
        case 'list_projects': {
            const projects = await fetchProjects(true);
            if (projects.length === 0) return '등록된 프로젝트가 없습니다.';
            return projects.map((p) => `${p.archivedAt ? '[비활성화]' : '[활성]'} ${p.name} — ${p.rootPath}`).join('\n');
        }

        case 'get_todos': {
            const projects = await fetchProjects();
            const { project, error } = resolveProject(projects, input.project);
            if (error) return error;

            const [todos, recommendations] = await Promise.all([
                fetchTodos(project?.id),
                fetchTodoRecommendations(project?.id),
            ]);
            const active = sortActiveTodos(todos.filter((t) => !t.completed));

            const lines = [];
            lines.push(
                active.length > 0
                    ? `진행 중인 할 일 ${active.length}개:\n` +
                          active
                              .map((t) => {
                                  const due = formatDueDate(t.dueDate);
                                  return `- [${PRIORITY_LABEL[t.priority]}] ${t.title}${due ? ` (마감 ${due})` : ''}`;
                              })
                              .join('\n')
                    : '진행 중인 할 일이 없습니다.'
            );
            if (recommendations.length > 0) {
                lines.push(`\nAI 추천 ${recommendations.length}개:\n` + recommendations.map((r) => `- ${r.message}`).join('\n'));
            }
            return lines.join('\n');
        }

        case 'add_todo': {
            const projects = await fetchProjects();
            const { project, error } = resolveProject(projects, input.project);
            if (error) return error;
            const todo = await createTodo({
                projectId: project?.id,
                title: input.title,
                priority: input.priority,
                dueDate: input.dueDate,
            });
            return `"${todo.title}" 할 일을 등록했습니다${project ? ` (프로젝트: ${project.name})` : ''}.`;
        }

        case 'complete_todo': {
            const projects = await fetchProjects();
            const { project, error } = resolveProject(projects, input.project);
            if (error) return error;
            const todos = await fetchTodos(project?.id);
            const query = input.titleContains.toLowerCase();
            const matches = todos.filter((t) => !t.completed && t.title.toLowerCase().includes(query));
            if (matches.length === 0) return `"${input.titleContains}"와 일치하는 진행 중인 할 일이 없습니다.`;
            if (matches.length > 1) {
                return `일치하는 항목이 여러 개예요: ${matches.map((t) => t.title).join(', ')}. 더 정확한 제목으로 다시 말씀해주세요.`;
            }
            await updateTodo(matches[0].id, { completed: true });
            return `"${matches[0].title}"을(를) 완료 처리했습니다.`;
        }

        case 'get_summary': {
            const projects = await fetchProjects();
            const { project, error } = resolveProject(projects, input.project);
            if (error) return error;
            const [events, documents] = await Promise.all([
                fetchEvents(project?.id),
                project ? fetchDocuments(project.id) : fetchAllWorklogDocuments(),
            ]);
            const { streak, cards } = buildSummary(events, documents);
            const lines = [`연속 활동일: ${streak}일`, ...cards.map((c) => `${c.label}: ${c.value} (${c.deltaLabel}, ${c.weekAvgLabel})`)];
            return lines.join('\n');
        }

        case 'get_heatmap': {
            const projects = await fetchProjects();
            const { project, error } = resolveProject(projects, input.project);
            if (error) return error;
            const events = await fetchEvents(project?.id);
            const { grid, totalActivity, rangeLabel } = buildHeatmap(events);
            return `최근 18주 (${rangeLabel}), 총 활동 ${totalActivity}건:\n\`\`\`\n${grid}\n\`\`\``;
        }

        case 'get_latest_report': {
            const [reports, projects] = await Promise.all([fetchAllReports(), fetchProjects()]);
            if (reports.length === 0) return '아직 생성된 기간 보고서가 없습니다.';
            const groups = new Map();
            for (const doc of reports) {
                const key = groupKey(doc);
                const list = groups.get(key) ?? [];
                list.push(doc);
                groups.set(key, list);
            }
            const latestKey = [...groups.entries()].sort((a, b) => b[1][0].periodStart.localeCompare(a[1][0].periodStart))[0][0];
            const docs = groups.get(latestKey);
            const [periodStart, periodEnd] = latestKey.split('__');

            const parts = [`기간: ${periodStart.slice(0, 10)} ~ ${periodEnd.slice(0, 10)}`];
            for (const doc of docs) {
                const detail = await fetchDocument(doc.id);
                const worklog = parseWorklog(detail.content);
                const projectName = projects.find((p) => p.id === doc.projectId)?.name ?? '알 수 없는 프로젝트';
                parts.push(`\n[${projectName}] ${truncate(worklog?.summary ?? detail.content ?? '내용 없음', 300)}`);
            }
            return parts.join('\n');
        }

        case 'generate_report': {
            const projects = await fetchProjects();
            if (projects.length === 0) return '등록된 프로젝트가 없습니다.';

            let periodStart;
            let periodEnd;
            if (input.preset) {
                [periodStart, periodEnd] = presetRange(input.preset);
            } else if (input.startDate && input.endDate) {
                periodStart = input.startDate;
                periodEnd = input.endDate;
            } else {
                return 'preset(week/lastWeek/month/lastMonth) 또는 startDate+endDate를 지정해야 합니다.';
            }

            const lines = [];
            for (const project of projects) {
                try {
                    const result = await generateReport(project.id, periodStart, periodEnd);
                    lines.push(`${project.name}: 이벤트 ${result.eventCount}개, 세션 ${result.sessionCount}개 생성됨`);
                } catch (e) {
                    lines.push(`${project.name}: 생성 실패 (${e.message})`);
                }
            }
            return `${periodStart} ~ ${periodEnd} 보고서 생성 결과:\n` + lines.join('\n');
        }

        case 'sync_connectors': {
            const result = await runAllSync();
            const [connectors, projects] = await Promise.all([fetchConnectors(), fetchProjects(true)]);
            const lines = connectors.map((c) => {
                const projectName = projects.find((p) => p.id === c.projectId)?.name ?? '알 수 없는 프로젝트';
                return `${projectName}: ${c.status}${c.lastError ? ` (${c.lastError})` : ''}`;
            });
            return `동기화 완료 — 성공 ${result.syncedConnectors}개, 실패 ${result.failedConnectors}개, 세션 재계산 ${result.projectsRecomputed}개 프로젝트\n${lines.join('\n')}`;
        }

        case 'add_project': {
            try {
                const result = await quickRegisterProject(input.name, input.path);
                return result.syncError
                    ? `"${result.project.name}" 등록은 됐지만 초기 동기화 실패: ${result.syncError}`
                    : `"${result.project.name}" 등록 완료 — 커밋 ${result.scannedCommits}개 동기화, 세션 ${result.sessionsCreated}개 생성됨.`;
            } catch (e) {
                return `등록 실패: ${e.message}`;
            }
        }

        case 'discover_projects': {
            let root = input.path;
            if (!root) {
                const projects = await fetchProjects(true);
                root = projects[0] ? parentDir(projects[0].rootPath) : undefined;
                if (!root) return '찾아볼 상위 폴더를 알려주세요 (등록된 프로젝트가 없어서 자동으로 추측할 수 없어요).';
            }
            try {
                const found = await discoverProjects(root);
                if (found.length === 0) return `"${root}"에서 새로 찾은 git 저장소가 없습니다 (이미 등록된 것은 제외).`;
                return `"${root}"에서 ${found.length}개 발견:\n` + found.map((d) => `- ${d.name} (${d.path})`).join('\n');
            } catch (e) {
                return `검색 실패: ${e.message}`;
            }
        }

        case 'archive_project': {
            const projects = await fetchProjects(true);
            const { project, error } = resolveProject(projects, input.project);
            if (error) return error;
            const nextArchived = !project.archivedAt;
            await updateProject(project.id, { archived: nextArchived });
            return `"${project.name}"을(를) ${nextArchived ? '비활성화' : '다시 활성화'}했습니다.`;
        }

        case 'get_autodraft_settings': {
            const setting = await fetchAutoDraftSetting();
            return describeAutodraft(setting);
        }

        case 'update_autodraft_settings': {
            const patch = {};
            if (typeof input.enabled === 'boolean') patch.enabled = input.enabled;
            if (typeof input.time === 'string') patch.time = input.time;
            if (typeof input.days === 'string') patch.daysOfWeek = input.days;
            const setting = await updateAutoDraftSetting(patch);
            return describeAutodraft(setting);
        }

        default:
            return `알 수 없는 도구: ${name}`;
    }
}

const DEVLOG_TOOL_NAMES = new Set(DEVLOG_TOOL_DEFINITIONS.map((t) => t.name));

module.exports = { DEVLOG_TOOL_DEFINITIONS, DEVLOG_TOOL_NAMES, executeDevlogTool };
