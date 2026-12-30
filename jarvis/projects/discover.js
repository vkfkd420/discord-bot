// 지정한 폴더 아래에 있는 프로젝트의 이름을 찾는다. 파일 이름만 보고 내용은 읽지 않으며, 연결하지도 않는다.
// 폴더 지정: npm run project -- folder <폴더>. 사무실의 '프로젝트 추가' 창에서 고른 것만 1.5층에 걸리고, 콘센트를 꽂으면 연결된다.
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const store = require('./store');

const MAX_DEPTH = 3;
const MAX_FOUND = 500;
// 이 중 하나가 있으면 프로젝트로 본다 (.project는 Eclipse)
const MARKS = new Set(['.git', 'package.json', 'pom.xml', 'build.gradle', 'build.gradle.kts', 'requirements.txt', 'pyproject.toml', 'go.mod', 'cargo.toml', 'composer.json', 'gemfile', '.project']);
const SKIP = new Set(['node_modules', 'dist', 'build', 'target', 'out', 'vendor', 'venv', '__pycache__']);

// 연결하기 전과 후에 같은 프로젝트인지 알아보는 표시
const keyOf = (dir) => crypto.createHash('sha1').update(path.resolve(dir).toLowerCase()).digest('hex').slice(0, 12);

// 마지막으로 작업한 때: 깃은 커밋·받기 기록, 없으면 폴더가 바뀐 때
async function lastWork(dir) {
    for (const f of ['.git/logs/HEAD', '.git/HEAD', '']) {
        try { return (await fs.promises.stat(path.join(dir, f))).mtimeMs; } catch { /* 다음 것을 본다 */ }
    }
    return 0;
}

// 어느 묶음인지: 지정한 폴더 바로 아래의 폴더 이름. 바로 아래에 있는 프로젝트면 지정한 폴더 이름
function groupOf(dir) {
    for (const root of store.loadFolders()) {
        const parts = path.relative(root, dir).split(path.sep);
        if (parts[0] !== '..' && !path.isAbsolute(parts[0])) return parts.length > 1 ? parts[0] : path.basename(root);
    }
    return '';
}

async function scan(root) {
    const found = [];
    async function look(dir, depth) {
        if (found.length >= MAX_FOUND) return;
        let entries;
        try { entries = await fs.promises.readdir(dir, { withFileTypes: true }); } catch { return; } // 권한이 없는 폴더
        if (entries.some((e) => MARKS.has(e.name.toLowerCase()))) {
            found.push({ key: keyOf(dir), name: path.basename(dir), path: dir, at: await lastWork(dir) });
            return;
        }
        if (depth >= MAX_DEPTH) return;
        for (const e of entries) if (e.isDirectory() && !e.name.startsWith('.') && !SKIP.has(e.name.toLowerCase())) await look(path.join(dir, e.name), depth + 1);
    }
    await look(root, 0);
    return found;
}

// 지정한 폴더들의 프로젝트 전부, 최근에 작업한 것부터
async function all() {
    const lists = await Promise.all(store.loadFolders().map(scan));
    return [...new Map(lists.flat().map((i) => [i.key, i])).values()].sort((a, b) => b.at - a.at);
}

module.exports = { all, groupOf, keyOf, scan };
