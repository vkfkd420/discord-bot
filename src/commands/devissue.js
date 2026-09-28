const { SlashCommandBuilder } = require('discord.js');
const { generateDevIssueDigest } = require('../service/devIssueDelivery');
const { buildDevIssuePayloads } = require('../ui/devIssueView');

module.exports = {
    data: new SlashCommandBuilder()
        .setName('개발이슈')
        .setDescription('개발·AI·금융·부동산·정치·해외 이슈를 카테고리별로 가져옵니다'),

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

            const [first, ...rest] = buildDevIssuePayloads(issues);
            await interaction.editReply({ ...first, content: null, embeds: [] });
            for (const payload of rest) {
                await interaction.followUp(payload);
            }
        } catch (err) {
            console.error('[개발이슈] 처리 실패:', err.message);
            await interaction
                .editReply({ content: '❌ 이슈를 불러오는 중 오류가 발생했습니다. 잠시 후 다시 시도해 주세요.' })
                .catch(() => {});
        }
    },
};
