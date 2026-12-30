// 경영 회의에 부르는 다른 회사의 AI. GPT는 그림 그릴 때 쓰는 Codex 로그인, 제미나이는 GEMINI_API_KEY(무료)를 쓴다.
// 회사 프로젝트나 개인적인 내용은 여기로 보내지 않는다. 무료 제미나이에 보낸 글은 구글이 제품 개선에 쓸 수 있다.
const { runClaudeText } = require('../claudeCli');
const { askCodex } = require('../blog/codexImage');

const GEMINI_MODELS = ['gemini-3.5-flash', 'gemini-2.5-flash', 'gemini-3.5-flash', 'gemini-2.5-flash']; // 앞의 것이 막히면 다음 것. 무료는 자주 붐벼서 한 바퀴 더 돈다
const REST_MS = 15000;
const TIMEOUT_MS = 5 * 60 * 1000;

async function askGemini(system, input) {
    if (!process.env.GEMINI_API_KEY) throw new Error('GEMINI_API_KEY가 없어요');
    let last;
    for (const [i, model] of GEMINI_MODELS.entries()) {
        if (i) await new Promise((resolve) => setTimeout(resolve, REST_MS));
        try {
            const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
                method: 'POST',
                headers: { 'x-goog-api-key': process.env.GEMINI_API_KEY, 'Content-Type': 'application/json' },
                body: JSON.stringify({ systemInstruction: { parts: [{ text: system }] }, contents: [{ role: 'user', parts: [{ text: input }] }], generationConfig: { responseMimeType: 'application/json' } }),
                signal: AbortSignal.timeout(60000),
            });
            const data = await res.json();
            if (!res.ok) throw new Error(res.status === 429 ? '무료 사용 한도가 찼어요' : res.status === 503 ? '구글 서버가 붐벼요' : `제미나이 오류 (${res.status})`);
            const text = (data.candidates?.[0]?.content?.parts || []).map((p) => p.text || '').join('');
            if (!text) throw new Error('제미나이가 답하지 않았어요');
            return text;
        } catch (err) {
            last = err;
        }
    }
    throw last;
}

module.exports = {
    claude: { name: '클로드', icon: '🟠', ask: (system, input) => runClaudeText(input, system, { timeoutMs: TIMEOUT_MS }) },
    gpt: { name: 'GPT', icon: '🟢', ask: (system, input) => askCodex(`${system}\n\n도구는 쓰지 말고 바로 답하세요.\n\n${input}`) },
    gemini: { name: '제미나이', icon: '🔵', ask: askGemini },
};
