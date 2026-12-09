const { callLLM } = require('./llmClient');

const SYSTEM_PROMPT = `당신은 개발자를 위한 IT/AI 뉴스 큐레이터입니다.
주어진 영문/국문 기사 목록 각각을 한국어로 간결하게 번역·요약하세요.

규칙:
- title_ko: 원제목을 자연스러운 한국어로 번역 (20~40자)
- summary_ko: 핵심 내용을 1문장(30~60자)으로 요약. 원문에 요약 텍스트가 없으면 제목을 근거로 핵심 주제를 짧게 설명
- 이미 한국어인 항목도 자연스럽게 다듬기
- JSON 배열만 출력, 다른 설명 금지`;

function extractJsonArray(text) {
    const match = text.match(/\[[\s\S]*\]/);
    if (!match) return null;
    try {
        return JSON.parse(match[0]);
    } catch {
        return null;
    }
}

function buildUserPrompt(items) {
    const list = items
        .map((item, i) => `${i + 1}. [${item.source}] ${item.title}${item.summary ? ` — ${item.summary}` : ''}`)
        .join('\n');

    return [
        '아래 기사 목록을 번역·요약하세요.',
        '',
        list,
        '',
        '출력 형식: [{"index": 1, "title_ko": "...", "summary_ko": "..."}, ...]',
    ].join('\n');
}

const BATCH_SIZE = 10;

function fallback(items) {
    return items.map((item) => ({ ...item, titleKo: item.title, summaryKo: item.summary || '' }));
}

// 가끔 JSON이 아닌 답이 와서(대체 모델로 넘어갈 때 등) 한 번 더 요청해 본다.
async function requestJsonArray(items) {
    let lastError;
    for (let attempt = 0; attempt < 2; attempt++) {
        try {
            const parsed = extractJsonArray(await callLLM(SYSTEM_PROMPT, buildUserPrompt(items)));
            if (Array.isArray(parsed)) return parsed;
            lastError = new Error('LLM 응답이 JSON 배열이 아닙니다.');
        } catch (e) {
            lastError = e;
        }
    }
    throw lastError;
}

async function summarizeBatch(items) {
    try {
        const parsed = await requestJsonArray(items);

        const byIndex = new Map(parsed.map((p) => [p.index, p]));

        return items.map((item, i) => {
            const translated = byIndex.get(i + 1);
            return {
                ...item,
                titleKo: translated?.title_ko || item.title,
                summaryKo: translated?.summary_ko || item.summary || '',
            };
        });
    } catch (e) {
        console.error('개발 이슈 요약 배치 실패, 원문으로 폴백:', e.message);
        return fallback(items);
    }
}

function chunk(items, size) {
    const chunks = [];
    for (let i = 0; i < items.length; i += size) chunks.push(items.slice(i, i + size));
    return chunks;
}

async function summarizeDevIssues(items) {
    if (!items.length) return items;

    const batches = chunk(items, BATCH_SIZE);
    const results = await Promise.all(batches.map(summarizeBatch));
    return results.flat();
}

module.exports = { summarizeDevIssues };
