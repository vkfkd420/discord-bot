// 보조봇: 자비스가 일을 넘기는 두 번째 디스코드 봇 (토큰: FRIDAY_DISCORD_TOKEN, 설정: helper.config.js).
// 자비스와 같은 프로세스에서 돌지만 디스코드에서는 별개 봇이다. 자비스가 멘션으로 넘긴 요청과, 허용된 사용자가 직접 멘션한 요청에 답한다.
//
// 핑퐁 방지: 보조봇에는 일 넘기기 도구가 없고, 자비스는 봇이 보낸 메시지에 반응하지 않는다(bot.js).
const { Client, GatewayIntentBits, Partials } = require('discord.js');
const helperConfig = require('./helper.config');
const { runCliAgent, SYSTEM_PROMPT } = require('./claudeCli');
const { getEnabledModules } = require('./modules');
const { setHelperUserId } = require('./helperRef');
const confirm = require('./confirm');
const worklogCard = require('./worklogCard');
const office = require('./office/status');
const weekly = require('./projects/weekly');
const devIssueCommand = require('../stock-bot/src/commands/devissue');
const { CARD_BUTTON_PREFIX } = require('../stock-bot/src/ui/devIssueView');

const MAX_MESSAGE_LENGTH = 1900;
// 예약·일 넘기기는 자비스만 쓴다.
const MODULE_NAMES = helperConfig.modules.filter((m) => m !== 'schedule' && m !== 'handoff');

const HELPER_PROMPT = `당신의 이름은 "${helperConfig.name}"입니다. ${helperConfig.role}
자비스(같은 서버의 다른 비서 봇)가 사용자 대신 넘긴 요청은 그 사용자의 요청으로 보고 처리하세요.

${SYSTEM_PROMPT}`;

function splitMessage(text) {
    const chunks = [];
    for (let i = 0; i < text.length; i += MAX_MESSAGE_LENGTH) chunks.push(text.slice(i, i + MAX_MESSAGE_LENGTH));
    return chunks.length ? chunks : [''];
}

// 자비스가 넘긴 메시지 형식(views.js): "<@보조봇> 📨 <@사용자>님 요청\n요청 내용"
function parseHandoff(content, helperId) {
    const [header, ...rest] = content.split('\n');
    const requester = [...header.matchAll(/<@!?(\d+)>/g)].map((m) => m[1]).find((id) => id !== helperId);
    return { requester, text: rest.join('\n').trim() };
}

function startHelperBot({ jarvisClient, allowedUserIds }) {
    const token = process.env.FRIDAY_DISCORD_TOKEN;
    if (!token) return null;

    const modules = getEnabledModules(MODULE_NAMES);
    const client = new Client({
        intents: [GatewayIntentBits.Guilds, GatewayIntentBits.GuildMessages, GatewayIntentBits.MessageContent],
        partials: [Partials.Channel],
        // 답변은 AI가 쓰고 뉴스 같은 외부 글의 영향을 받으므로 @everyone·역할 알림은 막고 사용자 멘션만 허용한다.
        allowedMentions: { parse: ['users'], repliedUser: true },
    });

    client.once('ready', (c) => {
        setHelperUserId(c.user.id);
        console.log(`✅ ${helperConfig.name} 로그인 완료: ${c.user.tag} (모듈: ${modules.map((m) => m.label).join(', ')})`);
    });

    client.on('messageCreate', async (message) => {
        if (!client.user || message.author.id === client.user.id) return;
        if (!message.mentions.has(client.user)) return;

        let requester;
        let text;
        if (message.author.bot) {
            // 봇 중에서는 자비스가 넘긴 것만 받는다.
            if (message.author.id !== jarvisClient.user?.id) return;
            ({ requester, text } = parseHandoff(message.content, client.user.id));
        } else {
            requester = message.author.id;
            text = message.content.replace(/<@[!&]?\d+>/g, '').trim();
        }
        if (!requester || !allowedUserIds.includes(requester)) return;
        if (!text) {
            await message.reply('네, 무엇을 할까요?');
            return;
        }

        await message.react('✅').catch(() => {});
        await message.channel.sendTyping().catch(() => {});
        if (weekly.isWeeklyRequest(text)) {
            await message.reply(await weekly.run().catch((err) => `주간 업무 정리에 실패했어요: ${err.message}`)).catch((err) => console.error('[주간 정리] 답하지 못함:', err.message));
            return;
        }
        const job = office.startJob('friday', 'desk', `일하는 중: ${office.short(text, 25)}`);
        try {
            const { reply, afterReply } = await runCliAgent(
                text,
                { userId: requester, channelId: message.channel.id, systemPrompt: HELPER_PROMPT, modules: MODULE_NAMES, onProject: (p) => job.open(p.id, `${office.short(p.name, 25)} 자료 찾아보는 중`) },
                [],
            );
            job.end('맡은 일을 마쳤어요');
            const chunks = splitMessage(reply);
            const first = await message.reply(chunks[0]);
            for (const chunk of chunks.slice(1)) await message.channel.send(chunk);
            // 카드의 버튼은 요청한 사용자만 누를 수 있게 사용자 기준으로 넘긴다.
            if (afterReply) {
                const target = { author: { id: requester }, channel: message.channel, reply: (p) => first.reply(p) };
                await afterReply(target).catch((err) => console.error(`[${helperConfig.name}] 카드 전송 실패:`, err.message));
            }
        } catch (err) {
            job.end('맡은 일을 하지 못했어요');
            console.error(`[${helperConfig.name}] 처리 실패:`, err.message);
            await message.react('⚠️').catch(() => {});
            await message.reply(`오류가 발생했어요: ${err.message}`).catch(() => {});
        }
    });

    // 보조봇이 올린 카드의 버튼은 보조봇에게 들어온다 (승인 버튼, 이슈 카드 넘김).
    client.on('interactionCreate', async (interaction) => {
        if (!interaction.isButton()) return;
        try {
            if (interaction.customId.startsWith(confirm.BUTTON_PREFIX)) await confirm.handleConfirm(interaction, modules);
            else if (interaction.customId.startsWith(CARD_BUTTON_PREFIX)) await devIssueCommand.handleCard(interaction);
            else if (interaction.customId.startsWith(worklogCard.BUTTON_PREFIX)) await worklogCard.handleWorklogCard(interaction);
        } catch (err) {
            console.error(`[${helperConfig.name}] 버튼 처리 실패:`, err.message);
        }
    });

    // 로그인에 실패하면(부팅 직후 네트워크 미연결 등) 프로세스를 끝내 감시 스크립트가 다시 띄우게 한다.
    client.login(token).catch((err) => {
        console.error(`❌ ${helperConfig.name} 로그인 실패, 프로세스를 끝내고 다시 시작합니다:`, err.message);
        process.exit(1);
    });
    return client;
}

module.exports = { startHelperBot, parseHandoff };
