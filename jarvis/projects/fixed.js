// 새 커밋이 들어오면 보고서에 적힌 문제가 고쳐졌는지 확인하고, 고쳐진 것은 '고친 것'으로 옮긴다.
// 확실할 때만 옮긴다. 아직 커밋하지 않은 파일의 문제는 커밋된 뒤에 본다.
const fs = require('fs');
const os = require('os');
const path = require('path');
const office = require('../office/status');
const { ask, factItems, BASE } = require('./diagnose');
const { reportHtml } = require('./report');
const { audit, copyForAi, git, listFiles, SECRET_FILE } = require('./scan');
const store = require('./store');
const { remember } = require('./watch');

const MAX_TRIES = 3;

const CHECK = `${BASE}

할 일: 전에 찾은 문제가 지금 코드에서 고쳐졌는지 의심하며 확인합니다. 항목마다 해당 코드와 그 코드를 부르는 곳을 직접 읽습니다.
- status: "고침"(문제가 생기던 길이 막힌 것을 지금 코드에서 직접 확인함) | "남음" | "모름"
- 일부만 고쳤거나, 코드를 다른 곳으로 옮기기만 했거나, 주석만 달았으면 "남음"입니다. 파일이 없어졌으면 같은 코드가 다른 파일로 옮겨졌는지 찾아본 뒤에 정합니다.
- 조금이라도 확실하지 않으면 "모름"입니다.
{"checks": [{"n": 1, "status": "고침", "note": "무엇이 바뀌어서 해결됐는지 (개발을 몰라도 알 수 있는 한 문장)"}]}`;

// AI 없이 찾은 문제(diagnose.js의 factItems)는 제목으로 알아본다.
const FACTS = [
    ['files', /^비밀 파일이/, '깃에서 빠졌어요. 예전 기록에는 남아 있으니, 들어 있던 비밀번호와 키는 새로 발급받아야 안전해요.'],
    ['secrets', /^코드에 비밀번호나 키로/, '코드에서 빠졌어요. 예전 기록에는 남아 있으니, 실제로 쓰던 값이면 새로 발급받아야 안전해요.'],
    ['vulns', /^취약점이 알려진/, '심각하거나 위험이 높은 취약점이 남아 있지 않아요.'],
];
const factOf = (item) => (item.file ? null : FACTS.find(([, title]) => title.test(item.title)));

// 다시 검사해서 { 종류: 지금 항목(없으면 null) }을 준다. 검사하지 못한 종류는 넣지 않는다.
async function recheckFacts(project, items, files, copy, changed, dirty) {
    const kinds = items.map((i) => factOf(i)?.[0]).filter(Boolean);
    const none = { trackedSecretFiles: [], secrets: [], vulns: [] };
    const one = (facts) => factItems({ ...none, ...facts })[0] || null;
    const result = {};
    if (kinds.includes('files')) {
        const tree = await git(['ls-tree', '-r', '--name-only', 'HEAD', '.'], project.path);
        if (tree.ok) result.files = one({ trackedSecretFiles: tree.out.split('\n').map((s) => s.trim()).filter((f) => SECRET_FILE.test(path.basename(f)) && path.basename(f) !== '.npmrc') });
    }
    if (kinds.includes('secrets') && !dirty.size) result.secrets = one({ secrets: copy.secrets });
    if (kinds.includes('vulns') && (!changed || changed.some((f) => /(^|\/)package-lock\.json$/.test(f)))) {
        const vulns = await audit(project.path, files);
        if (!vulns.some((v) => v.failed) && (vulns.length || !files.some((f) => /(^|\/)package-lock\.json$/.test(f)))) result.vulns = one({ vulns });
    }
    return result;
}

const countOf = (items, level) => items.filter((i) => i.level === level).length;

async function checkFixed(project) {
    const report = store.loadReport(project.id);
    const first = report?.facts.history?.commit;
    if (!first) return null;
    const head = await git(['rev-parse', 'HEAD'], project.path);
    if (!head.ok) return null;
    const now = head.out.trim();
    const base = remember(project.id, (s) => (s.fixed?.report === report.at ? s.fixed.commit : first)); // 다시 진단했으면 그 보고서부터 센다
    if (now.startsWith(base)) return null;
    const done = (result = null) => remember(project.id, (s) => { s.fixed = { report: report.at, commit: now }; delete s.fixTries; return result; });
    if (!report.items.length) return done();

    const names = (r) => r.out.split('\n').map((s) => s.trim()).filter(Boolean);
    const diff = await git(['diff', '--no-ext-diff', '--name-only', '--no-renames', '--relative', base, now], project.path);
    const changed = diff.ok ? names(diff) : null; // null: 기록을 고쳐 써서 비교할 수 없다. 전부 다시 본다
    if (changed && !changed.length) return done();
    const dirty = new Set(names(await git(['diff', '--no-ext-diff', '--name-only', '--no-renames', '--relative', 'HEAD'], project.path)));
    // 급한 문제는 다른 파일을 고쳐서 해결했을 수도 있으니 늘 본다.
    const asked = report.items.filter((i) => i.file && !dirty.has(i.file) && (!changed || changed.includes(i.file) || i.level === '높음'));
    if (!asked.length && !report.items.some(factOf)) return done();

    const job = office.startJob('mini', 'files', `${office.short(project.name, 25)} 고친 문제 찾는 중`, project.id);
    const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'project-check-')));
    try {
        const { files } = await listFiles(project.path);
        const copy = copyForAi(project.path, files, dir);
        const [facts, answer] = await Promise.all([
            recheckFacts(project, report.items, files, copy, changed, dirty),
            asked.length ? ask(dir, `확인할 목록:\n${asked.map((i, n) => `${n + 1}. ${i.title}\n   ${i.file}:${i.line} \`${i.quote}\`\n   ${i.why}\n   고치는 방법으로 적었던 것: ${i.todo}`).join('\n')}`, CHECK) : { checks: [] },
        ]);
        const notes = new Map((Array.isArray(answer.checks) ? answer.checks : []).filter((c) => c?.status === '고침' && asked[Number(c.n) - 1]).map((c) => [asked[Number(c.n) - 1], String(c.note || '').trim().slice(0, 300)]));

        const at = new Date().toISOString();
        const items = [];
        const fixed = [];
        for (const item of report.items) {
            const [kind, , note] = factOf(item) || [];
            if (kind in facts) {
                if (facts[kind]) items.push({ ...facts[kind], level: item.level });
                else fixed.push({ ...item, fixedAt: at, fixedNote: note });
            } else if (notes.has(item)) fixed.push({ ...item, fixedAt: at, fixedNote: notes.get(item) });
            else items.push(item);
        }
        // 확인하는 동안 다시 진단했거나 연결을 끊었으면 새 보고서를 덮어쓰지 않는다.
        const latest = store.loadReport(project.id);
        if (latest?.at !== report.at || store.load().find((p) => p.id === project.id)?.state !== 'done') return null;
        const next = { ...latest, items, fixed: [...(latest.fixed || []), ...fixed] };
        store.write(store.reportFile(project.id, 'json'), JSON.stringify(next, null, 2));
        store.write(store.reportFile(project.id, 'html'), reportHtml(next));
        store.update(project.id, { fixedAt: at });
        done();
        job.end(fixed.length ? `${project.name}에서 고친 문제 ${fixed.length}개를 확인했어요` : `${project.name}의 남은 문제를 다시 확인했어요`);
        console.log(`[감시] ${project.name} 고친 문제 ${fixed.length}개, 남은 문제 ${items.length}개`);
        if (!fixed.length) return null;
        const [before, after] = [report.items, items].map((l) => countOf(l, '높음'));
        return {
            kind: 'fixed', good: true, title: `✅ ${project.name}에서 고친 문제 ${fixed.length}개를 확인했어요`,
            text: [
                before === after ? '' : `**급한 문제 ${before}개 → ${after}개**`,
                ...fixed.map((i) => `- ~~${i.title}~~\n  ${i.fixedNote}`),
                `\n남은 문제: 급함 ${after} · 이번 주 ${countOf(items, '보통')} · 천천히 ${countOf(items, '낮음')}`,
            ].filter(Boolean).join('\n'),
        };
    } catch (err) {
        // 다음 차례에 다시 본다. 세 번 실패하면 다음 커밋을 기다린다.
        console.error(`[감시] ${project.name} 고친 문제 확인 실패:`, err.message);
        const tries = remember(project.id, (s) => { s.fixTries = (s.fixTries || 0) + 1; return s.fixTries; });
        if (tries >= MAX_TRIES) done();
        return null;
    } finally {
        job.end(`${project.name}의 고친 문제를 확인하지 못했어요`);
        fs.rmSync(dir, { recursive: true, force: true });
    }
}

module.exports = { checkFixed };
