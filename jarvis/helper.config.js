// 보조봇 설정. 자비스가 일을 넘기는 두 번째 디스코드 봇이다 (jarvis/helper.js).
// 역할이 정해지면 name, role, modules만 바꾸면 된다. 토큰은 .env의 FRIDAY_DISCORD_TOKEN.
module.exports = {
    // 디스코드 표시 이름과 별개로, 자비스가 부를 때 쓰는 이름
    name: '프라이데이',

    // 자비스에게 "어떤 일을 넘기면 되는지" 알려 주는 설명이자, 보조봇 자신의 역할 지시문
    role: '자비스가 넘긴 일을 처리하는 보조 봇입니다. 시간이 오래 걸리는 분석이나 정리 작업을 맡습니다.',

    // 보조봇이 쓸 자비스 모듈 (jarvis/modules). 예약(schedule)·일 넘기기(handoff)는 넣지 않는다.
    modules: ['stock', 'devlog'],
};
