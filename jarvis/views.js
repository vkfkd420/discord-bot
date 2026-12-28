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
const { buildDigestPayload } = require('../stock-bot/src/ui/devIssueView');
const { saveDigest } = require('../stock-bot/src/service/devIssueStore');
const { sendBriefingToChannel } = require('../stock-bot/src/service/briefingDelivery');
const { sendConfirm } = require('./confirm');
const { sendWorklogCard } = require('./worklogCard');
const { getHelperUserId, getBlogBotUserId } = require('./helperRef');
const office = require('./office/status');
const helperConfig = require('./helper.config');

// 한 답변에 카드가 너무 많이 붙지 않게 한다.
const MAX_VIEWS = 5;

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
        await btn.update(buildNewsPayload(news, page, regionLabel)).catch((err) => console.error('[자비스] 뉴스 넘기기 실패:', err.message));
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
        await btn.update(build(page)).catch((err) => console.error('[자비스] 일정 넘기기 실패:', err.message));
    });
    collector.on('end', () => {
        const totalPages = buildEventPages(filterEvents(events, importantOnly)).length;
        sent.edit({ components: disableCalendarControls(buildCalendarControls({ totalPages, page, importantOnly })) }).catch(() => {});
    });
}

// /개발이슈와 같은 카테고리 카드. 넘김 버튼은 main.js의 공통 버튼 처리가 저장해 둔 요약으로 받는다.
async function sendDevIssues(message, { issues, updatedAt }) {
    const sent = await message.reply(buildDigestPayload(issues, { updatedAt }));
    saveDigest(sent.id, issues, updatedAt);
}

// 보조봇을 멘션해서 일을 넘긴다. 형식은 helper.js의 parseHandoff와 맞춘다.
async function sendHandoff(message, { task, target }) {
    // target: 'blog'면 이디스, 없으면 보조봇(프라이데이)
    const helperId = target === 'blog' ? getBlogBotUserId() : getHelperUserId();
    if (!helperId) {
        return message.reply(`⚠️ ${target === 'blog' ? '이디스' : helperConfig.name} 연결이 아직 안 돼서 넘기지 못했어요.`);
    }
    office.handoff(target === 'blog' ? 'edith' : 'friday');
    return message.reply({
        content: `<@${helperId}> 📨 <@${message.author.id}>님 요청
${task}`.slice(0, 1900),
        allowedMentions: { users: [helperId] },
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
        case 'confirm':
            return sendConfirm(message, data);
        case 'handoff':
            return sendHandoff(message, data);
        case 'worklogs':
            return sendWorklogCard(message, data);
        default:
            return null;
    }
}

// 카드 하나가 실패해도 나머지는 보낸다.
// 같은 날짜 업무일지를 프로젝트별로 따로 조회했어도 ◀ ▶로 넘기는 카드 한 장으로 합친다.
function mergeWorklogViews(views) {
    const byDate = new Map();
    const result = [];
    for (const view of views) {
        if (view.type !== 'worklogs') { result.push(view); continue; }
        const prev = byDate.get(view.data.date);
        if (!prev) {
            const merged = { ...view, data: { ...view.data } };
            byDate.set(view.data.date, merged);
            result.push(merged);
        } else if (prev.data.project !== view.data.project) {
            prev.data.project = null; // 그날 업무일지 전체
        }
    }
    return result;
}

async function sendViews(message, views) {
    views = mergeWorklogViews(views);
    // 승인 버튼 카드는 개수 제한에 밀려 빠지지 않게 맨 앞에 둔다.
    const ordered = [...views.filter((v) => v.type === 'confirm'), ...views.filter((v) => v.type !== 'confirm')];
    for (const view of ordered.slice(0, MAX_VIEWS)) {
        try {
            await sendView(message, view);
        } catch (err) {
            console.error(`[자비스] ${view.type} 카드 전송 실패:`, err.message);
        }
    }
}

module.exports = { sendViews };
