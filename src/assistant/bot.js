const { Client, GatewayIntentBits, Partials } = require('discord.js');
const { runAgent } = require('./claude');

const MAX_MESSAGE_LENGTH = 1900;

// 채널+사용자 단위로 최근 대화를 짧게 기억해서 "응 해봐" 같은 후속 답장도 이어서 처리한다.
// 너무 오래 비면(대화 주제가 바뀌었을 가능성) 새로 시작하고, 길어지면 앞에서부터 잘라 토큰을 아낀다.
const CONVERSATION_TTL_MS = 15 * 60 * 1000;
const MAX_HISTORY_MESSAGES = 20;
const conversations = new Map();

function conversationKey(channelId, userId) {
    return `${channelId}:${userId}`;
}

function getHistory(key) {
    const entry = conversations.get(key);
    if (!entry) return [];
    if (Date.now() - entry.updatedAt > CONVERSATION_TTL_MS) {
        conversations.delete(key);
        return [];
    }
    return entry.messages;
}

function saveHistory(key, messages) {
    let trimmed = messages;
    while (trimmed.length > MAX_HISTORY_MESSAGES) {
        trimmed = trimmed.slice(2);
    }
    conversations.set(key, { messages: trimmed, updatedAt: Date.now() });
}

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

        const key = conversationKey(message.channel.id, message.author.id);

        try {
            const { reply, messages } = await runAgent(text, { userId: message.author.id }, getHistory(key));
            saveHistory(key, messages);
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
