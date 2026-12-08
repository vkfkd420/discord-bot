// 자비스 기능 모듈 목록.
// 새 기능은 이 폴더에 파일을 하나 만들고 아래 MODULES에 추가한다.
// 켜고 끄기는 .env의 JARVIS_MODULES (쉼표 구분, 예: stock,devlog)로 한다. 비워 두면 전부 켠다.
const MODULES = {
    stock: () => require('./stock'),
    devlog: () => require('./devlog'),
    schedule: () => require('./schedule'),
};

function getEnabledModules() {
    const raw = (process.env.JARVIS_MODULES || '').trim();
    const names = raw
        ? raw.split(',').map((s) => s.trim()).filter(Boolean)
        : Object.keys(MODULES);

    const modules = [];
    for (const name of names) {
        if (!MODULES[name]) {
            console.error(`⚠️ 알 수 없는 자비스 모듈: ${name} (사용 가능: ${Object.keys(MODULES).join(', ')})`);
            continue;
        }
        modules.push(MODULES[name]());
    }
    return modules;
}

module.exports = { getEnabledModules };
