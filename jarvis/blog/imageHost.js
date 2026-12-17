// 블로그 사진을 이 봇 저장소(GitHub 공개)의 blog-images 브랜치에 올려, 만료되지 않는 사진 주소를 만든다.
// 디스코드 첨부 주소는 하루쯤 뒤 만료돼 네이버 글의 사진이 깨진다. 네이버는 붙여 넣은 사진 주소를 그대로 걸어 두기 때문.
// 사진 전용 작업 폴더(jarvis/data/blog-images-repo)를 따로 두어, 본 작업 폴더·브랜치는 건드리지 않는다.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { execFile } = require('child_process');

const ROOT = path.join(__dirname, '..', '..');
const REPO_DIR = path.join(__dirname, '..', 'data', 'blog-images-repo');
const BRANCH = 'blog-images';

function git(args, cwd = REPO_DIR) {
    return new Promise((resolve, reject) => {
        execFile('git', args, { cwd, timeout: 60000, windowsHide: true }, (err, stdout, stderr) => {
            if (err) reject(new Error(`git ${args[0]} 실패: ${(stderr || err.message).trim().slice(0, 300)}`));
            else resolve(stdout.trim());
        });
    });
}

// 예: https://github.com/vkfkd420/discord-bot.git → https://raw.githubusercontent.com/vkfkd420/discord-bot/blog-images
let rawBase = null;

async function prepare() {
    const remote = await git(['remote', 'get-url', 'origin'], ROOT);
    const m = /github\.com[/:]([^/]+)\/([^/]+?)(?:\.git)?$/.exec(remote);
    if (!m) throw new Error(`GitHub 저장소 주소가 아니에요: ${remote}`);
    rawBase = `https://raw.githubusercontent.com/${m[1]}/${m[2]}/${BRANCH}`;
    if (fs.existsSync(path.join(REPO_DIR, '.git'))) return;
    fs.mkdirSync(REPO_DIR, { recursive: true });
    await git(['init', '-q']);
    await git(['remote', 'add', 'origin', remote]);
    const exists = await git(['ls-remote', '--heads', 'origin', BRANCH]);
    if (exists) {
        await git(['fetch', '-q', 'origin', BRANCH]);
        await git(['checkout', '-q', '-B', BRANCH, 'FETCH_HEAD']);
    } else {
        await git(['checkout', '-q', '--orphan', BRANCH]);
    }
}

// 올리기는 한 번에 하나씩 (같은 폴더에서 git이 겹치지 않게)
let queue = Promise.resolve();

// images: [{ name, png }] → Map(name → 사진 주소). 같은 사진은 같은 주소(내용 해시를 파일 이름에 넣음).
function uploadImages(draftId, images) {
    const run = queue.then(async () => {
        await prepare();
        const urls = new Map();
        for (const img of images) {
            if (!img.png) continue;
            const hash = crypto.createHash('sha1').update(img.png).digest('hex').slice(0, 8);
            const rel = `${draftId}/${hash}-${img.name}`;
            fs.mkdirSync(path.join(REPO_DIR, draftId), { recursive: true });
            fs.writeFileSync(path.join(REPO_DIR, rel), img.png);
            urls.set(img.name, `${rawBase}/${rel}`);
        }
        await git(['add', '-A']);
        if (await git(['status', '--porcelain'])) {
            await git(['commit', '-q', '-m', `[이디스] 블로그 사진 ${draftId}`]);
            await git(['push', '-q', 'origin', `HEAD:refs/heads/${BRANCH}`]);
        }
        return urls;
    });
    queue = run.catch(() => {});
    return run;
}

// 시작할 때 GitHub에 올릴 수 있는지(로그인 정보 포함) 미리 확인한다. 실제로 올리지는 않는다.
async function checkImageHost() {
    await prepare();
    await git(['push', '--dry-run', '-q', 'origin', `HEAD:refs/heads/${BRANCH}`]).catch(async (err) => {
        // 아직 커밋이 없는 새 브랜치면 HEAD가 없다 → 원격 접근만 확인
        if (!/HEAD|src refspec/i.test(err.message)) throw err;
        await git(['ls-remote', '-q', 'origin']);
    });
}

module.exports = { uploadImages, checkImageHost };
