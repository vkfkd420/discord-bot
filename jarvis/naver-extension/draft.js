// 이디스 초안 페이지를 열면 그 초안을 기억해 둔다. 네이버 글쓰기 화면(editor.js)이 꺼내 쓴다.
(() => {
    const title = document.getElementById('title')?.innerText.trim();
    const thumb = document.getElementById('img1')?.dataset.src;
    const post = document.getElementById('post')?.cloneNode(true);
    if (!title || !thumb?.startsWith('data:image/') || !post) return;

    // 제목 사진은 따로 올리므로 본문에서 뺀다 (비어 있는 사진 설명 줄도 함께).
    const first = post.querySelector('#img1').closest('p');
    const caption = first.nextElementSibling;
    if (caption?.tagName === 'P' && !caption.textContent.trim()) caption.remove();
    first.remove();
    // 주소가 없는 사진은 붙여넣기로 올라가지 않아 표시로 바꾼다 (초안 페이지의 [본문 복사]와 같음).
    post.querySelectorAll('.photo').forEach((p) => {
        const mark = document.createElement('p');
        mark.style.cssText = 'margin:0 0 6px;text-align:center;color:#7c5cff;font-weight:bold';
        mark.textContent = `📷 사진 ${p.dataset.no} 붙여넣기`;
        p.replaceWith(mark);
    });
    post.querySelectorAll('img').forEach((i) => { i.removeAttribute('data-src'); i.removeAttribute('onerror'); i.removeAttribute('id'); });

    chrome.storage.local.set({
        draft: {
            title,
            thumb,
            html: post.innerHTML,
            text: post.textContent.trim(),
            photos: post.querySelectorAll('img').length,
            // 아직 채우지 않은 그림·사진 자리
            slots: (post.textContent.match(/(🎨 그림|📷 사진) \d+ (자리|붙여넣기)/g) || []),
            tags: (document.getElementById('tags')?.innerText || '').split(/\s+/).map((t) => t.replace(/^#/, '')).filter(Boolean),
        },
    });
})();
