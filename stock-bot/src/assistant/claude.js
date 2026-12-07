const { executeTool, TOOL_DEFINITIONS } = require('./tools');

const ANTHROPIC_API_URL = 'https://api.anthropic.com/v1/messages';
const ANTHROPIC_VERSION = '2023-06-01';
const MODEL = process.env.ANTHROPIC_MODEL || 'claude-sonnet-5';
const MAX_TOOL_TURNS = 6;

const SYSTEM_PROMPT = `당신은 "주식봇 + DevLog AI"를 대신 조작해주는 디스코드 비서입니다. 두 가지 서로 다른 도구 그룹을 다룹니다:
- 주식봇 도구: 주가 조회, 뉴스, 투자 브리핑, 경제 캘린더, 관심종목 관리, 종목 퀀트 분석(왜), 개발자·시사 이슈 다이제스트
- DevLog AI 도구: 로컬 개발 활동 추적 도구의 할 일/요약/히트맵/보고서/프로젝트 관리

사용자가 한국어로 자연스럽게 요청하면, 제공된 도구를 사용해 실제 데이터를 조회/조작하고 그 결과를 근거로 답하세요.

규칙:
- 절대로 추측하지 말고, 필요한 정보는 도구를 호출해서 확인하세요. DevLog AI 프로젝트 이름이 정확한지 모르겠으면 list_projects로 먼저 확인하세요.
- 응답은 간결한 한국어로, 실제 도구 결과를 바탕으로 요약해서 답하세요. 도구 호출 자체를 사용자에게 설명할 필요는 없습니다.
- 관심종목 조회/등록/삭제(get_watchlist, add_watchlist, remove_watchlist)는 항상 지금 대화 중인 사용자 본인 것만 다룹니다.
- 여러 도구를 순서대로 호출해야 하는 요청(예: "찾아서 등록해줘")은 필요한 만큼 순서대로 호출하세요.
- 도구 결과가 모호하거나(예: 종목/프로젝트/할 일 이름이 여러 개 일치) 실패하면, 사용자에게 그대로 상황을 설명하고 무엇을 더 알려줘야 하는지 물어보세요.`;

async function callClaude(messages) {
    const apiKey = process.env.ANTHROPIC_API_KEY;
    if (!apiKey) {
        throw new Error('ANTHROPIC_API_KEY가 .env에 설정되어 있지 않습니다.');
    }

    const response = await fetch(ANTHROPIC_API_URL, {
        method: 'POST',
        headers: {
            'content-type': 'application/json',
            'x-api-key': apiKey,
            'anthropic-version': ANTHROPIC_VERSION,
        },
        body: JSON.stringify({
            model: MODEL,
            max_tokens: 1500,
            system: SYSTEM_PROMPT,
            tools: TOOL_DEFINITIONS,
            messages,
        }),
    });

    if (!response.ok) {
        const errorBody = await response.text();
        throw new Error(`Claude 호출 실패 (${response.status}): ${errorBody}`);
    }

    return response.json();
}

// 사용자 메시지 하나를 받아, 필요한 만큼 도구를 호출한 뒤 최종 자연어 답변과 갱신된 대화 기록을 반환한다.
// history(이전 대화 메시지 배열)를 넘기면 이어서 대화하고, 생략하면 새 대화로 시작한다.
async function runAgent(userText, context, history = []) {
    const messages = [...history, { role: 'user', content: userText }];

    for (let turn = 0; turn < MAX_TOOL_TURNS; turn++) {
        const response = await callClaude(messages);
        const toolUses = response.content.filter((b) => b.type === 'tool_use');

        if (toolUses.length === 0) {
            const text = response.content
                .filter((b) => b.type === 'text')
                .map((b) => b.text || '')
                .join('\n')
                .trim();
            messages.push({ role: 'assistant', content: response.content });
            return { reply: text || '(답변을 만들지 못했어요.)', messages };
        }

        messages.push({ role: 'assistant', content: response.content });

        const toolResults = await Promise.all(
            toolUses.map(async (tu) => {
                let content;
                try {
                    content = await executeTool(tu.name, tu.input || {}, context);
                } catch (error) {
                    content = `도구 실행 중 오류: ${error.message}`;
                }
                return { type: 'tool_result', tool_use_id: tu.id, content: String(content) };
            })
        );
        messages.push({ role: 'user', content: toolResults });
    }

    return {
        reply: '요청이 너무 복잡해서 끝까지 처리하지 못했어요. 조금 더 구체적으로 나눠서 다시 말씀해주시겠어요?',
        messages,
    };
}

module.exports = { runAgent };
