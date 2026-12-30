// 연결한 프로젝트 목록 (jarvis/data/projects.json, Git 제외). 연결 명령(scripts/project.js)과 봇이 같이 쓴다.
const fs = require('fs');
const path = require('path');

const DATA_DIR = path.join(__dirname, '..', 'data');
const FILE = path.join(DATA_DIR, 'projects.json');
const FOLDER_FILE = path.join(DATA_DIR, 'project-folders.json'); // 프로젝트를 찾아볼 폴더들
const BOARD_FILE = path.join(DATA_DIR, 'project-board.json'); // 1.5층 벽에 걸어 둔, 아직 연결하지 않은 프로젝트 폴더들
const REPORT_DIR = path.join(DATA_DIR, 'project-reports');

// 파일이 없으면 빈 목록. 깨졌으면 오류를 내서 덮어쓰지 않게 한다.
function load() {
    if (!fs.existsSync(FILE)) return [];
    return JSON.parse(fs.readFileSync(FILE, 'utf8'));
}

function write(file, text) {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const tmp = `${file}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, text);
    fs.renameSync(tmp, file);
}

const save = (list) => write(FILE, JSON.stringify(list, null, 2));
const samePath = (a, b) => path.resolve(a).toLowerCase() === path.resolve(b).toLowerCase();

const loadFolders = () => (fs.existsSync(FOLDER_FILE) ? JSON.parse(fs.readFileSync(FOLDER_FILE, 'utf8')) : []);

function addFolder(dir) {
    const full = path.resolve(dir);
    if (!fs.existsSync(full) || !fs.statSync(full).isDirectory()) throw new Error(`폴더를 찾지 못했어요: ${full}`);
    if (!loadFolders().some((f) => samePath(f, full))) write(FOLDER_FILE, JSON.stringify([...loadFolders(), full], null, 2));
    return full;
}

function removeFolder(dir) {
    const rest = loadFolders().filter((f) => !samePath(f, dir));
    if (rest.length === loadFolders().length) throw new Error(`지정한 폴더가 아니에요: ${path.resolve(dir)}`);
    write(FOLDER_FILE, JSON.stringify(rest, null, 2));
}

const loadBoard = () => (fs.existsSync(BOARD_FILE) ? JSON.parse(fs.readFileSync(BOARD_FILE, 'utf8')) : []);

function setBoard(dir, on) {
    const rest = loadBoard().filter((f) => !samePath(f, dir));
    write(BOARD_FILE, JSON.stringify(on ? [...rest, dir] : rest, null, 2));
}

// state: new(진단 기다림) | running(진단 중) | done | error
function add(dir, name) {
    const full = path.resolve(dir);
    if (!fs.existsSync(full) || !fs.statSync(full).isDirectory()) throw new Error(`폴더를 찾지 못했어요: ${full}`);
    const list = load();
    const old = list.find((p) => samePath(p.path, full));
    if (old) return { project: old, added: false };
    const project = { id: Math.random().toString(36).slice(2, 10).padEnd(8, '0'), name: name || path.basename(full), path: full, state: 'new', addedAt: new Date().toISOString() };
    save([...list, project]);
    return { project, added: true };
}

function update(id, patch) {
    const list = load();
    const project = list.find((p) => p.id === id);
    if (!project) return null;
    Object.assign(project, patch);
    save(list);
    return project;
}

// 목록에서만 뺀다. 프로젝트 폴더는 건드리지 않는다.
function remove(id) {
    const list = load();
    save(list.filter((p) => p.id !== id));
    // 감시 기록(watch-state.json)은 id가 다시 쓰이지 않으므로 그대로 둔다.
    for (const ext of ['json', 'html']) fs.rmSync(path.join(REPORT_DIR, `${id}.${ext}`), { force: true });
}

const find = (key) => load().find((p) => p.id === key || p.name.toLowerCase() === String(key).toLowerCase());
const reportFile = (id, ext) => path.join(REPORT_DIR, `${id}.${ext}`);

function loadReport(id) {
    const file = reportFile(id, 'json');
    return fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : null;
}

module.exports = { loadFolders, addFolder, removeFolder, loadBoard, setBoard, load, add, update, remove, find, reportFile, loadReport, write };
