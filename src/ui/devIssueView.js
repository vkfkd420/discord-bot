const {
    ContainerBuilder,
    TextDisplayBuilder,
    SeparatorBuilder,
    MessageFlags,
    SeparatorSpacingSize,
} = require('discord.js');
const { COLORS } = require('../utils/discordUi');
const { CATEGORIES } = require('../utils/fetchDevIssues');

const DEV_ISSUE_UI_VERSION = '2.0.0';
const TEXT_MAX = 3800;

// Discord Components V2 caps the *total* displayable text in a single message at 4000 chars,
// so each category gets its own message and items are packed in greedily (dropped, not just
// truncated) if a single category's items somehow still overflow that budget.
const MAX_TOTAL_TEXT = 3700;

const CATEGORY_ACCENT = {
    dev: COLORS.quote,
    ai: COLORS.voice,
    finance: COLORS.up,
    realestate: COLORS.sector,
    politics: COLORS.warning,
    international: COLORS.us,
};

const SOURCE_ICON = {
    'Hacker News': '🔶',
    TechCrunch: '🟢',
    'Hugging Face': '🤗',
    'Google AI Blog': '🔵',
    'CSS-Tricks': '🎨',
    'Smashing Magazine': '🟣',
    'web.dev': '🌐',
    연합뉴스: '🇰🇷',
    한국경제: '📈',
    매일경제: '📊',
    BBC: '🌍',
};

const HOT_THRESHOLD = 300;

function sourceLabel(item) {
    const icon = SOURCE_ICON[item.source] || '📰';
    return `${icon} ${item.source}`;
}

function truncate(text, max = TEXT_MAX) {
    if (!text) return '—';
    const s = String(text).trim();
    return s.length <= max ? s : s.slice(0, max - 3) + '...';
}

function textDisplay(content) {
    return new TextDisplayBuilder().setContent(truncate(content));
}

function separator(size = SeparatorSpacingSize.Small) {
    return new SeparatorBuilder().setDivider(true).setSpacing(size);
}

function buildMetaLine(item) {
    const parts = [sourceLabel(item)];
    if (item.timeAgo) parts.push(item.timeAgo);
    return parts.join(' · ');
}

function buildItemLine(item, index) {
    const isHot = item.type === 'hn' && (item.points || 0) >= HOT_THRESHOLD;
    const title = truncate(item.titleKo || item.title, 80);
    const summary = truncate(item.summaryKo || item.summary || '', 70);
    const meta = buildMetaLine(item);
    const prefix = isHot ? '🔥 ' : '';
    const heading = item.link
        ? `**${index + 1}. ${prefix}[${title}](${item.link})**`
        : `**${index + 1}. ${prefix}${title}**`;
    return `${heading}\n> ${summary}\n-# ${meta}`;
}

function fitItems(items, remainingBudget) {
    const included = [...items];
    while (included.length > 0) {
        const lines = included.map((item, i) => buildItemLine(item, i));
        if (lines.join('\n\n').length <= remainingBudget) return lines;
        included.pop();
    }
    return [];
}

function buildCategoryContainer(category, items) {
    const def = CATEGORIES[category];
    const container = new ContainerBuilder().setAccentColor(CATEGORY_ACCENT[category] || COLORS.neutral);

    const headerText = `# ${def.label}\n오늘의 화제 ${items.length}건`;
    const footerText = `-# 개발자·시사 이슈 · v${DEV_ISSUE_UI_VERSION}`;

    const budget = MAX_TOTAL_TEXT - headerText.length - footerText.length;
    const lines = fitItems(items, budget);

    container.addTextDisplayComponents(textDisplay(headerText));
    container.addSeparatorComponents(separator(SeparatorSpacingSize.Large));
    container.addTextDisplayComponents(textDisplay(lines.join('\n\n')));
    container.addSeparatorComponents(separator());
    container.addTextDisplayComponents(textDisplay(footerText));

    return container;
}

function buildDevIssueContainers(issues) {
    const categoryKeys = Object.keys(CATEGORIES);
    return categoryKeys
        .map((category) => ({ category, items: issues.filter((i) => i.category === category) }))
        .filter(({ items }) => items.length > 0)
        .map(({ category, items }) => buildCategoryContainer(category, items));
}

function buildDevIssuePayloads(issues) {
    return buildDevIssueContainers(issues).map((container) => ({
        flags: MessageFlags.IsComponentsV2,
        components: [container],
    }));
}

module.exports = { DEV_ISSUE_UI_VERSION, buildDevIssuePayloads, buildDevIssueContainers };
