const { STOCK_TOOL_DEFINITIONS, STOCK_TOOL_NAMES, executeStockTool } = require('./stockTools');
const { DEVLOG_TOOL_DEFINITIONS, DEVLOG_TOOL_NAMES, executeDevlogTool } = require('./devlogTools');

const TOOL_DEFINITIONS = [...STOCK_TOOL_DEFINITIONS, ...DEVLOG_TOOL_DEFINITIONS];

async function executeTool(name, input, context) {
    if (STOCK_TOOL_NAMES.has(name)) return executeStockTool(name, input, context);
    if (DEVLOG_TOOL_NAMES.has(name)) return executeDevlogTool(name, input);
    return `알 수 없는 도구: ${name}`;
}

module.exports = { TOOL_DEFINITIONS, executeTool };
