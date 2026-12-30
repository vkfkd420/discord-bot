// 보조봇 설정. 자비스가 일을 넘기는 두 번째 디스코드 봇이다 (jarvis/helper.js).
// 역할이 정해지면 name, role, modules만 바꾸면 된다. 토큰은 .env의 FRIDAY_DISCORD_TOKEN.
module.exports = {
    // 디스코드 표시 이름과 별개로, 자비스가 부를 때 쓰는 이름
    name: '프라이데이',

    // 자비스에게 "어떤 일을 넘기면 되는지" 알려 주는 설명이자, 보조봇 자신의 역할 지시문
    role: '프로젝트 총괄 봇입니다. 연결한 프로젝트의 진단 보고와 감시 상태를 챙기고, DevLog의 업무일지 초안 생성·확정, 할 일, 프로젝트, 작업 요약·리포트 같은 개발 업무 기록도 맡습니다.',

    // 보조봇이 쓸 자비스 모듈 (jarvis/modules). 예약(schedule)·일 넘기기(handoff)는 넣지 않는다.
    modules: ['devlog', 'projects'],
};
