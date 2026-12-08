// 자비스 모듈: 보조봇에게 일 넘기기
// 도구는 실행 대신 'handoff' 카드 데이터만 남기고, 자비스가 답변 뒤에 보조봇을 멘션해서 넘긴다 (views.js → helper.js가 받아서 처리).
const helperConfig = require('../helper.config');

// 보조봇 토큰이 없으면 도구를 내보내지 않는다.
const enabled = Boolean(process.env.FRIDAY_DISCORD_TOKEN);

const TOOL_DEFINITIONS = enabled
    ? [
        {
            name: 'handoff_to_helper',
            description: `${helperConfig.name}에게 일을 넘깁니다. ${helperConfig.name}의 역할: ${helperConfig.role} 사용자가 ${helperConfig.name}에게 맡기라고 했거나 이 역할에 맞는 일일 때만 쓰세요. 넘긴 뒤에는 결과를 기다리지 말고 넘겼다고만 짧게 답하세요.`,
            input_schema: {
                type: 'object',
                properties: {
                    task: {
                        type: 'string',
                        description: `${helperConfig.name}에게 보낼 요청. 지금 대화 맥락이 없어도 이해되게 필요한 정보를 모두 담은 완전한 문장으로 쓰세요.`,
                    },
                },
                required: ['task'],
            },
        },
    ]
    : [];

module.exports = {
    name: 'handoff',
    label: '일 넘기기',
    toolDefinitions: TOOL_DEFINITIONS,
    toolNames: new Set(TOOL_DEFINITIONS.map((t) => t.name)),
    async executeTool(name, input, context) {
        if (!enabled) return `${helperConfig.name} 설정이 없습니다 (FRIDAY_DISCORD_TOKEN).`;
        // 예약 실행 중에도 넘길 수 있다 (예: 매일 18시 업무일지 초안). 프라이데이는 예약·넘기기 도구가 없어 되돌아오지 않는다.
        const task = String(input.task || '').trim();
        if (!task) return '넘길 요청 내용이 비어 있습니다.';
        if (typeof context.onView !== 'function') return '지금은 일을 넘길 수 없습니다.';
        context.onView('handoff', { task });
        return `${helperConfig.name}에게 넘기는 메시지를 답변 아래에 올립니다. 결과는 ${helperConfig.name} 쪽에서 따로 답합니다.`;
    },
    start: null,
};
