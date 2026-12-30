// 프로젝트 연결 명령. 여기서는 목록에 적기만 하고, 파악·진단·보고는 켜져 있는 봇이 한다.
//   npm run project -- add <폴더> [폴더…]   연결 (봇이 30초 안에 진단을 시작)
//   npm run project -- folder <폴더>        사무실의 '프로젝트 추가' 창에서 고를 폴더 지정 (연결은 콘센트를 꽂을 때)
//   npm run project -- unfolder <폴더>      폴더 지정 풀기 (이미 고른 것과 연결한 것은 그대로)
//   npm run project -- list                 연결한 프로젝트와 상태
//   npm run project -- again <이름|id>      다시 진단
//   npm run project -- watch <이름|id> <주소나 로그 파일>    서버·로그 감시 (커밋과 라이브러리는 연결하면 자동)
//   npm run project -- unwatch <이름|id> <주소나 로그 파일>  감시 그만하기
//   npm run project -- personal <이름|id>   개인 프로젝트로 표시 (주간 업무 정리에서 뺀다)
//   npm run project -- work <이름|id>       다시 회사 프로젝트로 표시
//   npm run project -- remove <이름|id>     연결 끊기 (프로젝트 폴더는 그대로)
const fs = require('fs');
const path = require('path');
const store = require('../jarvis/projects/store');
const { scan } = require('../jarvis/projects/discover');

const [command, ...args] = process.argv.slice(2);

function pick(key) {
    const project = key && store.find(key);
    if (!project) throw new Error(`연결된 프로젝트가 아니에요: ${key || '(이름 없음)'}`);
    return project;
}

async function run() {
    if (command === 'add' && args.length) {
        for (const dir of args) {
            const { project, added } = store.add(dir);
            console.log(`${added ? '연결함' : '이미 연결됨'}: ${project.name} (${project.id}) ${project.path}`);
        }
    } else if (command === 'folder' && args.length === 1) {
        const folder = store.addFolder(args[0]);
        console.log(`폴더 지정: ${folder} (프로젝트 ${(await scan(folder)).length}개). 사무실에서 '프로젝트 추가'를 눌러 고르고, 콘센트를 꽂으면 연결돼요.`);
    } else if (command === 'unfolder' && args.length === 1) {
        store.removeFolder(args[0]);
        console.log(`폴더 지정 풂: ${path.resolve(args[0])}`);
    } else if (command === 'list') {
        const list = store.load();
        console.log(list.map((p) => `${p.id}  ${p.paused ? '대기' : p.state}  ${p.name}${p.personal ? ' (개인)' : ''}  ${p.path}${p.error ? `  (${p.error})` : ''}${(p.watch || []).map((t) => `\n          감시: ${t}`).join('')}`).join('\n') || '연결한 프로젝트가 없어요.');
        for (const f of store.loadFolders()) console.log(`지정한 폴더: ${f}`);
    } else if (command === 'again') {
        const project = pick(args[0]);
        if (project.state === 'running') throw new Error('지금 진단하고 있어요.');
        store.update(project.id, { state: 'new' });
        console.log(`다시 진단: ${project.name}`);
    } else if (['watch', 'unwatch'].includes(command) && args.length === 2) {
        const project = pick(args[0]);
        const target = /^https?:\/\//i.test(args[1]) ? args[1] : path.resolve(args[1]);
        const rest = (project.watch || []).filter((t) => t !== target);
        if (command === 'watch' && target === args[1]) new URL(target); // 잘못된 주소면 여기서 오류
        else if (command === 'watch' && !fs.existsSync(target)) throw new Error(`로그 파일을 찾지 못했어요: ${target}`);
        if (command === 'unwatch' && rest.length === (project.watch || []).length) throw new Error(`감시하고 있지 않아요: ${target}`);
        store.update(project.id, { watch: command === 'watch' ? [...rest, target] : rest });
        console.log(`${command === 'watch' ? '감시 시작' : '감시 끝'}: ${project.name} ${target}`);
    } else if (['personal', 'work'].includes(command)) {
        const project = pick(args[0]);
        store.update(project.id, { personal: command === 'personal' });
        console.log(command === 'personal' ? `개인 프로젝트로 표시: ${project.name} (주간 업무 정리에서 빠져요)` : `회사 프로젝트로 표시: ${project.name}`);
    } else if (command === 'remove') {
        const project = pick(args[0]);
        store.remove(project.id);
        console.log(`연결 끊음: ${project.name}`);
    } else {
        console.log('사용법: npm run project -- add <폴더> | folder <폴더> | unfolder <폴더> | list | again <이름> | watch <이름> <주소나 로그> | unwatch <이름> <주소나 로그> | personal <이름> | work <이름> | remove <이름>');
        process.exitCode = 1;
    }
}

run().catch((err) => {
    console.error(err.message);
    process.exitCode = 1;
});
