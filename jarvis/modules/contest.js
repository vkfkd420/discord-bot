// 자비스 모듈: 가상 투자 대결 (주식·비트코인) 기록 읽기
// "누가 제일 수익률이 좋아?"처럼 어떻게 물어도 저장된 기록으로 답하게 한다. 읽기만 하고 대결을 진행하지는 않는다.
const library = require('../office/library');

// 대결을 시작하기 전에 과거 가격으로 시험한 결과 (trader/backtest*.js, stocks/backtest.js, stocks/student.js)
const PAST = [
    '넷으로 똑같이 나누기: 2004년부터 1년 평균 +9.8%, 최대 손실 28%',
    '공부하는 봇: 2004년부터 1년 평균 +8.0%, 최대 손실 26%',
    '대가 따라하기: 2014년부터 달러로 +309%, 최대 손실 37% (같은 기간 S&P500은 +397%, 34%)',
    '워뇨띠 기록형: 2021년부터 -44% (같은 기간 동전 던지기 -45%, 그냥 들고 있기 +70%)',
    '정보 수집 AI: 과거 시험을 할 수 없음',
];

const percent = (x) => `${(x * 100).toFixed(1)}%`;

function standings() {
    const { start, stock, coin } = library.data();
    const player = (p, i) => ({ 순위: i + 1, 이름: p.name, 금액: Math.round(p.value), 수익률: percent(p.gain), 최대손실: percent(p.mdd) });
    return {
        시작금액: start,
        주식: stock && {
            시작한날: stock.began,
            계산한날: stock.last || '아직 첫 거래 전 (모두 0%)',
            순위: stock.players.map((p, i) => ({ ...player(p, i), [p.holding ? '담은종목' : '곧살종목']: p.parts.slice(0, 8).map((x) => `${x.name} ${percent(x.weight)}`) })),
            AI가고른이유: stock.ai,
            공부하는봇의투자법: stock.methods,
            따라하는투자자: stock.guru.map((g) => g.guru),
            AI예측: stock.calls.slice(0, 20),
        },
        코인: coin && {
            시작한날: coin.began,
            순위: coin.players.map((p, i) => ({ ...player(p, i), 끝난매매: p.trades, 이긴매매: p.wins, 지금: p.size ? `${p.size > 0 ? '오른다' : '내린다'}에 ${Math.abs(p.size).toFixed(1)}배` : '쉬는 중' })),
        },
        과거시험: PAST,
    };
}

module.exports = {
    name: 'contest',
    label: '투자 대결',
    toolDefinitions: [{
        name: 'get_investment_contest',
        description: '가상 돈으로 하는 투자 대결(주식 6명, 비트코인 7명)의 순위·수익률·담은 종목·AI 예측을 읽습니다. "누가 제일 수익률 좋아?", "어떤 투자법이 제일 좋아?", "공부하는 봇 어때?"처럼 봇들의 투자나 투자법 성적을 물으면 쓰세요. 주식과 코인을 나눠 1등과 수익률을 먼저 말하고, 시작한 지 얼마나 됐는지도 말하세요. 모두 0%면 아직 순위가 없다고 말하고 과거시험 결과를 과거 기록이라고 밝혀 알려주세요. 주식은 반년, 코인은 석 달이 안 됐으면 운일 수 있다고 덧붙이세요. 실제로 무엇을 사라고 권하지 마세요. 그래프는 http://127.0.0.1:3939/office/library 에 있습니다.',
        input_schema: { type: 'object', properties: {} },
    }],
    toolNames: new Set(['get_investment_contest']),
    executeTool: async () => JSON.stringify(standings()),
    start: null,
};
