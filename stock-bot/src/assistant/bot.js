const fs = require('fs');
const path = require('path');
const { Client, GatewayIntentBits, Partials } = require('discord.js');
const { runAgent } = require('./claude');

const MAX_MESSAGE_LENGTH = 1900;

// 채널+사용자 단위로 최근 대화를 짧게 기억해서 "응 해봐" 같은 후속 답장도 이어서 처리한다.
// 너무 오래 비면(대화 주제가 바뀌었을 가능성) 새로 시작하고, 길어지면 앞에서부터 잘라 토큰을 아낀다.
const CONVERSATION_TTL_MS = 15 * 60 * 1000;
const MAX_HISTORY_MESSAGES = 20;
const conversations = new Map();
// historyFile 옵션을 주면 대화 기록을 파일에도 저장해서 봇이 재시작돼도 이어서 대화한다.
let historyFile = null;

function loadHistoryFile() {
    try {
        const saved = JSON.parse(fs.readFileSync(historyFile, 'utf8'));
        for (const [key, entry] of Object.entries(saved)) {
            if (Date.now() - entry.updatedAt <= CONVERSATION_TTL_MS) conversations.set(key, entry);
        }
    } catch (err) {
        if (err.code !== 'ENOENT') console.error('[대화 기록] 불러오기 실패:', err.message);
    }
}

function writeHistoryFile() {
    try {
        const now = Date.now();
        const live = {};
        for (const [key, entry] of conversations) {
            if (now - entry.updatedAt <= CONVERSATION_TTL_MS) live[key] = entry;
        }
        fs.mkdirSync(path.dirname(historyFile), { recursive: true });
        const tmp = `${historyFile}.tmp`;
        fs.writeFileSync(tmp, JSON.stringify(live));
        fs.renameSync(tmp, historyFile);
    } catch (err) {
        console.error('[대화 기록] 저장 실패:', err.message);
    }
}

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
    if (historyFile) writeHistoryFile();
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

// 옵션 없이 부르면 기존 AI 비서(ASSISTANT_DISCORD_TOKEN + API 키 에이전트)로 동작한다.
// 다른 봇(예: Claude 구독 비서)은 토큰·에이전트·허용 사용자를 넘겨서 같은 디스코드 처리 로직을 재사용한다.
function startAssistantBot(options = {}) {
    const {
        token = process.env.ASSISTANT_DISCORD_TOKEN,
        tokenName = 'ASSISTANT_DISCORD_TOKEN',
        agent = runAgent,
        requireAnthropicKey = true,
        allowedUserIds = null,
        label = 'AI 비서',
        greeting = '네, 말씀하세요! 예: "삼성전자 주가 알려줘", "오늘 개발 이슈 뭐 있어?", "오늘 할 일 알려줘"',
        historyFile: historyFileOption = null,
    } = options;

    if (!token) {
        console.log(`ℹ️ ${tokenName}이 없어 자연어 ${label}는 비활성화합니다.`);
        return null;
    }
    if (requireAnthropicKey && !process.env.ANTHROPIC_API_KEY) {
        console.error(`❌ ANTHROPIC_API_KEY가 없어 자연어 ${label}를 시작할 수 없습니다.`);
        return null;
    }

    if (historyFileOption) {
        historyFile = historyFileOption;
        loadHistoryFile();
    }

    const client = new Client({
        intents: [GatewayIntentBits.Guilds, GatewayIntentBits.GuildMessages, GatewayIntentBits.MessageContent],
        partials: [Partials.Channel],
    });

    client.once('ready', (readyClient) => {
        console.log(`✅ ${label} 로그인 완료: ${readyClient.user.tag}`);
    });

    client.on('messageCreate', async (message) => {
        if (message.author.bot) return;
        if (!client.user || !message.mentions.has(client.user)) return;
        if (allowedUserIds && !allowedUserIds.includes(message.author.id)) return;

        const text = message.content.replace(/<@!?\d+>/g, '').trim();
        if (!text) {
            await message.reply(greeting);
            return;
        }

        await message.react('✅').catch(() => {});
        await message.channel.sendTyping().catch(() => {});

        const key = conversationKey(message.channel.id, message.author.id);

        try {
            const { reply, messages, afterReply } = await agent(text, { userId: message.author.id, channelId: message.channel.id }, getHistory(key));
            saveHistory(key, messages);
            for (const chunk of splitMessage(reply)) {
                await message.reply(chunk);
            }
            // 에이전트가 답변 뒤에 붙일 것(자비스의 카드 화면 등)이 있으면 보낸다.
            if (afterReply) {
                await afterReply(message).catch((err) => console.error(`[${label}] 추가 전송 실패:`, err.message));
            }
        } catch (err) {
            console.error(`[${label}] 처리 실패:`, err.message);
            await message.react('⚠️').catch(() => {});
            await message.reply(`오류가 발생했어요: ${err.message}`);
        }
    });

    client.login(token);
    return client;
}

module.exports = { startAssistantBot };
