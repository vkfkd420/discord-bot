// 자비스 모듈: 주식 (시세·뉴스·브리핑·관심종목·개발 이슈)
// 도구 코드는 주식봇의 stock-bot/src/assistant/stockTools.js를 그대로 쓴다.
const { STOCK_TOOL_DEFINITIONS, STOCK_TOOL_NAMES, executeStockTool } = require('../../stock-bot/src/assistant/stockTools');
const { loadCache } = require('../../stock-bot/src/service/stockSearch');

// 종목 검색 캐시는 주식 도구를 처음 쓸 때 한 번만 불러온다.
let cacheReady = null;

module.exports = {
    name: 'stock',
    label: '주식',
    toolDefinitions: STOCK_TOOL_DEFINITIONS,
    toolNames: STOCK_TOOL_NAMES,
    async executeTool(name, input, context) {
        if (!cacheReady) cacheReady = loadCache();
        await cacheReady;
        return executeStockTool(name, input, context);
    },
    // 따로 띄울 서버가 없다.
    start: null,
};
