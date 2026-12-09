// 업무일지 카드. 그날 업무일지가 여러 개(프로젝트별)면 한 장에 ◀ ▶ 버튼을 달아 넘겨 본다.
// 버튼 ID에 날짜·순서·프로젝트 조건을 담고 누를 때마다 DevLog에서 다시 읽으므로, 봇이 재시작돼도 버튼이 동작한다.
const { ActionRowBuilder, ButtonBuilder, ButtonStyle, EmbedBuilder, MessageFlags } = require('discord.js');
const { COLORS } = require('../stock-bot/src/utils/discordUi');
const { parseWorklog } = require('../stock-bot/src/assistant/devlogFormat');
const { loadWorklogs } = require('../stock-bot/src/assistant/devlogTools');

const BUTTON_PREFIX = 'worklog_card:';
// 한눈에 들어오게 짧게: 숫자는 한 줄, 요약은 앞부분만, 트러블슈팅·내일 할 일·메모는 있는 것만 한 줄씩. 전체 내용은 DevLog 화면에서 본다.
const SUMMARY_MAX = 200;
const LINE_MAX = 100;

function clip(text, max) {
    const oneLine = String(text).replace(/\s+/g, ' ').trim();
    return oneLine.length > max ? `${oneLine.slice(0, max - 1)}…` : oneLine;
}

function buildEmbed({ date, project, status, content }) {
    const isFinal = status === 'final';
    const worklog = parseWorklog(content);
    const lines = [];
    if (worklog) {
        lines.push(`커밋 **${worklog.commits}** · 파일 **${worklog.files}** · 오류 **${worklog.errors}**`, '', clip(worklog.summary || '요약 없음', SUMMARY_MAX));
        const extras = [
            ['🔧 **트러블슈팅**', worklog.troubleshooting],
            ['➡️ **내일 할 일**', worklog.tomorrow],
            ['🗒️ **메모**', worklog.note],
        ].filter(([, text]) => text);
        if (extras.length) {
            lines.push('');
            for (const [label, text] of extras) lines.push(`${label} ${clip(text, LINE_MAX)}`);
        }
    } else {
        lines.push(clip(content || '내용 없음', SUMMARY_MAX));
    }
    return new EmbedBuilder()
        .setColor(isFinal ? COLORS.up : COLORS.warning)
        .setTitle(`📝 ${date} · ${project}`)
        .setDescription(lines.join('\n'))
        .setFooter({ text: isFinal ? '✅ 확정됨' : '✏️ 초안 · 확정 전' });
}

// 버튼 ID는 100자까지다. 예전처럼 encodeURIComponent를 쓰면 한글 한 글자가 9자가 돼서 이름이 중간에 잘리고 버튼이 깨졌다.
// 프로젝트 이름은 그대로 넣는다 (한글도 한 글자 = 1자).
function buttonId(index, date, project) {
    return `${BUTTON_PREFIX}${index}:${date}:${project || ''}`.slice(0, 100);
}

// 예전 형식(인코딩된 이름)으로 만든 버튼도 계속 동작하게 디코딩해 보고, 실패하면 그대로 쓴다.
function parseButtonId(customId) {
    const rest = customId.slice(BUTTON_PREFIX.length);
    const [index, date] = rest.split(':', 2);
    const raw = rest.slice(`${index}:${date}:`.length);
    let project = raw;
    try { project = decodeURIComponent(raw); } catch { /* 이미 일반 문자열 */ }
    return { index: Number(index) || 0, date, project: project || null };
}

function buildPayload(items, { index = 0, date, project = null }) {
    const i = Math.min(Math.max(index, 0), items.length - 1);
    const payload = { embeds: [buildEmbed(items[i])], components: [] };
    if (items.length > 1) {
        payload.components.push(new ActionRowBuilder().addComponents(
            new ButtonBuilder()
                .setCustomId(buttonId(i - 1, date, project))
                .setEmoji('◀')
                .setStyle(ButtonStyle.Secondary)
                .setDisabled(i === 0),
            new ButtonBuilder()
                .setCustomId('worklog_page')
                .setLabel(clip(`${i + 1} / ${items.length} · ${items[i].project}`, 80))
                .setStyle(ButtonStyle.Secondary)
                .setDisabled(true),
            new ButtonBuilder()
                .setCustomId(buttonId(i + 1, date, project))
                .setEmoji('▶')
                .setStyle(ButtonStyle.Primary)
                .setDisabled(i >= items.length - 1),
        ));
    }
    return payload;
}

// views.js 'worklogs' 카드: 도구가 남긴 날짜·프로젝트 조건으로 읽어서 첫 장을 보낸다.
async function sendWorklogCard(message, { date, project = null }) {
    const items = await loadWorklogs(date, project);
    if (items.length === 0) return null;
    return message.reply(buildPayload(items, { date, project }));
}

// ◀ ▶ 버튼 (자비스·프라이데이 interactionCreate에서 부른다)
async function handleWorklogCard(interaction) {
    const { index, date, project } = parseButtonId(interaction.customId);
    // DevLog에서 다시 읽는 데 3초가 넘을 수 있어서 먼저 응답을 미뤄 둔다 (디스코드는 3초 안에 응답이 없으면 실패 처리).
    await interaction.deferUpdate();
    const items = await loadWorklogs(date, project);
    if (items.length === 0) {
        await interaction.followUp({ content: '이 업무일지를 찾지 못했어요 (삭제됐을 수 있어요).', flags: MessageFlags.Ephemeral });
        return;
    }
    await interaction.editReply(buildPayload(items, { index, date, project }));
}

module.exports = { BUTTON_PREFIX, sendWorklogCard, handleWorklogCard };
