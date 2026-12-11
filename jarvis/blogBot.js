// 이디스(블로그 봇): 요즘 이슈(경제·연예·스포츠 등)로 네이버 블로그 글 초안을 써 주는 디스코드 봇 (토큰: EDITH_DISCORD_TOKEN).
// 네이버는 글쓰기 API가 없고 브라우저 자동화 로그인은 도용 의심으로 막혀서, 게시는 사용자가 직접 한다.
// 자비스와 같은 프로세스에서 돌지만 디스코드에서는 별개 봇이다.
//
// - 멘션: "@이디스 FOMC 금리 결정 정리해줘" → 그 주제로 초안, "@이디스 주제 추천해줘"(또는 내용 없이) → 최근 이슈 주제 후보 8개
// - 자비스가 넘긴 요청도 받는다 (형식은 helper.js의 parseHandoff와 같음)
// - 매일 BLOG_CRON(기본 19:00)에 BLOG_CHANNEL_ID 채널에 주제 후보를 올리고, 번호를 고르면 초안을 쓴다
// - 초안 카드에 HTML과 사진을 첨부한다. 네이버에 올라오면 RSS로 알아서 확인해 기록하고([올렸어요] 버튼도 가능), 다음 주제와 겹치지 않게 한다.
const fs = require('fs');
const path = require('path');
const cron = require('node-cron');
const axios = require('axios');
const { Client, GatewayIntentBits, Partials, EmbedBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle, AttachmentBuilder, MessageFlags } = require('discord.js');
const { parseHandoff } = require('./helper');
const { setBlogBotUserId } = require('./helperRef');
const { collectNews } = require('./blog/newsArchive');
const { suggestTopics, findRelatedNews, writePost, postToText, recordPost, postedToday, loadHistory } = require('./blog/writer');
const { buildImages } = require('./blog/images');
const { fetchBlogPosts, similarity } = require('./blog/naverRss');
const { postToHtml } = require('./blog/render');

const NAME = '이디스';
const BUTTON_PREFIX = 'blog:';
const DRAFTS_FILE = path.join(__dirname, 'data', 'blog-drafts.json');
const DAILY_CRON = process.env.BLOG_CRON || '0 19 * * *';

const SUGGEST_FILE = path.join(__dirname, 'data', 'blog-suggestions.json');

// 초안·주제 후보는 재시작해도 버튼이 동작하게 파일에 둔다 (최근 20개).
function loadStore(file) {
    try {
        return JSON.parse(fs.readFileSync(file, 'utf8'));
    } catch {
        return {};
    }
}

function saveStore(file, id, value) {
    const all = loadStore(file);
    if (value) all[id] = value;
    else delete all[id];
    const kept = Object.fromEntries(Object.entries(all).slice(-20));
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const tmp = `${file}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(kept));
    fs.renameSync(tmp, file);
}

const loadDrafts = () => loadStore(DRAFTS_FILE);
const saveDraft = (id, draft) => saveStore(DRAFTS_FILE, id, draft);
const newId = () => Math.random().toString(36).slice(2, 10);

// "FOMC 금리 결정 정리해서 블로그 써줘" → "FOMC 금리 결정". 비었거나 "핫한/알아서"면 null(핫한 주제로).
function parseTopic(text) {
    const t = String(text || '')
        .replace(/(블로그|글|포스팅)/g, ' ')
        .replace(/(주제로|에\s*대해(서)?|관련(해서)?|정리해(서)?|을|를)?\s*(써|작성해|만들어|올려)\s*(줘|주세요|줄래)?[.!?]?\s*$/, '')
        .replace(/\s+/g, ' ')
        .trim();
    if (!t || /핫한|핫이슈|알아서|아무거나|추천/.test(t)) return null;
    return t;
}

function buttons(id, disabled = false) {
    return new ActionRowBuilder().addComponents(
        new ButtonBuilder().setCustomId(`${BUTTON_PREFIX}done:${id}`).setLabel('올렸어요').setStyle(ButtonStyle.Success).setDisabled(disabled),
        new ButtonBuilder().setCustomId(`${BUTTON_PREFIX}redo:${id}`).setLabel('다시 쓰기').setStyle(ButtonStyle.Secondary).setDisabled(disabled),
        new ButtonBuilder().setCustomId(`${BUTTON_PREFIX}cancel:${id}`).setLabel('취소').setStyle(ButtonStyle.Secondary).setDisabled(disabled),
    );
}

const photoFiles = (images) => images.filter((i) => i.png).map((i) => new AttachmentBuilder(i.png, { name: i.name }));

// 사진을 먼저 올린 메시지에, 그 사진들의 디스코드 주소로 사진을 건 HTML을 덧붙인다.
// 네이버는 붙여넣은 본문 속 인터넷 주소 사진은 가져가므로 [본문 복사] 한 번에 사진까지 들어간다 (주소는 하루쯤 뒤 만료).
async function attachHtml(sent, post, images) {
    const urls = new Map([...sent.attachments.values()].map((a) => [a.name, a.url]));
    const withUrl = images.map((i) => ({ ...i, url: urls.get(i.name) || null }));
    const html = new AttachmentBuilder(Buffer.from(postToHtml(post, withUrl), 'utf8'), { name: 'blog-draft.html' });
    try {
        await sent.edit({ files: [html], attachments: [...sent.attachments.values()] });
    } catch (err) {
        console.error(`[${NAME}] HTML 덧붙이기 실패, 따로 보냅니다:`, err.message);
        await sent.channel.send({ files: [html] });
    }
}

// images: buildImages 결과. 서식·사진이 들어간 HTML과 사진 PNG를 번호 순서로 첨부한다.
function draftPayload(id, draft, images) {
    const { post, reason } = draft;
    const text = postToText(post);
    const embed = new EmbedBuilder()
        .setColor(0x03c75a)
        .setTitle(`📝 ${post.title}`.slice(0, 256))
        .setDescription(text.slice(0, 3800) + (text.length > 3800 ? '\n…(전체는 첨부 파일)' : ''))
        .addFields(
            { name: '주제', value: `${post.topic}${reason ? `\n${reason}` : ''}`.slice(0, 1024), inline: false },
            { name: '근거 뉴스', value: `${post.sources.length}건`, inline: true },
            { name: '분량', value: `${text.length.toLocaleString()}자`, inline: true },
            { name: '글 유형', value: post.style || '정리형', inline: true },
        )
        .setFooter({ text: 'blog-draft.html을 브라우저로 열어 [본문 복사] → 네이버에 붙여넣기. 올리면 이디스가 알아서 확인해요' });
    const missing = images.filter((i) => !i.png);
    if (missing.length) {
        embed.addFields({ name: '🎨 직접 넣을 그림·사진', value: `${missing.map((i) => `사진 ${i.no}: ${i.missing}`).join('\n')}`.slice(0, 900) + '\n👉 그림을 그려 이 카드에 **답장으로 첨부**해 주세요. 사진을 넣은 HTML을 다시 보내 드려요.' });
    }
    return {
        content: `<@${draft.requester}> 블로그 초안이에요.`,
        embeds: [embed],
        files: photoFiles(images),
        components: [buttons(id)],
        allowedMentions: { users: [draft.requester] },
    };
}

const CATEGORY_EMOJI = { 경제: '💰', 부동산: '🏠', 'IT·테크': '💻', 연예: '🎤', 스포츠: '⚽', 사회: '📰', '생활·건강': '🌿' };

function suggestionRows(sid, count, disabled = false) {
    const pick = Array.from({ length: count }, (_, i) => new ButtonBuilder()
        .setCustomId(`${BUTTON_PREFIX}pick:${sid}:${i}`).setLabel(String(i + 1)).setStyle(ButtonStyle.Primary).setDisabled(disabled));
    const rows = [];
    for (let i = 0; i < pick.length; i += 5) rows.push(new ActionRowBuilder().addComponents(pick.slice(i, i + 5)));
    rows.push(new ActionRowBuilder().addComponents(new ButtonBuilder()
        .setCustomId(`${BUTTON_PREFIX}resuggest:${sid}`).setLabel('다시 추천').setStyle(ButtonStyle.Secondary).setDisabled(disabled)));
    return rows;
}

// 날짜별 스레드: 블로그 채널에는 그날 첫 후보 카드만 남기고, 나머지(다시 추천·초안·그림 답장)는 "📝 오늘의 블로그 · 12월 11일" 스레드(주식·이슈 스레드와 같은 형식)에 올린다.
const THREADS_FILE = path.join(__dirname, 'data', 'blog-threads.json');
const todayKey = () => new Date().toLocaleDateString('sv-SE', { timeZone: 'Asia/Seoul' }); // 2026-12-11
const threadName = () => {
    const [, m, d] = todayKey().split('-').map(Number);
    return `📝 오늘의 블로그 · ${m}월 ${d}일`;
};

// 오늘 스레드가 있으면 돌려준다 (없으면 null). 스레드는 일반 채널에서만 만든다.
async function todayThread(channel) {
    if (!channel || channel.isThread?.() || !channel.threads) return null;
    const id = loadStore(THREADS_FILE)[`${channel.id}:${todayKey()}`];
    if (!id) return null;
    return channel.threads.fetch(id).catch(() => null);
}

function rememberThread(channel, thread) {
    saveStore(THREADS_FILE, `${channel.id}:${todayKey()}`, thread.id);
}

// 오늘 스레드를 찾거나 새로 만든다. 스레드를 못 만드는 곳이면 그 채널 그대로.
async function threadFor(channel) {
    if (!channel || channel.isThread?.() || !channel.threads) return channel;
    const found = await todayThread(channel);
    if (found) return found;
    try {
        const thread = await channel.threads.create({ name: threadName(), autoArchiveDuration: 1440 });
        rememberThread(channel, thread);
        return thread;
    } catch (err) {
        console.error(`[${NAME}] 스레드를 만들지 못해 채널에 올립니다:`, err.message);
        return channel;
    }
}

// 최근 이슈에서 주제 후보를 골라 번호 버튼과 함께 보여 준다. 고르면 그 주제로 초안을 쓴다.
// 일반 채널이면 오늘 스레드가 있을 땐 그 안에, 없으면 채널에 카드를 올리고 그 카드에 오늘 스레드를 연다.
async function sendSuggestions(channel, { requester, replyTo = null }) {
    const existing = await todayThread(channel);
    if (existing) {
        channel = existing;
        replyTo = null;
    }
    const working = await (replyTo ? replyTo.reply('🔎 요즘 이슈에서 블로그 주제를 고르는 중이에요…') : channel.send('🔎 오늘의 블로그 주제 후보를 고르는 중이에요…'));
    try {
        await collectNews().catch((err) => console.error(`[${NAME}] 뉴스 수집 실패:`, err.message));
        const topics = await suggestTopics();
        const sid = newId();
        saveStore(SUGGEST_FILE, sid, { topics, requester });
        const lines = topics.map((t, i) => `**${i + 1}. ${t.topic}** — ${CATEGORY_EMOJI[t.category] || ''} ${t.category}\n　${t.reason}`);
        const embed = new EmbedBuilder()
            .setColor(0x7c5cff)
            .setTitle('📋 블로그 주제 후보 (최근 3일 이슈)')
            .setDescription(lines.join('\n').slice(0, 4000))
            .setFooter({ text: '번호를 누르면 그 주제로 초안을 써요' });
        const card = await channel.send({ content: `<@${requester}>`, embeds: [embed], components: suggestionRows(sid, topics.length), allowedMentions: { users: [requester] } });
        await working.delete().catch(() => {});
        if (!channel.isThread?.() && channel.threads) {
            const thread = await card.startThread({ name: threadName(), autoArchiveDuration: 1440 })
                .catch((err) => console.error(`[${NAME}] 스레드를 만들지 못함:`, err.message));
            if (thread) rememberThread(channel, thread);
        }
    } catch (err) {
        console.error(`[${NAME}] 주제 추천 실패:`, err.message);
        await working.edit(`⚠️ 주제 후보를 고르지 못했어요: ${err.message}`.slice(0, 1900)).catch(() => {});
    }
}

const USER_IMAGE_DIR = path.join(__dirname, 'data', 'blog-images');

// 초안의 그림·사진을 다시 만든다. 사용자가 보낸 그림이 있으면 "🎨 그림 N" 자리에 넣는다.
async function buildDraftImages(draft) {
    const images = await buildImages(draft.post);
    for (const img of images) {
        const user = draft.userImages?.[img.no];
        if (!user) continue;
        try {
            img.png = fs.readFileSync(path.join(USER_IMAGE_DIR, user.file));
            img.mime = user.mime;
            img.name = `${String(img.no).padStart(2, '0')}-illustration.${user.file.split('.').pop()}`;
            delete img.gptPrompt;
            delete img.missing;
        } catch (err) {
            console.error(`[${NAME}] 보낸 그림을 읽지 못함:`, err.message);
        }
    }
    return images;
}

// 초안 카드에 답장으로 그림을 보내면 "🎨 그림 N" 자리에 넣은 HTML을 다시 보낸다.
// 번호를 적으면("3번") 그 자리에, 아니면 비어 있는 자리부터 순서대로 넣는다.
async function addUserImages(message, draftId, draft) {
    const files = [...message.attachments.values()].filter((a) => (a.contentType || '').startsWith('image/'));
    const slots = draft.post.blocks.filter((b) => b.type === 'illustration' && b.imageNo).map((b) => b.imageNo);
    if (!slots.length) {
        await message.reply('이 초안에는 그림 넣을 자리(🎨)가 없어요.');
        return;
    }
    const userImages = { ...(draft.userImages || {}) };
    const asked = [...message.content.matchAll(/(\d+)\s*번/g)].map((m) => Number(m[1])).filter((n) => slots.includes(n));
    const targets = asked.length ? asked : slots.filter((n) => !userImages[n]).concat(slots.filter((n) => userImages[n]));
    fs.mkdirSync(USER_IMAGE_DIR, { recursive: true });
    const placed = [];
    for (let i = 0; i < files.length && i < targets.length; i++) {
        const a = files[i];
        const ext = (a.contentType.split('/')[1] || 'png').replace('jpeg', 'jpg');
        const file = `${draftId}-${targets[i]}.${ext}`;
        const res = await axios.get(a.url, { responseType: 'arraybuffer', timeout: 30000 });
        fs.writeFileSync(path.join(USER_IMAGE_DIR, file), Buffer.from(res.data));
        userImages[targets[i]] = { file, mime: a.contentType };
        placed.push(targets[i]);
    }
    const updated = { ...draft, userImages };
    saveDraft(draftId, updated);
    const images = await buildDraftImages(updated);
    const left = slots.filter((n) => !userImages[n]);
    await message.reply({
        content: `🖼 그림 ${placed.join(', ')}번 자리에 넣었어요.${left.length ? ` (남은 자리: ${left.join(', ')}번)` : ' 이제 그림 자리가 다 찼어요.'}\nHTML을 열어 [본문 복사] 후 네이버에 붙여 넣어 주세요.`,
        files: photoFiles(images),
    }).then((sent) => attachHtml(sent, updated.post, images));
}

// 주제로 글을 써서 초안 카드를 올린다. related가 없으면 보관함에서 관련 기사를 찾는다.
async function createDraft(channel, { topic, category = '경제', related = null, reason = '', requester, replyTo = null }) {
    // 일반 채널에서 부르면 오늘 스레드에 쓴다.
    const target = await threadFor(channel);
    if (target !== channel) {
        channel = target;
        replyTo = null;
    }
    const working = await (replyTo ? replyTo.reply(`✍️ "${topic}" 블로그 글을 쓰는 중이에요… (1분 안팎)`) : channel.send(`✍️ "${topic}" 블로그 글을 쓰는 중이에요… (1분 안팎)`));
    try {
        if (!related) {
            await collectNews().catch((err) => console.error(`[${NAME}] 뉴스 수집 실패:`, err.message));
            related = findRelatedNews(topic);
        }
        const post = await writePost(topic, related, category);
        const images = await buildImages(post);
        const id = newId();
        const draft = { post, reason, requester, channelId: channel.id };
        // 카드 메시지 ID를 같이 저장해, 카드에 답장으로 온 그림을 이 초안에 넣을 수 있게 한다.
        const sent = await channel.send(draftPayload(id, draft, images));
        await attachHtml(sent, post, images);
        saveDraft(id, { ...draft, messageId: sent.id });
        await working.delete().catch(() => {});
    } catch (err) {
        console.error(`[${NAME}] 초안 작성 실패:`, err.message);
        await working.edit(`⚠️ 블로그 글을 만들지 못했어요: ${err.message}`.slice(0, 1900)).catch(() => {});
    }
}

// 후보 카드 버튼을 누른 곳: 채널에 있는 카드면 그 카드에 달린 스레드(스레드 ID = 카드 메시지 ID), 아니면 누른 곳 그대로.
async function cardChannel(interaction) {
    const ch = interaction.channel;
    if (ch.isThread?.() || !ch.threads) return ch;
    return (await ch.threads.fetch(interaction.message.id).catch(() => null)) || ch;
}

function startBlogBot({ jarvisClient, allowedUserIds }) {
    const token = process.env.EDITH_DISCORD_TOKEN;
    if (!token) return null;

    const client = new Client({
        intents: [GatewayIntentBits.Guilds, GatewayIntentBits.GuildMessages, GatewayIntentBits.MessageContent],
        partials: [Partials.Channel],
        allowedMentions: { parse: ['users'], repliedUser: true },
    });

    client.once('ready', (c) => {
        setBlogBotUserId(c.user.id);
        console.log(`✅ ${NAME} 로그인 완료: ${c.user.tag} (매일 ${DAILY_CRON} 주제 후보)`);
    });

    client.on('messageCreate', async (message) => {
        if (!client.user || message.author.id === client.user.id) return;
        // 초안 카드에 답장으로 그림을 보낸 경우 (멘션 알림을 꺼도 받는다)
        if (message.reference?.messageId && message.attachments.size && allowedUserIds.includes(message.author.id)) {
            const found = Object.entries(loadDrafts()).find(([, d]) => d.messageId === message.reference.messageId);
            if (found) {
                await message.react('🖼').catch(() => {});
                await addUserImages(message, found[0], found[1])
                    .catch((err) => message.reply(`⚠️ 그림을 넣지 못했어요: ${err.message}`.slice(0, 1900)).catch(() => {}));
                return;
            }
        }
        if (!message.mentions.has(client.user)) return;
        let requester;
        let text;
        if (message.author.bot) {
            if (message.author.id !== jarvisClient.user?.id) return; // 봇 중에서는 자비스가 넘긴 것만
            ({ requester, text } = parseHandoff(message.content, client.user.id));
        } else {
            requester = message.author.id;
            text = message.content.replace(/<@!?\d+>/g, '').trim();
        }
        if (!requester || !allowedUserIds.includes(requester)) return;
        await message.react('✅').catch(() => {});
        // 주제를 주면 바로 쓰고, 없거나 "추천/핫한 주제"면 후보를 보여 준다.
        // 다른 채널(일반 채널, 자비스가 넘긴 요청 등)에서 부르면 블로그 채널(BLOG_CHANNEL_ID)에 올리고 거기로 안내한다.
        const topic = parseTopic(text);
        let channel = message.channel;
        let replyTo = message;
        const blogChannelId = process.env.BLOG_CHANNEL_ID;
        if (blogChannelId && message.channel.id !== blogChannelId) {
            const blogChannel = await client.channels.fetch(blogChannelId).catch(() => null);
            if (blogChannel) {
                channel = blogChannel;
                replyTo = null;
                await message.reply(`📝 <#${blogChannelId}> 채널에 올릴게요.`).catch(() => {});
            }
        }
        if (topic) await createDraft(channel, { topic, requester, replyTo });
        else await sendSuggestions(channel, { requester, replyTo });
    });

    client.on('interactionCreate', async (interaction) => {
        if (!interaction.isButton() || !interaction.customId.startsWith(BUTTON_PREFIX)) return;
        try {
            const [action, id, index] = interaction.customId.slice(BUTTON_PREFIX.length).split(':');
            if (action === 'pick' || action === 'resuggest') {
                if (!allowedUserIds.includes(interaction.user.id)) {
                    await interaction.reply({ content: '허용된 사용자만 누를 수 있어요.', flags: MessageFlags.Ephemeral });
                    return;
                }
                const suggestion = loadStore(SUGGEST_FILE)[id];
                if (!suggestion) {
                    await interaction.reply({ content: '이미 고른 후보이거나 오래된 후보예요.', flags: MessageFlags.Ephemeral });
                    return;
                }
                saveStore(SUGGEST_FILE, id, null);
                if (action === 'resuggest') {
                    await interaction.update({ content: '🔁 새 후보를 고르는 중이에요.', components: suggestionRows(id, suggestion.topics.length, true) });
                    await sendSuggestions(await cardChannel(interaction), { requester: interaction.user.id });
                    return;
                }
                const chosen = suggestion.topics[Number(index)];
                await interaction.update({ content: `👉 ${Number(index) + 1}번 "${chosen.topic}"을(를) 골랐어요.`, components: suggestionRows(id, suggestion.topics.length, true) });
                await createDraft(await cardChannel(interaction), {
                    topic: chosen.topic, category: chosen.category, related: chosen.related,
                    reason: `${chosen.category} · ${chosen.reason}`, requester: interaction.user.id,
                });
                return;
            }
            const draft = loadDrafts()[id];
            if (!draft) {
                await interaction.reply({ content: '이미 처리됐거나 오래된 초안이에요.', flags: MessageFlags.Ephemeral });
                return;
            }
            if (!allowedUserIds.includes(interaction.user.id)) {
                await interaction.reply({ content: '허용된 사용자만 누를 수 있어요.', flags: MessageFlags.Ephemeral });
                return;
            }
            if (action === 'cancel') {
                saveDraft(id, null);
                await interaction.update({ content: '❎ 취소한 초안이에요.', components: [buttons(id, true)] });
            } else if (action === 'redo') {
                saveDraft(id, null);
                await interaction.update({ content: '🔁 다시 쓰는 중이에요 (이 초안은 버렸어요).', components: [buttons(id, true)] });
                await createDraft(interaction.channel, { topic: draft.post.topic, category: draft.post.category, reason: draft.reason, requester: interaction.user.id });
            } else if (action === 'done') {
                // 직접 올린 글의 주제를 기록해 두고, 다음 핫한 주제를 고를 때 겹치지 않게 한다.
                recordPost({ topic: draft.post.topic, title: draft.post.title, style: draft.post.style });
                saveDraft(id, null);
                await interaction.update({ content: '✅ 블로그에 올린 초안이에요.', components: [buttons(id, true)] });
            }
        } catch (err) {
            console.error(`[${NAME}] 버튼 처리 실패:`, err.message);
        }
    });

    // 네이버 블로그(NAVER_BLOG_ID) RSS를 매일 주제 후보를 보내기 직전에 보고, 새로 올라온 글을 기록한다 ([올렸어요]를 안 눌러도 된다).
    // 초안 제목과 비슷하면 그 초안 카드를 "올림 확인"으로 바꾼다.
    const checkBlog = async () => {
        const blogId = process.env.NAVER_BLOG_ID;
        if (!blogId) return;
        try {
            const recorded = new Set(loadHistory().map((p) => p.link).filter(Boolean));
            const since = Date.now() - 2 * 24 * 3600 * 1000;
            const fresh = (await fetchBlogPosts(blogId)).filter((p) => !recorded.has(p.link) && Date.parse(p.at) >= since);
            for (const p of fresh.reverse()) {
                const drafts = Object.entries(loadDrafts());
                const best = drafts
                    .map(([id, d]) => ({ id, d, score: Math.max(similarity(d.post.title, p.title), similarity(d.post.topic, p.title)) }))
                    .sort((a, b) => b.score - a.score)[0];
                const matched = best && best.score >= 0.35 ? best : null;
                recordPost({ topic: matched ? matched.d.post.topic : p.title, title: p.title, style: matched?.d.post.style, link: p.link, at: p.at });
                console.log(`[${NAME}] 네이버에 올라온 글 확인: ${p.title}${matched ? ' (초안과 연결)' : ''}`);
                if (!matched) continue;
                saveDraft(matched.id, null);
                const channel = await client.channels.fetch(matched.d.channelId).catch(() => null);
                const card = matched.d.messageId && channel ? await channel.messages.fetch(matched.d.messageId).catch(() => null) : null;
                if (card) await card.edit({ content: `✅ 네이버에 올라온 걸 확인했어요: ${p.link}`, components: [buttons(matched.id, true)] }).catch(() => {});
            }
        } catch (err) {
            console.error(`[${NAME}] 네이버 블로그 확인 실패:`, err.message);
        }
    };

    // 뉴스를 1시간마다 모아 7일치를 쌓는다 (켜질 때도 한 번).
    const collect = () => collectNews()
        .then((n) => n && console.log(`[${NAME}] 뉴스 ${n}건 보관`))
        .catch((err) => console.error(`[${NAME}] 뉴스 수집 실패:`, err.message));
    cron.schedule('5 * * * *', collect, { timezone: 'Asia/Seoul' });
    collect();

    // 매일 정해진 시각에 주제 후보를 올린다 (BLOG_CHANNEL_ID가 있을 때만)
    if (process.env.BLOG_CHANNEL_ID) {
        cron.schedule(DAILY_CRON, async () => {
            // 오늘 이미 올린 글이 있으면 묻지 않는다 (네이버 RSS로 확인하거나 [올렸어요]를 누른 경우).
            await checkBlog();
            if (postedToday()) {
                console.log(`[${NAME}] 오늘 이미 글을 올려서 주제 후보를 건너뜁니다.`);
                return;
            }
            const channel = await client.channels.fetch(process.env.BLOG_CHANNEL_ID).catch(() => null);
            if (!channel) {
                console.error(`[${NAME}] BLOG_CHANNEL_ID 채널을 찾지 못해 오늘 주제 후보를 건너뜁니다.`);
                return;
            }
            await sendSuggestions(channel, { requester: allowedUserIds[0] });
        }, { timezone: 'Asia/Seoul' });
    }

    client.login(token).catch((err) => {
        console.error(`❌ ${NAME} 로그인 실패, 프로세스를 끝내고 다시 시작합니다:`, err.message);
        process.exit(1);
    });
    return client;
}

module.exports = { startBlogBot, parseTopic };
