const { Client, GatewayIntentBits, Partials } = require('discord.js');
const { runAgent } = require('./claude');

const MAX_MESSAGE_LENGTH = 1900;

function splitMessage(text) {
    if (text.length <= MAX_MESSAGE_LENGTH) return [text];
    const chunks = [];
    let rest = text;
    while (rest.length > 0) {
        chunks.push(rest.slice(0, MAX_MESSAGE_LENGTH));
        rest = rest.slice(MAX_MESSAGE_LENGTH);
    }
    return chunks;
}

function startAssistantBot() {
    const token = process.env.ASSISTANT_DISCORD_TOKEN;
    if (!token) {
        console.log('ℹ️ ASSISTANT_DISCORD_TOKEN이 없어 자연어 AI 비서는 비활성화합니다.');
        return null;
    }
    if (!process.env.ANTHROPIC_API_KEY) {
        console.error('❌ ANTHROPIC_API_KEY가 없어 자연어 AI 비서를 시작할 수 없습니다.');
        return null;
    }

    const client = new Client({
        intents: [GatewayIntentBits.Guilds, GatewayIntentBits.GuildMessages, GatewayIntentBits.MessageContent],
        partials: [Partials.Channel],
    });

    client.once('ready', (readyClient) => {
        console.log(`✅ AI 비서 로그인 완료: ${readyClient.user.tag}`);
    });

    client.on('messageCreate', async (message) => {
        if (message.author.bot) return;
        if (!client.user || !message.mentions.has(client.user)) return;

        const text = message.content.replace(/<@!?\d+>/g, '').trim();
        if (!text) {
            await message.reply('네, 말씀하세요! 예: "삼성전자 주가 알려줘", "오늘 개발 이슈 뭐 있어?", "오늘 할 일 알려줘"');
            return;
        }

        await message.react('✅').catch(() => {});
        await message.channel.sendTyping().catch(() => {});

        try {
            const reply = await runAgent(text, { userId: message.author.id });
            for (const chunk of splitMessage(reply)) {
                await message.reply(chunk);
            }
        } catch (err) {
            console.error('[AI 비서] 처리 실패:', err.message);
            await message.react('⚠️').catch(() => {});
            await message.reply(`오류가 발생했어요: ${err.message}`);
        }
    });

    client.login(token);
    return client;
}

module.exports = { startAssistantBot };
