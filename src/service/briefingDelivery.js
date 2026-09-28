/**
 * STABLE UI v1.0 — /브리핑 Discord 전달 고정
 * 사용자 명시 요청 없이 embed 구조·첨부 .md 방식을 변경하지 말 것.
 */
const { EmbedBuilder, AttachmentBuilder } = require('discord.js');
const {
    buildBriefingEmbeds,
    buildIndicesEmbed,
    chunkEmbeds,
    chunkEmbedsOneByOne,
    sanitizeEmbeds,
    embedCharCount,
} = require('../utils/discordUi');

function buildMarkdownAttachment(markdown, label) {
    const safeLabel = String(label).replace(/[^\w가-힣-]/g, '_');
    const filename = `briefing_${safeLabel}_${Date.now()}.md`;
    return new AttachmentBuilder(Buffer.from(markdown, 'utf-8'), { name: filename });
}

function buildHeaderEmbed(label, generatedAt) {
    return new EmbedBuilder()
        .setColor(0x5865f2)
        .setTitle('📋 AI 투자 브리핑')
        .setDescription(`**${generatedAt}** (KST)\n세션 \`${label}\``)
        .setFooter({ text: '헤지펀드 리서치 형식 · 전문은 .md 첨부' });
}

function prepareBriefingEmbeds(markdown, indices, label, generatedAt) {
    const header = buildHeaderEmbed(label, generatedAt);
    const indicesEmbed = buildIndicesEmbed(indices);
    const sectionEmbeds = buildBriefingEmbeds(markdown);
    return sanitizeEmbeds([header, indicesEmbed, ...sectionEmbeds]);
}

function logChunkStats(chunks) {
    console.log(
        `[브리핑] embed ${chunks.reduce((n, c) => n + c.length, 0)}개 → 메시지 ${chunks.length}개`,
        chunks
            .map((c, i) => `#${i + 1}:${c.length}ea/${c.reduce((s, e) => s + embedCharCount(e), 0)}ch`)
            .join(' ')
    );
}

async function sendChunkWithRetry(sendFn, embeds) {
    try {
        await sendFn(embeds);
        return 1;
    } catch (err) {
        console.error(
            `[브리핑] 묶음 실패 (${embeds.length}개, ${embeds.reduce((s, e) => s + embedCharCount(e), 0)}ch):`,
            err.message
        );
    }

    let sent = 0;
    for (const single of chunkEmbedsOneByOne(embeds)) {
        try {
            await sendFn(single);
            sent++;
        } catch (err) {
            console.error('[브리핑] 단일 embed 실패:', err.message);
        }
    }
    return sent;
}

async function deliverBriefingChunks(chunks, { buildContent, sendFirst, sendNext }) {
    logChunkStats(chunks);
    let sent = 0;
    let firstDelivered = false;

    for (let i = 0; i < chunks.length; i++) {
        const sendFn = async (embeds) => {
            const payload = { content: buildContent(i, chunks.length), embeds };
            if (!firstDelivered) {
                await sendFirst(payload);
                firstDelivered = true;
            } else {
                await sendNext(payload);
            }
        };

        sent += await sendChunkWithRetry(sendFn, chunks[i]);
    }

    return sent;
}

async function sendBriefingToChannel(channel, { markdown, indices, label, generatedAt }) {
    const mdFile = buildMarkdownAttachment(markdown, label);
    const chunks = chunkEmbeds(prepareBriefingEmbeds(markdown, indices, label, generatedAt));

    const sent = await deliverBriefingChunks(chunks, {
        buildContent: (i, total) =>
            i === 0
                ? total > 1
                    ? `📢 **투자 브리핑** (1/${total})`
                    : '📢 **투자 브리핑**'
                : `📋 **투자 브리핑** (${i + 1}/${total})`,
        sendFirst: (payload) => channel.send({ ...payload, files: [mdFile] }),
        sendNext: (payload) => channel.send(payload),
    });

    if (sent === 0) {
        await channel.send({
            content: '📢 **투자 브리핑** — embed 전송에 실패해 `.md` 전문만 첨부합니다.',
            embeds: sanitizeEmbeds([buildHeaderEmbed(label, generatedAt), buildIndicesEmbed(indices)]),
            files: [mdFile],
        });
    }
}

async function replyBriefing(interaction, { markdown, indices, label, generatedAt }) {
    const mdFile = buildMarkdownAttachment(markdown, label);
    const chunks = chunkEmbeds(prepareBriefingEmbeds(markdown, indices, label, generatedAt));

    const sent = await deliverBriefingChunks(chunks, {
        buildContent: (i, total) =>
            i === 0
                ? '📢 **투자 브리핑** (수동) · 카드 + `.md` 전문'
                : `📋 **브리핑 계속** (${i + 1}/${total})`,
        sendFirst: (payload) => interaction.editReply({ ...payload, files: [mdFile] }),
        sendNext: (payload) => interaction.followUp(payload),
    });

    if (sent === 0) {
        await interaction.editReply({
            content: '📢 **투자 브리핑** — embed 전송에 실패해 `.md` 전문만 첨부합니다.',
            embeds: sanitizeEmbeds([buildHeaderEmbed(label, generatedAt), buildIndicesEmbed(indices)]),
            files: [mdFile],
        });
    }
}

module.exports = { sendBriefingToChannel, replyBriefing };
