const {
    ActionRowBuilder,
    ButtonBuilder,
    ButtonStyle,
    ContainerBuilder,
    TextDisplayBuilder,
    SeparatorBuilder,
    MessageFlags,
    SeparatorSpacingSize,
} = require('discord.js');
const { COLORS } = require('../utils/discordUi');
const { CATEGORIES } = require('../utils/fetchDevIssues');

const DEV_ISSUE_UI_VERSION = '5.0.0';
const TEXT_MAX = 3800;
const CARD_BUTTON_PREFIX = 'devissue_card:';
const HEADLINES_PER_CATEGORY = 2;

const CATEGORY_ACCENT = {
    hot: COLORS.kr,
    dev: COLORS.quote,
    ai: COLORS.voice,
    finance: COLORS.up,
    realestate: COLORS.sector,
    politics: COLORS.warning,
    international: COLORS.us,
};

const SOURCE_ICON = {
    'Hacker News': '🔶',
    'The Verge': '🔷',
    Finextra: '💳',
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

function isHotItem(item) {
    return item.type === 'hn' && (item.points || 0) >= HOT_THRESHOLD;
}

function kstTimeLabel(timestamp) {
    return new Date(timestamp).toLocaleTimeString('ko-KR', {
        timeZone: 'Asia/Seoul',
        hour: '2-digit',
        minute: '2-digit',
        hour12: false,
    });
}

// 아래 카드는 카테고리 1개 = 카드 1장. 저장된 issues만으로 항상 같은 순서가 나오므로 버튼에는 인덱스만 담는다.
function buildCards(issues) {
    return Object.keys(CATEGORIES)
        .map((category) => ({ category, items: issues.filter((i) => i.category === category) }))
        .filter(({ items }) => items.length > 0);
}

function buildHeadlineLine(item) {
    const title = truncate(item.titleKo || item.title, 60);
    const icon = SOURCE_ICON[item.source] || '📰';
    const text = item.link ? `[${title}](${item.link})` : title;
    return `- ${isHotItem(item) ? '🔥 ' : ''}${text} ${icon}`;
}

function buildSummaryText(cards) {
    return cards
        .map(({ category, items }) => {
            const lines = items.slice(0, HEADLINES_PER_CATEGORY).map(buildHeadlineLine);
            return `**${CATEGORIES[category].label}**\n${lines.join('\n')}`;
        })
        .join('\n\n');
}

function buildItemBlock(item, index) {
    const title = truncate(item.titleKo || item.title, 80);
    const summary = truncate(item.summaryKo || item.summary || '', 100);
    const icon = SOURCE_ICON[item.source] || '📰';
    const meta = [`${icon} ${item.source}`, item.timeAgo].filter(Boolean).join(' · ');
    const prefix = isHotItem(item) ? '🔥 ' : '';
    const heading = item.link
        ? `**${index + 1}. ${prefix}[${title}](${item.link})**`
        : `**${index + 1}. ${prefix}${title}**`;
    return `${heading}\n> ${summary}\n-# ${meta}`;
}

function buildCardText({ category, items }, position, total) {
    return `### ${CATEGORIES[category].label} · ${position}/${total}\n\n${items.map(buildItemBlock).join('\n\n')}`;
}

function buildCardControls(total, index) {
    return new ActionRowBuilder().addComponents(
        new ButtonBuilder()
            .setCustomId(`${CARD_BUTTON_PREFIX}${index - 1}`)
            .setEmoji('◀')
            .setStyle(ButtonStyle.Secondary)
            .setDisabled(index === 0),
        new ButtonBuilder()
            .setCustomId('devissue_page')
            .setLabel(`${index + 1} / ${total}`)
            .setStyle(ButtonStyle.Secondary)
            .setDisabled(true),
        new ButtonBuilder()
            .setCustomId(`${CARD_BUTTON_PREFIX}${index + 1}`)
            .setEmoji('▶')
            .setStyle(ButtonStyle.Primary)
            .setDisabled(index >= total - 1)
    );
}

// 한 장짜리 요약(카테고리별 헤드라인) + 아래에 카테고리별 카드를 한 장씩 넘겨본다.
function buildDigestPayload(issues, { cardIndex = 0, updatedAt = Date.now() } = {}) {
    const cards = buildCards(issues);
    const index = Math.min(Math.max(cardIndex, 0), cards.length - 1);
    const card = cards[index];

    const container = new ContainerBuilder().setAccentColor(CATEGORY_ACCENT[card.category] || COLORS.neutral);

    container.addTextDisplayComponents(textDisplay(`# 🗞️ 오늘의 이슈\n-# ${kstTimeLabel(updatedAt)} 업데이트`));
    container.addSeparatorComponents(separator(SeparatorSpacingSize.Large));
    container.addTextDisplayComponents(textDisplay(buildSummaryText(cards)));
    container.addSeparatorComponents(separator(SeparatorSpacingSize.Large));
    container.addTextDisplayComponents(textDisplay(buildCardText(card, index + 1, cards.length)));
    container.addActionRowComponents(buildCardControls(cards.length, index));

    return { flags: MessageFlags.IsComponentsV2, components: [container] };
}

module.exports = {
    DEV_ISSUE_UI_VERSION,
    CARD_BUTTON_PREFIX,
    buildDigestPayload,
};
