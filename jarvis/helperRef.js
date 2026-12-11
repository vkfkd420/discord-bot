// 실행 중인 보조봇의 디스코드 사용자 ID. helper.js가 로그인하면 채우고, views.js가 일을 넘길 때 멘션에 쓴다.
let helperUserId = '';
// 블로그 봇(blogBot.js)의 디스코드 사용자 ID
let blogBotUserId = '';

module.exports = {
    setHelperUserId(id) { helperUserId = id || ''; },
    getHelperUserId() { return helperUserId; },
    setBlogBotUserId(id) { blogBotUserId = id || ''; },
    getBlogBotUserId() { return blogBotUserId; },
};
