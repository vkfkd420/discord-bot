const { SlashCommandBuilder, MessageFlags } = require('discord.js');
const { generateDevIssueDigest } = require('../service/devIssueDelivery');
const { getDigest, saveDigest } = require('../service/devIssueStore');
const { CARD_BUTTON_PREFIX, buildDigestPayload } = require('../ui/devIssueView');

module.exports = {
    data: new SlashCommandBuilder()
        .setName('개발이슈')
        .setDescription('개발·AI·금융·부동산·정치·해외 이슈를 한 장으로 요약하고 카드로 넘겨봅니다'),

    async execute(interaction) {
        try {
            await interaction.deferReply();
        } catch (err) {
            console.error('[개발이슈] defer 실패:', err.message);
            return;
        }

        try {
            const issues = await generateDevIssueDigest();
            if (!issues.length) {
                await interaction.editReply({
                    content: '❌ 개발자/AI 이슈를 불러오지 못했습니다. 잠시 후 다시 시도해 주세요.',
                });
                return;
            }

            const updatedAt = Date.now();
            const message = await interaction.editReply({
                ...buildDigestPayload(issues, { updatedAt }),
                content: null,
                embeds: [],
            });
            saveDigest(message.id, issues, updatedAt);
        } catch (err) {
            console.error('[개발이슈] 처리 실패:', err.message);
            await interaction
                .editReply({ content: '❌ 이슈를 불러오는 중 오류가 발생했습니다. 잠시 후 다시 시도해 주세요.' })
                .catch(() => {});
        }
    },

    async handleCard(interaction) {
        const digest = getDigest(interaction.message.id);
        if (!digest) {
            await interaction.reply({
                content: '이 요약은 만료됐어요 (봇이 재시작됐을 수 있어요). `/개발이슈`로 다시 확인해 주세요.',
                flags: MessageFlags.Ephemeral,
            });
            return;
        }

        const cardIndex = Number(interaction.customId.slice(CARD_BUTTON_PREFIX.length));
        await interaction.update(
            buildDigestPayload(digest.issues, { cardIndex: Number.isNaN(cardIndex) ? 0 : cardIndex, updatedAt: digest.updatedAt })
        );
    },
};
