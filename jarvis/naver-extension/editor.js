// 네이버 글쓰기 화면에 [이디스 초안 넣기] 버튼을 띄운다. 누를 때만 동작하고, 저장·발행 버튼은 건드리지 않는다.
(() => {
    const EDITOR = '.se-content';
    const sleep = (ms) => new Promise((ok) => setTimeout(ok, ms));
    const waitFor = async (check, ms) => {
        for (const end = Date.now() + ms; Date.now() < end; await sleep(200)) if (check()) return true;
        return Boolean(check());
    };

    const bodyImages = () => [...document.querySelectorAll(`${EDITOR} .se-component.se-image img`)];
    // 화면에 들어간 글 (회색 안내 문구 제외). 본문은 글·표만 세고 제목 칸은 뺀다.
    const textOf = (selector) => [...document.querySelectorAll(selector)].map((el) => {
        const copy = el.cloneNode(true);
        copy.querySelectorAll('.se-placeholder').forEach((p) => p.remove());
        return copy.textContent.replace(/[\u200b\s]/g, '');
    }).join('');
    const TITLE = `${EDITOR} .se-documentTitle`;
    // 제목 칸에는 버튼 글자나 회색 "제목" 안내가 섞여 있을 수 있어, 글 줄만 읽고 안내 글자는 빈 것으로 본다.
    const titleText = () => textOf(`${TITLE} .se-text-paragraph`).replace(/^제목$/, '');
    const bodyText = () => textOf(`${EDITOR} .se-component.se-text, ${EDITOR} .se-component.se-table`);

    // 네이버 편집기는 숨은 iframe(input_buffer)이 키 입력과 붙여넣기를 받는다.
    const editableIn = (frame) => {
        try {
            const doc = frame.contentDocument;
            const el = doc.activeElement?.isContentEditable ? doc.activeElement : doc.querySelector('[contenteditable="true"]');
            return el || (doc.designMode === 'on' ? doc.body : null);
        } catch {
            return null;
        }
    };
    const activeTarget = () => {
        const el = document.activeElement;
        return el?.tagName === 'IFRAME' ? editableIn(el) : el?.isContentEditable ? el : null;
    };

    async function clickLine(line) {
        line.scrollIntoView({ block: 'center' });
        const { left, top } = line.getBoundingClientRect();
        for (const type of ['mousedown', 'mouseup', 'click']) {
            line.dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true, view: window, button: 0, clientX: left + 5, clientY: top + 5 }));
        }
        await waitFor(activeTarget, 1000);
        await sleep(300);
    }

    // 버튼을 누르면서 커서가 풀렸으면 본문 첫 줄을 눌러 되살리고, 그래도 없으면 입력칸을 직접 찾는다.
    async function findTarget() {
        if (activeTarget()) return activeTarget();
        const line = document.querySelector(`${EDITOR} .se-component.se-text .se-text-paragraph`) || document.querySelector(`${EDITOR} .se-component.se-text`);
        if (line) {
            await clickLine(line);
            if (activeTarget()) return activeTarget();
        }
        const frames = [...document.querySelectorAll('iframe')].sort((a, b) => /input_buffer/.test(b.id) - /input_buffer/.test(a.id));
        const target = frames.map(editableIn).find(Boolean) || document.querySelector(`${EDITOR} [contenteditable="true"]`);
        target?.focus();
        return target || null;
    }

    // 입력칸을 못 찾았을 때 원인을 알 수 있게 화면 구조를 적는다 (글 내용은 담지 않는다).
    const describe = () => {
        const name = (el) => (el ? `${el.tagName}#${el.id || '-'}.${String(el.className || '-').slice(0, 40)}` : '없음');
        const frames = [...document.querySelectorAll('iframe')].map((f) => {
            let doc = null;
            try { doc = f.contentDocument; } catch { /* 접근 불가 */ }
            return `${f.id || '-'}(${doc ? `접근됨, 편집칸 ${doc.querySelectorAll('[contenteditable]').length}, ${doc.designMode}` : '접근 안 됨'})`;
        });
        return `커서: ${name(document.activeElement)}\niframe: ${frames.join(', ') || '없음'}\n편집칸: ${[...document.querySelectorAll('[contenteditable]')].slice(0, 5).map(name).join(', ') || '없음'}\n주소: ${location.pathname}`;
    };

    // 방법 1: 붙여넣기 이벤트를 직접 보낸다. 방법 2: 실제 클립보드에 담고 붙여넣기 명령을 실행한다.
    async function paste({ file, html, text }, isDone, waitMs) {
        const target = await findTarget();
        if (!target) throw new Error(`네이버 입력칸을 찾지 못했어요. 이 화면을 캡처해 주세요.\n${describe()}`);
        const data = new DataTransfer();
        if (file) data.items.add(file);
        else { if (html) data.setData('text/html', html); data.setData('text/plain', text); }
        target.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }));
        if (await waitFor(isDone, waitMs)) return '방법 1';

        await navigator.clipboard.write([new ClipboardItem(file
            ? { 'image/png': file }
            : { ...(html && { 'text/html': new Blob([html], { type: 'text/html' }) }), 'text/plain': new Blob([text], { type: 'text/plain' }) })]);
        target.ownerDocument.execCommand('paste');
        return (await waitFor(isDone, waitMs)) ? '방법 2' : null;
    }

    async function run(log) {
        const { draft } = await chrome.storage.local.get('draft');
        if (!draft) return log('❌ 기억해 둔 초안이 없어요. 이디스 초안 페이지를 한 번 열어 주세요.');
        if (bodyImages().length || bodyText()) return log('❌ 본문에 이미 내용이 있어요. 빈 새 글에서 눌러 주세요.');
        log(`초안: ${draft.title}`);

        const blob = await (await fetch(draft.thumb)).blob();
        const file = new File([blob], 'thumbnail.png', { type: 'image/png' });
        const how = await paste({ file }, () => bodyImages().length > 0, 10000);
        if (!how) return log('❌ 제목 사진: 들어가지 않았어요');
        const uploaded = await waitFor(() => /pstatic\.net|naver\.(net|com)/.test(bodyImages()[0]?.src || ''), 15000);
        log(`${uploaded ? '✅' : '⚠️'} 제목 사진: ${how}, ${uploaded ? '네이버에 올라감' : `주소 확인 필요 (${(bodyImages()[0]?.src || '').slice(0, 40)})`}`);

        const how2 = await paste({ html: draft.html, text: draft.text }, () => bodyText().length > 30, 15000);
        if (!how2) return log('❌ 본문: 들어가지 않았어요');
        const wanted = draft.text.replace(/[\u200b\s]/g, '').length;
        await waitFor(() => bodyText().length >= wanted * 0.9 && bodyImages().length >= draft.photos + 1, 10000);
        const percent = Math.min(100, Math.round((bodyText().length / wanted) * 100));
        log(`${percent >= 90 ? '✅' : '⚠️'} 본문: ${how2}, 글 ${percent}%`);
        const photos = bodyImages().length - 1;
        log(`${photos === draft.photos ? '✅' : '⚠️'} 본문 사진: ${photos}/${draft.photos}장`);

        await fillTitle(draft.title, log);
        const moved = await moveImages(log);
        if (draft.slots.length) log(`⚠️ 아직 비어 있는 자리: ${draft.slots.join(', ')}\n   그림을 넣었다면 초안 페이지를 새로고침하고 빈 새 글에서 다시 눌러 주세요.`);
        if (moved) log('👀 글을 확인한 뒤 [발행]을 누르면 태그를 채워 드려요. 마지막 발행은 직접 눌러 주세요.');
        fillTagsWhenOpened(draft.tags, log);
    }

    // GitHub 주소로 걸린 사진은 저장소가 없어지면 깨지고 대표이미지도 되지 않는다. 같은 사진을 네이버에 올려 바꾼다.
    const isGithub = (img) => img.src.startsWith('https://raw.githubusercontent.com/');
    const isNaver = (img) => /pstatic\.net|naver\.(net|com)/.test(img?.src || '');
    const githubImages = () => bodyImages().filter(isGithub);
    // 사진 칸. 화면 밖 사진은 주소가 늦게 채워지므로 개수와 순서는 사진 주소가 아니라 칸으로 센다.
    const imageBoxes = () => [...document.querySelectorAll(`${EDITOR} .se-component.se-image`)];
    const imageIn = (box) => box?.querySelector('img');
    const address = (img) => (img?.src || '').split('?')[0];

    // 사진을 하나씩 화면에 보이게 해서 모두 불러온다.
    async function loadAllImages() {
        for (const box of imageBoxes()) {
            box.scrollIntoView({ block: 'center' });
            await sleep(150);
            await waitFor(() => /^(https?|blob):/.test(imageIn(box)?.src || ''), 3000);
        }
    }

    // 사진 한가운데를 실제 클릭과 같은 순서로 누른다.
    async function clickCenter(img) {
        img.scrollIntoView({ block: 'center' });
        await sleep(300);
        const r = img.getBoundingClientRect();
        const at = { bubbles: true, cancelable: true, view: window, button: 0, clientX: r.left + r.width / 2, clientY: r.top + r.height / 2 };
        const hit = document.elementFromPoint(at.clientX, at.clientY);
        const el = img.closest('.se-component').contains(hit) ? hit : img;
        el.dispatchEvent(new PointerEvent('pointerdown', { ...at, buttons: 1, pointerType: 'mouse', isPrimary: true }));
        el.dispatchEvent(new MouseEvent('mousedown', { ...at, buttons: 1 }));
        el.dispatchEvent(new PointerEvent('pointerup', { ...at, pointerType: 'mouse', isPrimary: true }));
        for (const type of ['mouseup', 'click']) el.dispatchEvent(new MouseEvent(type, at));
        await sleep(500);
    }

    const press = (key, keyCode) => () => {
        const target = activeTarget();
        for (const type of ['keydown', 'keyup']) {
            target?.dispatchEvent(new KeyboardEvent(type, { key, code: key, keyCode, which: keyCode, bubbles: true, cancelable: true }));
        }
        return Boolean(target);
    };
    // 선택한 사진을 지우는 방법들. 삭제 버튼은 그 사진 칸 안에 있는 것만 누른다.
    const REMOVERS = [
        ['Delete', press('Delete', 46)],
        ['Backspace', press('Backspace', 8)],
        ['삭제 버튼', (box) => {
            const button = [...box.querySelectorAll('button')].find((b) => /삭제|delete|remove/i.test(`${b.className} ${b.title} ${b.textContent}`));
            button?.click();
            return Boolean(button);
        }],
    ];

    // 한 장을 바꾼다. 문제가 있으면 이유를 돌려준다 (정상이면 null).
    async function moveImage(old) {
        const { src } = old;
        const text = bodyText();
        const count = imageBoxes().length;
        const position = imageBoxes().findIndex((box) => box.contains(old));
        const known = new Set(bodyImages().map(address));
        const find = () => bodyImages().find((i) => i.src === src);
        // 새 사진은 예전 사진의 바로 앞이나 뒤, 또는 그 자리에 들어간다.
        const fresh = () => [position, position + 1].map((i) => imageIn(imageBoxes()[i])).find((i) => i && !known.has(address(i)));
        const state = () => `(사진 ${count}→${imageBoxes().length}장, 글자 ${text.length}→${bodyText().length}, 자리 ${position + 1})`;
        const res = await fetch(src);
        if (!res.ok) return `사진을 받지 못했어요 (${res.status}). 이 사진은 그대로예요.`;
        const file = new File([await res.blob()], src.split('/').pop(), { type: 'image/png' });

        await clickLine(old);
        if (!(await paste({ file }, () => imageBoxes().length > count || !find(), 20000))) return `새 사진이 들어가지 않았어요. 이 사진은 그대로예요. ${state()}`;
        if (!(await waitFor(() => isNaver(fresh()), 30000))) return `새 사진이 올라간 걸 확인하지 못했어요. 저장하지 말고 창을 닫아 주세요. ${state()}`;

        // 예전 사진이 남아 있으면 눌러서 지운다. 방법을 차례로 해 보되, 예전 사진 말고 다른 것이 바뀌면 바로 멈춘다.
        const tried = [];
        const untouched = () => imageBoxes().length === count + 1 && bodyText() === text;
        for (const [name, remove] of REMOVERS) {
            if (!find() || !untouched()) break;
            const box = find().closest('.se-component');
            await clickCenter(find());
            const did = remove(box);
            await waitFor(() => !find() || !untouched(), 1500);
            tried.push(`${name}${did ? '' : '(못 함)'}`);
        }
        const marks = () => {
            const box = find().closest('.se-component');
            const flags = [box, ...box.querySelectorAll('*')].flatMap((el) => [...el.classList]).filter((c) => /is-|select|activ|focus/.test(c));
            const buttons = [...document.querySelectorAll('button[class*="se-"]')].filter((b) => b.offsetParent && /삭제|delete|remove/i.test(`${b.className} ${b.title} ${b.textContent}`)).map((b) => b.className);
            return `해 본 방법: ${tried.join(', ')} / 표시: ${[...new Set(flags)].join(' ') || '없음'} / 삭제 버튼: ${[...new Set(buttons)].slice(0, 3).join(' | ') || '없음'} / 커서: ${activeTarget() ? '있음' : '없음'}`;
        };
        if (bodyText() !== text) return `글이 바뀐 것 같아요. 저장하지 말고 창을 닫아 주세요. ${state()}`;
        if (find()) return `새 사진은 올라갔는데 예전 사진을 지우지 못했어요. 저장하지 말고 이 화면을 캡처해 주세요. ${state()}\n${marks()}`;
        if (imageBoxes().length !== count || !isNaver(imageIn(imageBoxes()[position]))) return `사진 개수나 자리가 달라졌어요. 저장하지 말고 창을 닫아 주세요. ${state()}`;
        return null;
    }

    // 위에서부터 한 장씩 바꾸고, 문제가 생기면 거기서 멈춘다. 모두 네이버에 있으면 true.
    async function moveImages(log) {
        await loadAllImages();
        const total = githubImages().length;
        for (let i = 1; i <= total; i++) {
            if (!githubImages().length) await loadAllImages();
            const problem = await moveImage(githubImages()[0]);
            if (problem) {
                log(`❌ 사진 ${total}장 중 ${i}번째에서 멈췄어요: ${problem}`);
                return false;
            }
            log(`✅ 사진 ${i}/${total}장을 네이버에 올렸어요`);
        }
        return true;
    }

    async function fillTitle(title, log) {
        const line = document.querySelector(`${TITLE} .se-text-paragraph`) || document.querySelector(TITLE);
        if (titleText()) return log(`⏭️ 제목: 이미 적혀 있어 그대로 뒀어요 (${titleText().slice(0, 30)})`);
        if (!line) return log(`❌ 제목 칸을 찾지 못했어요. 직접 넣어 주세요: ${title}`);
        const before = bodyText().length;
        await clickLine(line);
        const how = await paste({ text: title }, () => titleText() || bodyText().length !== before, 5000);
        if (titleText()) return log(`✅ 제목: ${how}`);
        log(`❌ 제목: ${bodyText().length !== before ? '본문에 잘못 들어갔어요. 본문에서 제목 문장을 지우고' : '들어가지 않았어요.'} 직접 넣어 주세요: ${title}`);
    }

    // 태그 칸은 [발행]을 눌러 설정 창을 열어야 생긴다. 창이 열리면 한 번만 채운다.
    async function fillTagsWhenOpened(tags, log) {
        const field = () => document.querySelector('#tag-input, input[placeholder*="태그"]');
        if (!tags.length || !(await waitFor(field, 60 * 60 * 1000))) return;
        await sleep(500);
        const setValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
        const put = (value) => {
            setValue.call(field(), value);
            field().dispatchEvent(new Event('input', { bubbles: true }));
        };
        for (const [i, tag] of tags.entries()) {
            if (!field()) return log(`⚠️ 태그: ${i}개 넣는 중에 창이 닫혔어요`);
            field().focus();
            put(tag);
            await sleep(100);
            for (const type of ['keydown', 'keypress', 'keyup']) {
                field()?.dispatchEvent(new KeyboardEvent(type, { key: 'Enter', code: 'Enter', keyCode: 13, which: 13, bubbles: true, cancelable: true }));
            }
            // 태그로 등록되면 입력칸이 비워진다.
            if (!(await waitFor(() => !field()?.value, 1500))) {
                put('');
                return log(`❌ 태그: ${i}개까지만 들어갔어요. 직접 넣어 주세요: ${tags.slice(i).map((t) => `#${t}`).join(' ')}`);
            }
        }
        log(`✅ 태그: ${tags.length}개`);
    }

    function addButton() {
        const box = document.createElement('div');
        box.style.cssText = 'position:fixed;left:16px;bottom:16px;z-index:2147483647;max-width:360px;font:13px/1.6 "Malgun Gothic",sans-serif';
        const out = document.createElement('div');
        out.style.cssText = 'display:none;margin-bottom:8px;padding:10px 12px;background:#fff;color:#222;border:1px solid #03c75a;border-radius:8px;white-space:pre-wrap;word-break:break-all';
        const button = document.createElement('button');
        button.type = 'button';
        button.textContent = '이디스 초안 넣기';
        button.style.cssText = 'padding:10px 16px;background:#03c75a;color:#fff;border:0;border-radius:8px;font-weight:bold;cursor:pointer';
        // 버튼을 눌러도 본문의 커서가 풀리지 않게 한다.
        for (const type of ['pointerdown', 'mousedown']) {
            button.addEventListener(type, (e) => e.preventDefault());
            box.addEventListener(type, (e) => e.stopPropagation());
        }
        button.addEventListener('click', async () => {
            button.disabled = true;
            out.style.display = 'block';
            out.textContent = '넣는 중…';
            const log = (line) => { out.textContent += `\n${line}`; };
            try {
                await run(log);
            } catch (err) {
                log(`❌ ${err.message}`);
            }
            out.textContent = out.textContent.replace('넣는 중…\n', '');
            button.disabled = false;
        });
        box.append(out, button);
        document.body.append(box);
    }

    // 편집기는 늦게 뜨므로 나타날 때까지 기다린다 (글쓰기 화면이 아니면 1분 뒤 그만둔다).
    waitFor(() => document.querySelector(EDITOR), 60000).then((found) => { if (found) addButton(); });
})();
