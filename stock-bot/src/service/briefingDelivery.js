/**
 * STABLE UI v3.0 — /브리핑 Discord 전달 고정 (사용자 요청으로 카드 한 장, .md 첨부 없음)
 * 사용자 명시 요청 없이 카드 구성을 변경하지 말 것.
 */
const { EmbedBuilder } = require('discord.js');
const { DISCLAIMER } = require('./briefingFormat');

const DESCRIPTION_MAX = 4096;
const CONTENT_MAX = 2000;

function buildBriefingEmbed({ text, session, generatedAt }) {
    const body = text.length > DESCRIPTION_MAX ? `${text.slice(0, DESCRIPTION_MAX - 3)}...` : text;
    return new EmbedBuilder()
        .setColor(0x5865f2)
        .setTitle(`📋 AI 투자 브리핑 · ${session?.label || '수시'}`)
        .setDescription(body)
        .setFooter({ text: `${DISCLAIMER} · ${generatedAt} KST` });
}

// 카드 전송이 실패하면 같은 내용을 글로 보낸다.
function textFallback(briefing) {
    const text = `📢 **투자 브리핑**\n${briefing.markdown}`;
    return text.length > CONTENT_MAX ? `${text.slice(0, CONTENT_MAX - 3)}...` : text;
}

async function sendBriefingToChannel(channel, briefing) {
    try {
        await channel.send({ content: '📢 **투자 브리핑**', embeds: [buildBriefingEmbed(briefing)] });
    } catch (err) {
        console.error('[브리핑] 카드 전송 실패 → 글로 전송:', err.message);
        await channel.send({ content: textFallback(briefing) });
    }
}

async function replyBriefing(interaction, briefing) {
    try {
        await interaction.editReply({ content: '📢 **투자 브리핑**', embeds: [buildBriefingEmbed(briefing)] });
    } catch (err) {
        console.error('[브리핑] 카드 전송 실패 → 글로 전송:', err.message);
        await interaction.editReply({ content: textFallback(briefing), embeds: [] });
    }
}

module.exports = { sendBriefingToChannel, replyBriefing };
