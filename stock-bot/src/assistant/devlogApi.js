const API_BASE = process.env.DEVLOG_API_BASE || 'http://localhost:3000';

async function request(path, init) {
    const response = await fetch(`${API_BASE}${path}`, {
        headers: { 'Content-Type': 'application/json' },
        ...init,
    });
    if (!response.ok) {
        const body = await response.text();
        throw new Error(`${response.status}: ${body}`);
    }
    return response.json();
}

function fetchProjects(includeArchived = false) {
    return request(`/projects${includeArchived ? '?includeArchived=true' : ''}`);
}

function quickRegisterProject(name, rootPath) {
    return request('/projects/quick-register', {
        method: 'POST',
        body: JSON.stringify({ name, rootPath }),
    });
}

function discoverProjects(root) {
    return request(`/projects/discover/scan?root=${encodeURIComponent(root)}`);
}

function updateProject(id, patch) {
    return request(`/projects/${id}`, { method: 'PATCH', body: JSON.stringify(patch) });
}

function fetchConnectors() {
    return request('/connectors');
}

function runAllSync() {
    return request('/sync/run-all', { method: 'POST' });
}

function fetchAutoDraftSetting() {
    return request('/settings/auto-draft');
}

function updateAutoDraftSetting(patch) {
    return request('/settings/auto-draft', { method: 'PATCH', body: JSON.stringify(patch) });
}

function fetchTodos(projectId) {
    return request(`/todos${projectId ? `?projectId=${projectId}` : ''}`);
}

function fetchTodoRecommendations(projectId) {
    return request(`/todos/recommendations${projectId ? `?projectId=${projectId}` : ''}`);
}

function createTodo(dto) {
    return request('/todos', { method: 'POST', body: JSON.stringify(dto) });
}

function updateTodo(id, patch) {
    return request(`/todos/${id}`, { method: 'PATCH', body: JSON.stringify(patch) });
}

function fetchAllWorklogDocuments() {
    return request('/documents?type=worklog');
}

function fetchDocuments(projectId) {
    return request(`/documents?projectId=${projectId}&type=worklog`);
}

function fetchEvents(projectId) {
    return request(`/events${projectId ? `?projectId=${projectId}` : ''}`);
}

function fetchDocument(id) {
    return request(`/documents/${id}`);
}

function generateReport(projectId, periodStart, periodEnd) {
    return request('/documents/report', {
        method: 'POST',
        body: JSON.stringify({ projectId, periodStart, periodEnd }),
    });
}

// 해당 날짜의 활동으로 업무일지 초안을 AI로 만든다 (이미 초안이 있으면 새 버전을 추가, 확정된 날짜는 실패).
function generateWorklog(projectId, date) {
    return request('/documents/worklog', { method: 'POST', body: JSON.stringify({ projectId, date }) });
}

// 초안(draft)을 확정(final)한다. 확정하면 더 이상 편집할 수 없다.
function finalizeDocument(id) {
    return request(`/documents/${id}/finalize`, { method: 'POST' });
}

// 확정을 되돌려 다시 초안으로 만든다 (DevLog POST /documents/:id/unfinalize).
function unfinalizeDocument(id) {
    return request(`/documents/${id}/unfinalize`, { method: 'POST' });
}

// 문서를 버전·근거 기록과 함께 지운다 (DevLog DELETE /documents/:id). 되돌릴 수 없다.
function deleteDocument(id) {
    return request(`/documents/${id}`, { method: 'DELETE' });
}

function fetchAllReports() {
    return request('/documents?type=report');
}

module.exports = {
    fetchProjects,
    quickRegisterProject,
    discoverProjects,
    updateProject,
    fetchConnectors,
    runAllSync,
    fetchAutoDraftSetting,
    updateAutoDraftSetting,
    fetchTodos,
    fetchTodoRecommendations,
    createTodo,
    updateTodo,
    fetchAllWorklogDocuments,
    fetchDocuments,
    fetchEvents,
    fetchDocument,
    deleteDocument,
    generateReport,
    finalizeDocument,
    generateWorklog,
    unfinalizeDocument,
    fetchAllReports,
};
