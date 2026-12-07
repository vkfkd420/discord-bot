/**

 * STABLE UI v3.0 — /왜 퀀트 분석 (Discord Components V2)

 */

const {

    ContainerBuilder,

    TextDisplayBuilder,

    SectionBuilder,

    SeparatorBuilder,

    ButtonBuilder,

    ButtonStyle,

    MessageFlags,

    SeparatorSpacingSize,

} = require('discord.js');

const { COLORS } = require('../utils/discordUi');



const WHY_UI_VERSION = '3.0.0';

const TEXT_MAX = 3800;



const FLOW_LABEL = {

    strong: '🟢 강세',

    neutral: '🟡 중립',

    weak: '🔴 약세',

};



const OPTION_LABEL = {

    undervalued: '🟢 저평가',

    normal: '🟡 정상',

    caution: '🟠 경계',

    overheated: '🔴 과열',

};



function truncate(text, max = TEXT_MAX) {

    if (!text) return '—';

    const s = String(text).trim();

    return s.length <= max ? s : s.slice(0, max - 3) + '...';

}



function textDisplay(content) {

    return new TextDisplayBuilder().setContent(truncate(content, TEXT_MAX));

}



function separator() {

    return new SeparatorBuilder().setDivider(true).setSpacing(SeparatorSpacingSize.Small);

}



function buildExpectationText(expectations) {

    if (!expectations?.length) return '—';

    return expectations.map((e) => `· ${e}`).join('\n');

}



function buildWhyContainer({ quote, analysis }) {

    const accentColor = quote.isUp ? COLORS.up : COLORS.down;



    const container = new ContainerBuilder().setAccentColor(accentColor);



    container.addTextDisplayComponents(

        textDisplay(`# 📈 ${quote.name}\n\n🔥 ${analysis.headline}`)

    );



    container.addSeparatorComponents(separator());



    container.addSectionComponents(

        new SectionBuilder()

            .addTextDisplayComponents(

                textDisplay(

                    [

                        `${quote.price} · **${quote.changePct}** · ${quote.change}`,

                        `거래량 ${quote.volume}`,

                    ].join('\n')

                )

            )

            .setButtonAccessory(

                new ButtonBuilder()

                    .setCustomId('why_quote_badge')

                    .setLabel(quote.changePct.replace(/[+-]/, '').slice(0, 12))

                    .setEmoji(quote.isUp ? '📈' : '📉')

                    .setStyle(quote.isUp ? ButtonStyle.Success : ButtonStyle.Danger)

                    .setDisabled(true)

            )

    );



    container.addSeparatorComponents(separator());



    container.addTextDisplayComponents(

        textDisplay(

            [

                '### 🧠 시장 기대',

                buildExpectationText(analysis.marketExpectation),

                '',

                '### 💰 자금 흐름',

                FLOW_LABEL[analysis.flowSignal] || FLOW_LABEL.neutral,

                '',

                '### ⚡ 옵션 신호',

                OPTION_LABEL[analysis.optionSignal] || OPTION_LABEL.normal,

                '',

                '### 🎯 액션',

                `**${analysis.action}** (${analysis.confidence}/100)`,

                '',

                '### ⚠️ 리스크',

                analysis.risk,

            ].join('\n')

        )

    );



    container.addTextDisplayComponents(

        textDisplay(`-# ${quote.market} · AI 퀀트 분석 · v${WHY_UI_VERSION}`)

    );



    return container;

}



function buildWhyPayload({ quote, analysis }) {

    return {

        flags: MessageFlags.IsComponentsV2,

        components: [buildWhyContainer({ quote, analysis })],

    };

}



module.exports = {

    WHY_UI_VERSION,

    buildWhyPayload,

    buildWhyContainer,

};

