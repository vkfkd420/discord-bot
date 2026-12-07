// 자비스 답변 아래에 붙이는 카드 화면.
// 도구(stockTools.js)가 남긴 원본 데이터로, 주식봇 슬래시 명령과 같은 카드 코드(stock-bot/src/ui 등)를 그대로 써서 그린다.
const { ComponentType, EmbedBuilder } = require('discord.js');
const { buildStockEmbed, COLORS } = require('../stock-bot/src/utils/discordUi');
const {
    NEWS_COLLECTOR_MS,
    REGION_LABELS,
    buildNewsPayload,
    buildNewsControls,
    disableNewsControls,
} = require('../stock-bot/src/ui/newsView');
const {
    CALENDAR_COLLECTOR_MS,
    buildCalendarPayload,
    buildCalendarControls,
    disableCalendarControls,
    filterEvents,
    buildEventPages,
} = require('../stock-bot/src/ui/calendarView');
const { buildWatchlistPayload } = require('../stock-bot/src/ui/watchlistView');
const { buildWhyPayload } = require('../stock-bot/src/ui/whyView');
const { CARD_BUTTON_PREFIX, buildDigestPayload } = require('../stock-bot/src/ui/devIssueView');
const { sendBriefingToChannel } = require('../stock-bot/src/service/briefingDelivery');

// 한 답변에 카드가 너무 많이 붙지 않게 한다.
const MAX_VIEWS = 5;
// 이슈 카드 넘김 버튼을 받는 시간 (주식봇은 전역 핸들러라 제한이 없지만, 자비스는 메시지마다 받는다)
const DEV_ISSUE_COLLECTOR_MS = 15 * 60 * 1000;

// 해외 종목은 전일 종가·거래량이 없어 필요한 항목만 그린다 (국내는 /주가와 같은 카드).
function buildQuoteEmbed({ item, quote }) {
    if (item.kind === 'kr') return buildStockEmbed(quote);
    return new EmbedBuilder()
        .setColor(quote.isUp ? COLORS.up : COLORS.down)
        .setAuthor({ name: 'US' })
        .setTitle(quote.name)
        .setDescription(`## ${quote.price}\n${quote.change} (${quote.changePct})`)
        .addFields({ name: '티커', value: item.ticker || '-', inline: true })
        .setFooter({ text: 'Yahoo Finance' })
        .setTimestamp();
}

function denyOthers(interaction, ownerId, what) {
    if (interaction.user.id === ownerId) return false;
    interaction.reply({ content: `본인이 요청한 ${what}만 넘길 수 있습니다.`, ephemeral: true }).catch(() => {});
    return true;
}

// /뉴스와 같은 넘김 동작
async function sendNews(message, { news, region }) {
    const regionLabel = REGION_LABELS[region] || REGION_LABELS.all;
    let page = 0;
    const sent = await message.reply(buildNewsPayload(news, page, regionLabel));
    const collector = sent.createMessageComponentCollector({ componentType: ComponentType.Button, time: NEWS_COLLECTOR_MS });
    collector.on('collect', async (btn) => {
        if (denyOthers(btn, message.author.id, '뉴스')) return;
        if (btn.customId === 'news_prev') page = Math.max(0, page - 1);
        else if (btn.customId === 'news_next') page = Math.min(news.length - 1, page + 1);
        await btn.update(buildNewsPayload(news, page, regionLabel));
    });
    collector.on('end', () => {
        sent.edit({ components: disableNewsControls(buildNewsControls(news, page)) }).catch(() => {});
    });
}

// /일정과 같은 넘김·중요 일정만 보기 동작
async function sendCalendar(message, { events }) {
    let page = 0;
    let importantOnly = true;
    const build = (p) => {
        const payload = buildCalendarPayload(events, p, importantOnly);
        page = payload._meta.safePage;
        delete payload._meta;
        return payload;
    };
    const sent = await message.reply(build(page));
    const collector = sent.createMessageComponentCollector({ componentType: ComponentType.Button, time: CALENDAR_COLLECTOR_MS });
    collector.on('collect', async (btn) => {
        if (denyOthers(btn, message.author.id, '일정')) return;
        if (btn.customId === 'cal_prev') {
            page = Math.max(0, page - 1);
        } else if (btn.customId === 'cal_next') {
            const maxPage = buildEventPages(filterEvents(events, importantOnly)).length - 1;
            page = Math.min(maxPage, page + 1);
        } else if (btn.customId === 'cal_toggle') {
            importantOnly = !importantOnly;
            page = 0;
        }
        await btn.update(build(page));
    });
    collector.on('end', () => {
        const totalPages = buildEventPages(filterEvents(events, importantOnly)).length;
        sent.edit({ components: disableCalendarControls(buildCalendarControls({ totalPages, page, importantOnly })) }).catch(() => {});
    });
}

// /개발이슈와 같은 카테고리 카드 넘김
async function sendDevIssues(message, { issues, updatedAt }) {
    const sent = await message.reply(buildDigestPayload(issues, { updatedAt }));
    const collector = sent.createMessageComponentCollector({
        componentType: ComponentType.Button,
        time: DEV_ISSUE_COLLECTOR_MS,
        filter: (btn) => btn.customId.startsWith(CARD_BUTTON_PREFIX),
    });
    collector.on('collect', async (btn) => {
        const cardIndex = Number(btn.customId.slice(CARD_BUTTON_PREFIX.length));
        await btn.update(buildDigestPayload(issues, { cardIndex: Number.isNaN(cardIndex) ? 0 : cardIndex, updatedAt }));
    });
}

async function sendView(message, { type, data }) {
    switch (type) {
        case 'quote':
            return message.reply({ embeds: [buildQuoteEmbed(data)] });
        case 'news':
            return sendNews(message, data);
        case 'calendar':
            return sendCalendar(message, data);
        case 'watchlist':
            return message.reply(buildWatchlistPayload(data.rows, data.totalCount));
        case 'why':
            return message.reply(buildWhyPayload(data));
        case 'devIssues':
            return sendDevIssues(message, data);
        case 'briefing':
            return sendBriefingToChannel(message.channel, data);
        default:
            return null;
    }
}

// 카드 하나가 실패해도 나머지는 보낸다.
async function sendViews(message, views) {
    for (const view of views.slice(0, MAX_VIEWS)) {
        try {
            await sendView(message, view);
        } catch (err) {
            console.error(`[자비스] ${view.type} 카드 전송 실패:`, err.message);
        }
    }
}

module.exports = { sendViews };
