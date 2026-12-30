// 이디스(블로그 봇): 요즘 이슈(경제·연예·스포츠 등)로 네이버 블로그 글 초안을 써 주는 디스코드 봇 (토큰: EDITH_DISCORD_TOKEN).
// 네이버는 글쓰기 API가 없고 브라우저 자동화 로그인은 도용 의심으로 막혀서, 게시는 사용자가 직접 한다.
// 자비스와 같은 프로세스에서 돌지만 디스코드에서는 별개 봇이다.
//
// - 멘션: "@이디스 FOMC 금리 결정 정리해줘" → 그 주제로 초안, "@이디스 주제 추천해줘"(또는 내용 없이) → 최근 이슈 주제 후보 8개
// - 자비스가 넘긴 요청도 받는다 (형식은 helper.js의 parseHandoff와 같음)
// - 평일 BLOG_MEETING_CRON(기본 09:30·13:30)에 봇 셋이 방문자 수를 보고 쓸 글을 정하는 운영 회의를 열고, 끝나면 바로 초안을 쓴다
//   ("@이디스 회의하자"로도 열림). 오늘 쓴 초안이 아직 안 올라갔으면 정해진 회의는 쉰다
// - 평일 09:10에 올린 지 1·3·7일이 된 글의 성적표를 올리고, 회의 때 세운 예상을 채점한다 ("@이디스 성적표"로 언제든 볼 수 있음)
// - 초안 카드의 [내 경험 넣기]에 겪은 일을 적으면 글 앞부분에 넣어 준다 (blog/story.js)
// - 초안 카드에 HTML과 사진을 첨부한다. 네이버에 올라오면 RSS로 알아서 확인해 기록하고([올렸어요] 버튼도 가능), 다음 주제와 겹치지 않게 한다.
const fs = require('fs');
const http = require('http');
const path = require('path');
const cron = require('node-cron');
const axios = require('axios');
const { Client, GatewayIntentBits, Partials, EmbedBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle, AttachmentBuilder, MessageFlags, SnowflakeUtil, ModalBuilder, TextInputBuilder, TextInputStyle } = require('discord.js');
const { parseHandoff } = require('./helper');
const { setBlogBotUserId } = require('./helperRef');
const { collectNews } = require('./blog/newsArchive');
const { suggestTopics, findRelatedNews, writePost, postToText, recordPost, loadHistory, plain } = require('./blog/writer');
const { buildImages, artSlots, GPT_RULES } = require('./blog/images');
const { fetchBlogPosts, similarity } = require('./blog/naverRss');
const { findOrCreateDailyThread } = require('../stock-bot/src/service/dailyThread');
const { postToHtml } = require('./blog/render');
const { uploadImages, checkImageHost } = require('./blog/imageHost');
const { drawIllustration, checkCodex } = require('./blog/codexImage');
const growth = require('./blog/growth');
const score = require('./blog/score');
const { reviewPost } = require('./blog/review');
const { addStory } = require('./blog/story');
const keywords = require('./blog/keywords');
const office = require('./office/status');
const library = require('./office/library');
const officeProjects = require('./office/projects');

const NAME = '이디스';
const BUTTON_PREFIX = 'blog:';
const DRAFTS_FILE = path.join(__dirname, 'data', 'blog-drafts.json');
const DAILY_CRON = process.env.BLOG_CRON || '0 19 * * *';

let meetingTask = null; // 회의 예약 (전광판에 다음 회의 시간을 보여 줄 때도 쓴다)
const SCORE_CRON = '10 9 * * 1-5'; // 글 성적표 (아침 회의 전에 올려서 회의에서 참고한다)
const MEETING_CRON = process.env.BLOG_MEETING_CRON || '30 9,13 * * 1-5';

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
// 오늘 쓴 초안 중 아직 네이버에 안 올라간 것. 초안을 쓴 뒤에 올라온 글이 있으면 그걸로 대신한 것으로 본다.
function waitingDraft() {
    const date = (t) => new Date(t).toLocaleDateString('sv-SE', { timeZone: 'Asia/Seoul' });
    const lastPost = Math.max(0, ...loadHistory().map((p) => Date.parse(p.at) || 0));
    return Object.values(loadDrafts()).find((d) => {
        const at = d.messageId ? SnowflakeUtil.timestampFrom(d.messageId) : 0; // 초안 카드를 올린 시각
        return at > lastPost && date(at) === date(Date.now());
    });
}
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

// "부동산관련주제로 추천해줘" → "부동산". 분야·키워드 없이 추천만 부탁했으면 null(전 분야에서).
function parseFocus(text) {
    const t = String(text || '')
        .replace(/추천\S*|실시간|속보|핫한|핫이슈|알아서|아무거나|블로그|포스팅|주제\S*|이슈\S*|관련\S*|분야\S*|쪽으로|(기사|뉴스|후보|글|거|것)(로|를|을|들|좀)?(?=\s|$)|에\s*대해\S*/g, ' ')
        .replace(/(^|\s)(오늘의?|요즘|최근|지금|방금|다른|다시|새로운|새|좀|하나|하나만|몇\s*개|뭐|써|쓸|쓸?만한|괜찮은|부탁\S*|있어\S*|있을까\S*|좋은|재밌는|인기|뜨는|있는|[가-힣]*(해|써|골라|찾아|알려)?\s*(줘|주세요|줄래))(?=[\s.!?~]|$)/g, ' ')
        .replace(/[.!?~]+/g, ' ')
        .replace(/\s+/g, ' ')
        .trim();
    return t.length >= 2 ? t : null;
}

// "실시간 핫한 기사 추천해줘"처럼 지금 이슈를 물으면 최근 24시간 기사에서만 고른다.
const wantsLive = (text) => /실시간|지금|방금|속보/.test(String(text || ''));

// [초안 열기]: 자비스가 이 컴퓨터에서 띄우는 초안 화면 주소 (BLOG_PREVIEW_PORT, 기본 3939). 이 컴퓨터에서만 열린다.
const PREVIEW_DIR = path.join(__dirname, 'data', 'blog-html');
const PREVIEW_PORT = Number(process.env.BLOG_PREVIEW_PORT) || 3939;
const previewUrl = (id) => `http://127.0.0.1:${PREVIEW_PORT}/blog/${id}`;
const openButton = (id) => new ButtonBuilder().setStyle(ButtonStyle.Link).setLabel('초안 열기').setURL(previewUrl(id));

function buttons(id, disabled = false) {
    return new ActionRowBuilder().addComponents(
        openButton(id),
        new ButtonBuilder().setCustomId(`${BUTTON_PREFIX}mine:${id}`).setLabel('내 경험 넣기').setStyle(ButtonStyle.Primary).setDisabled(disabled),
        new ButtonBuilder().setCustomId(`${BUTTON_PREFIX}done:${id}`).setLabel('올렸어요').setStyle(ButtonStyle.Success).setDisabled(disabled),
        new ButtonBuilder().setCustomId(`${BUTTON_PREFIX}redo:${id}`).setLabel('다시 쓰기').setStyle(ButtonStyle.Secondary).setDisabled(disabled),
        new ButtonBuilder().setCustomId(`${BUTTON_PREFIX}cancel:${id}`).setLabel('취소').setStyle(ButtonStyle.Secondary).setDisabled(disabled),
    );
}

const photoFiles = (images) => images.filter((i) => i.png).map((i) => new AttachmentBuilder(i.png, { name: i.name }));

// 사진을 먼저 올린 메시지에, 사진 주소를 건 HTML을 덧붙인다. [본문 복사] 한 번에 사진까지 들어간다.
// 네이버는 붙여 넣은 사진 주소를 그대로 걸어 두므로, 만료되지 않는 GitHub(blog-images 브랜치) 주소를 쓴다.
// 거기 올리지 못하면 디스코드 주소로 대신하고 알린다 (하루쯤 뒤 만료돼 네이버에서 사진이 깨짐).
async function attachHtml(sent, post, images, draftId, drawing = false) {
    let urls;
    try {
        urls = await uploadImages(draftId, images);
    } catch (err) {
        console.error(`[${NAME}] 사진 보관(GitHub) 실패:`, err.message);
        urls = new Map([...sent.attachments.values()].map((a) => [a.name, a.url]));
        await sent.channel.send('⚠️ 사진을 GitHub에 보관하지 못해 디스코드 주소로 넣었어요. 이 주소는 하루쯤 뒤 만료돼 네이버에서 사진이 깨질 수 있어요.').catch(() => {});
    }
    const withUrl = images.map((i) => ({ ...i, url: urls.get(i.name) || null }));
    const page = postToHtml(post, withUrl, { drawing });
    // [초안 열기]로 볼 수 있게 최신 HTML을 저장해 둔다 (그림을 넣을 때마다 덮어씀).
    fs.mkdirSync(PREVIEW_DIR, { recursive: true });
    fs.writeFileSync(path.join(PREVIEW_DIR, `${draftId}.html`), page);
    // 최근 30개만 남긴다 (사진이 들어 있어 파일이 크다).
    const old = fs.readdirSync(PREVIEW_DIR).map((f) => ({ f, t: fs.statSync(path.join(PREVIEW_DIR, f)).mtimeMs })).sort((a, b) => b.t - a.t).slice(30);
    for (const { f } of old) fs.rmSync(path.join(PREVIEW_DIR, f), { force: true });
    const html = new AttachmentBuilder(Buffer.from(page, 'utf8'), { name: 'blog-draft.html' });
    try {
        await sent.edit({ files: [html], attachments: [...sent.attachments.values()] });
    } catch (err) {
        console.error(`[${NAME}] HTML 덧붙이기 실패, 따로 보냅니다:`, err.message);
        await sent.channel.send({ files: [html] });
    }
}

// 프라이데이의 검수 결과 (review가 null이면 검수를 못 한 초안)
function reviewField(review) {
    if (!review) return { name: '⚠️ 프라이데이 검수', value: '검수를 끝내지 못했어요. 숫자·날짜·이름을 직접 확인해 주세요.' };
    const line = (mark) => (i) => `${mark} ${i.where ? `"${i.where}…" ` : ''}${i.problem}${i.source ? ` ([기사](${i.source}))` : ''}`;
    const lines = [`기사로 확인 ${review.checked}개 · 고침 ${review.fixed.length}개 · 직접 볼 것 ${review.open.length}개`, ...review.open.map(line('👀')), ...review.fixed.map(line('✏️'))];
    let value = lines[0];
    for (const l of lines.slice(1)) if (value.length + l.length < 1000) value += `\n${l}`; // 링크가 중간에 잘리지 않게 줄 단위로 넣는다
    return { name: '🔍 프라이데이 검수', value };
}

// images: buildImages 결과. 서식·사진이 들어간 HTML과 사진 PNG를 번호 순서로 첨부한다.
function draftPayload(id, draft, images) {
    const drawing = draft.drawing;
    const { post, reason } = draft;
    const text = postToText(post);
    const embed = new EmbedBuilder()
        .setColor(0x03c75a)
        .setTitle(`📝 ${post.title}`.slice(0, 256))
        .setDescription(text.slice(0, 2800) + (text.length > 2800 ? '\n…(전체는 첨부 파일)' : ''))
        .addFields(
            { name: '주제', value: `${post.topic}${reason ? `\n${reason}` : ''}`.slice(0, 1024), inline: false },
            { name: '근거 뉴스', value: `${post.sources.length}건`, inline: true },
            { name: '분량', value: `${text.length.toLocaleString()}자`, inline: true },
            { name: '글 유형', value: post.style || '정리형', inline: true },
        )
        .setFooter({ text: '[초안 열기](이 컴퓨터에서만) 또는 blog-draft.html을 열어 [본문 복사] → 네이버에 붙여넣기. 올리면 이디스가 알아서 확인해요' });
    if (draft.review !== undefined) embed.addFields(reviewField(draft.review));
    if (!draft.story) {
        embed.addFields({ name: '✍️ 올리기 전에 한 줄만 보태 주세요', value: `${post.ask ? `**${post.ask}**\n` : ''}[내 경험 넣기]를 눌러 겪은 일이나 생각을 한두 줄 적으면 글 앞부분에 넣어 드려요. 뉴스만 정리한 글은 네이버 검색에서 빠지기 쉬워요.` });
    }
    const missing = images.filter((i) => !i.png);
    if (missing.length) {
        embed.addFields({ name: drawing ? '🎨 그리는 중인 그림' : '🎨 직접 넣을 그림·사진', value: `${missing.map((i) => `사진 ${i.no}: ${i.missing}`).join('\n')}`.slice(0, 900) + (drawing
            ? '\n⏳ 자동으로 그려서 이 카드에 넣을게요 (한 장에 1~2분). 직접 그린 그림을 **답장으로 첨부**해도 돼요.'
            : '\n👉 그림을 그려 이 카드에 **답장으로 첨부**해 주세요. 사진을 넣은 HTML을 다시 보내 드려요.') });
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

// 날짜별 스레드: 주식·이슈와 같은 구조. 블로그 채널에는 "📝 오늘의 블로그 · 12월 14일" 안내 메시지만 남고,
// 후보 카드·초안·그림 답장은 모두 그 스레드에 올린다. 지난 날짜 스레드는 새 스레드를 만들 때 정리된다.
const BLOG_THREAD_PREFIX = '📝 오늘의 블로그 · ';

// 오늘 스레드를 찾거나 새로 만든다. 이미 스레드이거나 스레드를 못 만드는 곳이면 그 채널 그대로.
async function threadFor(channel) {
    if (!channel || channel.isThread?.() || !channel.threads) return channel;
    return (await findOrCreateDailyThread(channel, { prefix: BLOG_THREAD_PREFIX, reason: '블로그 초안' })) || channel;
}

const isMeetingRequest = (text) => /^(블로그\s*)?(운영\s*)?회의\s*(좀\s*)?(하자|해|해줘|해 줘|열어줘|열어 줘|시작|시작해|시작해줘|시작하자|소집)?[.!?~]*$/.test(String(text || '').trim());

// 봇 셋이 오늘의 블로그 스레드에서 회의를 하고 결정 카드를 올린다. 결과: { channel, topic } (회의를 못 마쳤으면 null)
// clients: { jarvis, friday, edith }. 그 봇이 채널에 글을 못 쓰면 이디스가 이름을 붙여 대신 올린다.
let meetingNow = false;
// 회의가 고른 글을 쓰는 중이면 { dropped, stop }. 회의 카드의 [다시 추천]을 누르면 그 글은 버린다. 후보 ID → 상태
const meetingRuns = new Map();

async function holdMeeting(channel, { requester, clients }) {
    if (meetingNow) {
        await channel.send('지금 회의하는 중이에요. 끝나면 결과를 올릴게요.');
        return null;
    }
    meetingNow = true;
    const jobs = {};
    let typing = null;
    try {
        channel = await threadFor(channel);
        await channel.send('🗣️ **블로그 운영 회의를 시작할게요.** (5분 안팎)');
        for (const bot of Object.keys(clients)) jobs[bot] = office.startJob(bot, 'meet', '');
        const show = (speaker, text) => {
            for (const [bot, job] of Object.entries(jobs)) job.set('meet', bot === speaker ? text : '');
        };
        const names = { jarvis: '자비스', friday: '프라이데이', edith: NAME };
        // 생각하는 동안 "입력 중"을 띄우고(10초면 사라져 8초마다 다시), 그 봇이 읽은 앞 발언에 ✅를 단다.
        const said = []; // { id, bot, readBy }
        const onThink = async (bot) => {
            show(bot, '음, 생각 좀 해 볼게요…');
            const unread = said.filter((m) => m.bot !== bot && !m.readBy.has(bot));
            for (const m of unread) m.readBy.add(bot);
            try {
                const own = await clients[bot].channels.fetch(channel.id);
                clearInterval(typing);
                const type = () => own.sendTyping().catch(() => {});
                typing = setInterval(type, 8000);
                type();
                for (const m of unread) await own.messages.react(m.id, '✅');
            } catch (err) {
                console.error(`[${NAME}] ${names[bot]} 읽음 표시 실패:`, err.message);
            }
        };
        const onSay = async (bot, { say, bubble }) => {
            clearInterval(typing);
            show(bot, office.short(bubble || say, 40));
            const payload = { content: String(say).slice(0, 1800), allowedMentions: { parse: [] } };
            try {
                const sent = await (await clients[bot].channels.fetch(channel.id)).send(payload);
                said.push({ id: sent.id, bot, readBy: new Set() });
            } catch (err) {
                console.error(`[${NAME}] ${names[bot]}이(가) 회의 스레드에 글을 쓰지 못함:`, err.message);
                await channel.send({ ...payload, content: `**${names[bot]}:** ${payload.content}` });
            }
        };
        await collectNews().catch((err) => console.error(`[${NAME}] 뉴스 수집 실패:`, err.message));
        await growth.sampleVisitors(process.env.NAVER_BLOG_ID).catch((err) => console.error(`[${NAME}] 방문자 수 기록 실패:`, err.message));
        const shown = Object.values(loadStore(SUGGEST_FILE)).slice(-5).flatMap((s) => s.topics.map((t) => t.topic));
        const { topics, pick, hypothesis } = await growth.runMeeting({ blogId: process.env.NAVER_BLOG_ID, shown, onSay, onThink });
        const sid = newId();
        saveStore(SUGGEST_FILE, sid, { topics, requester });
        const rows = suggestionRows(sid, topics.length);
        rows[0].components[pick].setDisabled(true); // 바로 쓰는 주제라 누를 필요가 없다
        const run = {};
        meetingRuns.set(sid, run);
        const { goal, samples } = growth.load();
        const embed = new EmbedBuilder()
            .setColor(0xffd84d)
            .setTitle(`📌 오늘의 결정: ${pick + 1}번 ${topics[pick].topic}`.slice(0, 250))
            .setDescription([
                `**글 방향** ${topics[pick].angle}`,
                topics[pick].search && `**검색량** ${topics[pick].search}`,
                `**예상** ${hypothesis || '(없음)'}`,
                topics.length > 1 && `\n**다른 후보**\n${topics.map((t, i) => i !== pick && `${i + 1}. ${t.topic} — ${t.angle}`).filter(Boolean).join('\n')}`,
            ].filter(Boolean).join('\n').slice(0, 4000))
            .setFooter({ text: `다른 번호를 누르면 그 주제로도 쓰고, [다시 추천]을 누르면 이 글은 그만 써요 · 목표 하루 ${goal.daily}명 (${goal.until}까지)${samples.length ? ` · 누적 ${samples.at(-1).total.toLocaleString()}명` : ''}` });
        await channel.send({ content: `<@${requester}> 회의가 끝났어요. ${pick + 1}번으로 초안을 쓸게요.`, embeds: [embed], components: rows, allowedMentions: { users: [requester] } });
        jobs.jarvis.end(`회의 결정: ${topics[pick].topic}`);
        return { channel, topic: topics[pick], sid, run };
    } catch (err) {
        console.error(`[${NAME}] 회의 실패:`, err.message);
        await channel.send(`⚠️ 회의를 끝까지 하지 못했어요: ${err.message}`.slice(0, 1900)).catch(() => {});
        return null;
    } finally {
        clearInterval(typing);
        for (const job of Object.values(jobs)) job.end();
        meetingNow = false;
    }
}

const isScoreRequest = (text) => /^(블로그\s*)?(글\s*)?성적표?\s*(좀\s*)?(보여\s*줘|알려\s*줘|확인(해\s*줘)?|줘)?[.!?~]*$/.test(String(text || '').trim());

function scoreEmbed(posts, lesson = '') {
    return new EmbedBuilder()
        .setColor(0xff97ae)
        .setTitle('📊 글 성적표')
        .setDescription(lesson ? `**배운 점** ${lesson}` : null)
        .addFields(posts.slice(0, 5).map((p) => score.describe(p)))
        .setFooter({ text: '방문자는 글을 올린 뒤 블로그 전체에서 늘어난 수예요 (글 하나의 조회수가 아니에요)' });
}

// 1·3·7일이 된 글을 채점해 오늘 스레드에 올린다. 올리는 봇은 프라이데이, 글을 못 쓰면 이디스가 대신 올린다.
async function postScores(channel, friday) {
    await growth.sampleVisitors(process.env.NAVER_BLOG_ID).catch((err) => console.error(`[${NAME}] 방문자 수 기록 실패:`, err.message));
    const job = office.startJob('friday', 'desk', '글 성적표 만드는 중…');
    try {
        const report = await score.makeReport(process.env.NAVER_BLOG_ID);
        if (!report) return;
        const target = await threadFor(channel);
        // 오래된 글부터 5개씩 나눠 담는다
        for (let i = 0; i < report.due.length; i += 5) {
            const payload = { embeds: [scoreEmbed(report.due.slice(i, i + 5), i ? '' : report.lesson)] };
            try {
                await (await friday.channels.fetch(target.id)).send(payload);
            } catch (err) {
                console.error(`[${NAME}] 프라이데이가 성적표를 올리지 못함:`, err.message);
                await target.send(payload);
            }
        }
        job.end(`글 ${report.due.length}개의 성적표를 만들었어요`);
    } finally {
        job.end();
    }
}

// 네이버 통계 화면을 캡처해 보내면 숫자를 읽어 다음 회의 자료로 남긴다.
async function addStats(message, files) {
    const images = [];
    for (const a of files.slice(0, 4)) {
        const res = await axios.get(a.url, { responseType: 'arraybuffer', timeout: 30000 });
        images.push({ mime: a.contentType.split(';')[0], data: Buffer.from(res.data).toString('base64') });
    }
    const text = await growth.readReport(images);
    await message.reply(text ? `📊 이렇게 읽었어요. 다음 회의에서 쓸게요.\n${text}`.slice(0, 1900) : '통계 화면으로 보이지 않아서 기록하지 않았어요.');
}

// 최근 이슈에서 주제 후보를 골라 번호 버튼과 함께 보여 준다. 고르면 그 주제로 초안을 쓴다.
// 일반 채널에서 부르면 오늘 스레드 안에 올린다.
// focus가 있으면 그 분야·키워드 안에서만 고른다.
async function sendSuggestions(channel, { requester, replyTo = null, focus = null, live = false }) {
    const target = await threadFor(channel);
    if (target !== channel) {
        channel = target;
        replyTo = null;
    }
    const working = await (replyTo ? replyTo.reply(`🔎 요즘 ${focus ? `${focus} ` : ''}이슈에서 블로그 주제를 고르는 중이에요…`) : channel.send(`🔎 ${focus || '오늘의 블로그'} 주제 후보를 고르는 중이에요…`));
    const job = office.startJob('edith', 'news', `${focus ? `${office.short(focus, 15)} ` : ''}기사 찾는 중…`);
    try {
        await collectNews().catch((err) => console.error(`[${NAME}] 뉴스 수집 실패:`, err.message));
        // 최근에 보여 준 후보는 다시 내지 않는다.
        const shown = Object.values(loadStore(SUGGEST_FILE)).slice(-5).flatMap((s) => s.topics.map((t) => t.topic));
        const topics = await suggestTopics({ focus, shown, live });
        job.end(`주제 후보 ${topics.length}개를 골랐어요`);
        const sid = newId();
        saveStore(SUGGEST_FILE, sid, { topics, requester, focus, live });
        const lines = topics.map((t, i) => `**${i + 1}. ${t.topic}** — ${CATEGORY_EMOJI[t.category] || ''} ${t.category}\n　${t.reason}`);
        const embed = new EmbedBuilder()
            .setColor(0x7c5cff)
            .setTitle(`📋 ${focus || '블로그'} 주제 후보 (최근 ${live ? '24시간' : focus ? '7일' : '3일'} 이슈)`.slice(0, 250))
            .setDescription(lines.join('\n').slice(0, 4000))
            .setFooter({ text: '번호를 누르면 그 주제로 초안을 써요' });
        await channel.send({ content: `<@${requester}>`, embeds: [embed], components: suggestionRows(sid, topics.length), allowedMentions: { users: [requester] } });
        await working.delete().catch(() => {});
    } catch (err) {
        job.end('주제 후보를 고르지 못했어요');
        console.error(`[${NAME}] 주제 추천 실패:`, err.message);
        await working.edit(`⚠️ 주제 후보를 고르지 못했어요: ${err.message}`.slice(0, 1900)).catch(() => {});
    }
}

const USER_IMAGE_DIR = path.join(__dirname, 'data', 'blog-images');

// 제목 이미지·포스터: 그린 그림에 글자를 얹는다. 다 그렸는데도 그림이 없으면 포스터를 글자만으로 만든다 (제목 이미지는 원래 글자만 있는 것이 들어 있다).
function composeImage(img, user, drawing) {
    try {
        if (user) img.png = img.compose({ data: fs.readFileSync(path.join(USER_IMAGE_DIR, user.file)), mime: user.mime });
    } catch (err) {
        console.error(`[${NAME}] 그림 ${img.no}번에 글자를 얹지 못함:`, err.message);
    }
    if (!img.png && !drawing) img.png = img.compose(null);
    if (!img.png) return;
    delete img.gptPrompt;
    delete img.missing;
}

// 초안의 그림·사진을 다시 만든다. 사용자가 보낸 그림이 있으면 "🎨 그림 N" 자리에 넣는다.
async function buildDraftImages(draft) {
    const images = await buildImages(draft.post);
    for (const img of images) {
        const user = draft.userImages?.[img.no];
        if (img.compose) {
            composeImage(img, user, draft.drawing);
            continue;
        }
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
    const slots = artSlots(draft.post).map((b) => b.imageNo);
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
    office.note('edith', `보내 주신 그림 ${placed.length}장을 넣었어요`);
    const images = await buildDraftImages(updated);
    const left = slots.filter((n) => !userImages[n]);
    await message.reply({
        content: `🖼 그림 ${placed.join(', ')}번 자리에 넣었어요.${left.length ? ` (남은 자리: ${left.join(', ')}번)` : ' 이제 그림 자리가 다 찼어요.'}\n[초안 열기]를 눌러 [본문 복사] 후 네이버에 붙여 넣어 주세요.`,
        files: photoFiles(images),
        components: [new ActionRowBuilder().addComponents(openButton(draftId))],
    }).then((sent) => attachHtml(sent, updated.post, images, draftId, updated.drawing));
}

// 카드가 길어 눈에 안 띄므로 카드 바로 아래에 "그리는 중" 메시지를 따로 띄운다. 재시작 뒤 이어 그릴 때는 먼저 띄운 것을 쓴다.
async function drawingNotice(card, draftId) {
    const draft = loadDrafts()[draftId];
    if (!draft) return null;
    if (draft.noticeId) return card.channel.messages.fetch(draft.noticeId).catch(() => null);
    const count = artSlots(draft.post).filter((b) => !draft.userImages?.[b.imageNo]).length;
    if (!count) return null;
    const notice = await card.reply(`🎨 그림 ${count}장을 그리는 중이에요… (한 장에 1~2분)\n다 그리면 알려 드릴게요. 네이버에는 그다음에 넣어 주세요.`).catch(() => null);
    const now = loadDrafts()[draftId];
    if (notice && now) saveDraft(draftId, { ...now, noticeId: notice.id });
    return notice;
}

async function autoDraw(card, draftId) {
    const job = office.startJob('edith', 'draw', '그림 그릴 준비 중…');
    const notice = await drawingNotice(card, draftId);
    try {
        await drawSlots(card, draftId, job);
    } finally {
        job.end();
        await notice?.delete().catch(() => {});
    }
}

// 비어 있는 그림 자리를 Codex로 그려 초안 카드에 넣는다. 못 그린 자리는 지금처럼 직접 그려 넣게 남겨 둔다.
async function drawSlots(card, draftId, job) {
    const slots = artSlots(loadDrafts()[draftId].post);
    const failed = [];
    let drawn = 0;
    for (const [i, b] of slots.entries()) {
        const before = loadDrafts()[draftId];
        if (!before) return; // 그리는 사이 취소했거나 다시 쓴 초안
        if (before.userImages?.[b.imageNo]) continue;
        job.set('draw', `그림 그리는 중 (${i + 1}/${slots.length})`, i + 1, slots.length);
        try {
            const png = await drawIllustration(b.prompt, GPT_RULES);
            const now = loadDrafts()[draftId];
            if (!now) return;
            if (now.userImages?.[b.imageNo]) continue; // 그리는 사이 직접 보낸 그림이 있으면 그걸 쓴다
            const file = `${draftId}-${b.imageNo}.png`;
            fs.mkdirSync(USER_IMAGE_DIR, { recursive: true });
            fs.writeFileSync(path.join(USER_IMAGE_DIR, file), png);
            saveDraft(draftId, { ...now, userImages: { ...now.userImages, [b.imageNo]: { file, mime: 'image/png' } } });
            drawn++;
            console.log(`[${NAME}] 그림 ${b.imageNo}번을 그림: ${draftId}`);
        } catch (err) {
            console.error(`[${NAME}] 그림 ${b.imageNo}번 실패:`, err.message);
            failed.push(`그림 ${b.imageNo}번: ${err.message}`);
        }
    }
    job.end(failed.length ? `그림 ${drawn}장을 그렸고 ${failed.length}장은 못 그렸어요` : drawn && `그림 ${drawn}장을 완성했어요`);
    const draft = loadDrafts()[draftId];
    if (!draft) return;
    delete draft.drawing;
    delete draft.noticeId;
    saveDraft(draftId, draft);
    const images = await buildDraftImages(draft);
    if (card.channel.archived) await card.channel.setArchived(false); // 오래된 스레드는 열어야 고칠 수 있다
    const sent = await card.edit({ ...draftPayload(draftId, draft, images), attachments: [] });
    await attachHtml(sent, draft.post, images, draftId);
    const lines = [];
    if (drawn) lines.push(`🖼 그림 ${drawn}장을 그려 넣었어요. 초안 페이지를 이미 열어 뒀다면 **새로고침**해 주세요.\n마음에 안 드는 그림은 초안 카드에 "2번"처럼 번호를 적어 새 그림을 답장으로 보내면 바뀌어요.`);
    if (failed.length) lines.push(`⚠️ 그리지 못한 그림이 있어요. 직접 그려 초안 카드에 답장으로 보내 주세요.\n${failed.join('\n')}`);
    if (lines.length) await sent.reply({ content: lines.join('\n\n').slice(0, 1900), components: [new ActionRowBuilder().addComponents(openButton(draftId))] });
}

// [내 경험 넣기]에 적은 이야기를 초안에 넣고 카드와 초안 화면을 새로 만든다.
async function applyStory(client, draftId, story) {
    const job = office.startJob('edith', 'desk', '들려주신 이야기를 넣는 중…');
    try {
        const post = await addStory(loadDrafts()[draftId].post, story);
        const now = loadDrafts()[draftId]; // 그 사이 그림이 들어왔을 수 있어 다시 읽는다
        if (!now) throw new Error('그 사이 처리된 초안이에요.');
        const draft = { ...now, post, story };
        saveDraft(draftId, draft);
        const channel = await client.channels.fetch(draft.channelId);
        if (channel.archived) await channel.setArchived(false);
        const card = await channel.messages.fetch(draft.messageId);
        const images = await buildDraftImages(draft);
        const sent = await card.edit({ ...draftPayload(draftId, draft, images), attachments: [] });
        await attachHtml(sent, post, images, draftId, draft.drawing);
        job.end('들려주신 이야기를 글에 넣었어요');
        return post.blocks.filter((b) => b.mine).map((b) => plain(b.text));
    } finally {
        job.end();
    }
}

// 프라이데이가 초안의 사실을 확인하고 이디스가 고친다. 검수를 못 하면 쓴 글을 그대로 쓰고 카드에 알린다.
async function checkDraft(written, job) {
    const checking = office.startJob('friday', 'desk', '이디스 초안 검수하는 중…');
    job.set('desk', '프라이데이의 검수 기다리는 중…');
    try {
        const result = await reviewPost(written, () => {
            checking.end('이디스에게 고칠 곳을 알려 줬어요');
            job.set('desk', '지적받은 곳 고치는 중…');
        });
        checking.end('초안 검수를 마쳤어요. 고칠 곳이 없어요');
        return result;
    } catch (err) {
        checking.end('초안 검수를 끝내지 못했어요');
        console.error(`[${NAME}] 초안 검수 실패:`, err.message);
        return { post: written, review: null };
    }
}

// 그림을 그리는 중인 초안을 버린다. 그리던 그림은 초안이 없어진 것을 보고 멈춘다.
async function dropDraft(channel, id, { messageId }) {
    saveDraft(id, null);
    const card = await channel.messages.fetch(messageId).catch(() => null);
    await card?.edit({ content: '❎ 다시 추천을 눌러서 버린 초안이에요.', components: [buttons(id, true)] }).catch(() => {});
}

// 회의 카드에서 [다시 추천]을 눌렀을 때: 회의가 고른 글이 아직 완성 전이면 버린다. 다 쓴 초안은 그대로 둔다.
async function dropMeetingDraft(channel, sid) {
    const run = meetingRuns.get(sid);
    if (run) {
        run.dropped = true;
        await run.stop?.();
        return true;
    }
    const [id, draft] = Object.entries(loadDrafts()).find(([, d]) => d.sid === sid && d.drawing) || [];
    if (id) await dropDraft(channel, id, draft);
    return Boolean(id);
}

// 주제로 글을 써서 초안 카드를 올린다. sid·run은 회의가 고른 글일 때만 있다. related가 없으면 보관함에서 관련 기사를 찾는다.
async function createDraft(channel, { topic, category = '경제', related = null, reason = '', angle = '', requester, replyTo = null, sid, run = {} }) {
    // 일반 채널에서 부르면 오늘 스레드에 쓴다.
    const target = await threadFor(channel);
    if (target !== channel) {
        channel = target;
        replyTo = null;
    }
    const working = await (replyTo ? replyTo.reply(`✍️ "${topic}" 블로그 글을 쓰는 중이에요… (1분 안팎)`) : channel.send(`✍️ "${topic}" 블로그 글을 쓰는 중이에요… (1분 안팎)`));
    const job = office.startJob('edith', related ? 'desk' : 'news', '자료 찾는 중…');
    run.stop = async () => {
        job.end('다시 추천을 눌러서 쓰던 글을 버렸어요');
        await working.delete().catch(() => {});
    };
    try {
        if (run.dropped) return await run.stop();
        if (!related) {
            await collectNews().catch((err) => console.error(`[${NAME}] 뉴스 수집 실패:`, err.message));
            related = findRelatedNews(topic);
        }
        job.set('desk', `글 쓰는 중: ${office.short(topic, 25)}`);
        const written = await writePost(topic, related, category, angle);
        if (run.dropped) return;
        await working.edit(`🔍 "${topic}" 초안을 프라이데이가 확인하는 중이에요… (2~4분)`).catch(() => {});
        const { post, review } = await checkDraft(written, job);
        const images = await buildImages(post);
        if (run.dropped) return;
        const id = newId();
        const drawing = images.some((i) => i.scene);
        const draft = { post, review, reason, angle, requester, channelId: channel.id, ...(sid && { sid }), ...(drawing && { drawing }) };
        // 카드 메시지 ID를 같이 저장해, 카드에 답장으로 온 그림을 이 초안에 넣을 수 있게 한다.
        const sent = await channel.send(draftPayload(id, draft, images));
        await attachHtml(sent, post, images, id, drawing);
        saveDraft(id, { ...draft, messageId: sent.id });
        if (run.dropped) return await dropDraft(channel, id, { messageId: sent.id }); // 카드를 올리는 사이에 눌렀다
        meetingRuns.delete(sid);
        job.end('블로그 초안을 다 썼어요');
        await working.delete().catch(() => {});
        // 그림은 오래 걸리므로 초안을 먼저 보여 주고 뒤에서 그린다.
        if (drawing) autoDraw(sent, id).catch((err) => console.error(`[${NAME}] 그림 넣기 실패:`, err.message));
    } catch (err) {
        if (run.dropped) return;
        job.end('블로그 초안을 쓰지 못했어요');
        console.error(`[${NAME}] 초안 작성 실패:`, err.message);
        await working.edit(`⚠️ 블로그 글을 만들지 못했어요: ${err.message}`.slice(0, 1900)).catch(() => {});
    } finally {
        meetingRuns.delete(sid);
    }
}

// [초안 열기] 주소를 이 컴퓨터(127.0.0.1)에서만 열어 준다. /blog/{초안 ID} → 저장해 둔 최신 초안 HTML.
// /office, /office/3d → 봇들이 일하는 모습을 보여 주는 3D 사무실 화면.
// /office/state → 사무실 화면이 읽는 지금 상태, /office/board → 3D 전광판에 보여 줄 블로그 숫자.
// /office/projects → 사무실 1.5층과 목록에 보여 줄 연결한 프로젝트, /office/projects/plug → 플러그 꽂기·뽑기.
// /office/library → 가상 투자 대결 기록을 보여 주는 자료실, /office/library/data → 자료실이 읽는 기록.
function startPreviewServer() {
    const server = http.createServer((req, res) => {
        const url = req.url.split('?')[0];
        if (url === '/office/state') {
            res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
            res.end(JSON.stringify(office.snapshot()));
            return;
        }
        if (url === '/office/board') {
            let board = null;
            try {
                board = { ...growth.boardData(), next: meetingTask?.getNextRun() ?? null };
            } catch (err) {
                console.error(`[${NAME}] 전광판 숫자를 읽지 못함:`, err.message);
            }
            res.writeHead(board ? 200 : 500, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
            res.end(JSON.stringify(board));
            return;
        }
        if (url.startsWith('/office/projects')) {
            officeProjects.handle(req, res);
            return;
        }
        if (url === '/office/library/data') {
            let data = null;
            try {
                data = library.data();
            } catch (err) {
                console.error(`[${NAME}] 자료실 기록을 읽지 못함:`, err.message);
            }
            res.writeHead(data ? 200 : 500, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
            res.end(JSON.stringify(data));
            return;
        }
        const m = /^\/blog\/([a-z0-9]{6,12})$/.exec(url);
        const page = { '/office': 'office3d.html', '/office/3d': 'office3d.html', '/office/library': 'library.html' }[url];
        const file = page ? path.join(__dirname, 'office', page) : m && path.join(PREVIEW_DIR, `${m[1]}.html`);
        if (!file || !fs.existsSync(file)) {
            res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
            res.end('초안을 찾지 못했어요. 오래됐거나 아직 만들어지는 중이에요.');
            return;
        }
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        fs.createReadStream(file).pipe(res);
    });
    server.on('error', (err) => console.error(`[${NAME}] 초안 화면 서버를 열지 못함 (포트 ${PREVIEW_PORT}):`, err.message));
    server.listen(PREVIEW_PORT, '127.0.0.1');
}

function startBlogBot({ jarvisClient, helperClient = null, allowedUserIds }) {
    startPreviewServer(); // 사무실 화면에서 프로젝트를 연결하므로 이디스가 없어도 연다
    const token = process.env.EDITH_DISCORD_TOKEN;
    if (!token) return null;

    const client = new Client({
        intents: [GatewayIntentBits.Guilds, GatewayIntentBits.GuildMessages, GatewayIntentBits.MessageContent],
        partials: [Partials.Channel],
        allowedMentions: { parse: ['users'], repliedUser: true },
    });

    client.once('ready', (c) => {
        setBlogBotUserId(c.user.id);
        console.log(`✅ ${NAME} 로그인 완료: ${c.user.tag} (블로그 회의 ${MEETING_CRON})`);
        checkImageHost()
            .then(() => console.log(`[${NAME}] 사진 보관(GitHub blog-images) 연결 확인`))
            .catch((err) => console.error(`[${NAME}] 사진 보관(GitHub) 연결 실패:`, err.message));
        checkCodex()
            .then(() => console.log(`[${NAME}] 그림 그리기(Codex) 로그인 확인`))
            .catch((err) => console.error(`[${NAME}] 그림 그리기(Codex)를 쓸 수 없음:`, err.message));
        if (keywords.enabled()) {
            keywords.searchVolumes(['블로그'])
                .then(() => console.log(`[${NAME}] 검색량(네이버 검색광고) 연결 확인`))
                .catch((err) => console.error(`[${NAME}] 검색량을 볼 수 없음:`, err.message));
        }
        // 그리는 도중에 꺼졌던 초안은 이어서 그린다.
        for (const [id, d] of Object.entries(loadDrafts()).filter(([, d]) => d.drawing && d.messageId)) {
            client.channels.fetch(d.channelId)
                .then((channel) => channel.messages.fetch(d.messageId))
                .then((card) => autoDraw(card, id))
                .catch((err) => console.error(`[${NAME}] 그림 이어 그리기 실패:`, err.message));
        }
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
        const pictures = [...message.attachments.values()].filter((a) => (a.contentType || '').startsWith('image/'));
        if (pictures.length && /통계|방문|조회|유입/.test(text)) {
            await addStats(message, pictures).catch((err) => message.reply(`⚠️ 통계를 읽지 못했어요: ${err.message}`.slice(0, 1900)).catch(() => {}));
            return;
        }
        const goalMatch = /^(?:블로그\s*)?목표\D{0,15}([\d,]+)\s*명/.exec(text);
        if (goalMatch) {
            const daily = Number(goalMatch[1].replace(/,/g, ''));
            if (!daily) return;
            const goal = growth.setGoal(daily);
            await message.reply(`🎯 목표를 바꿨어요: ${goal.until}까지 하루 방문자 ${goal.daily.toLocaleString()}명`);
            return;
        }
        if (isScoreRequest(text)) {
            const posts = score.recent();
            await message.reply(posts.length ? { embeds: [scoreEmbed(posts)] } : '아직 성적을 볼 글이 없어요. 방문자 기록을 시작한 뒤에 올린 글부터 나와요.');
            return;
        }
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
        if (isMeetingRequest(text)) await meet(channel, requester);
        else if (topic) await createDraft(channel, { topic, requester, replyTo });
        else await sendSuggestions(channel, { requester, replyTo, focus: parseFocus(text), live: wantsLive(text) });
    });

    client.on('interactionCreate', async (interaction) => {
        if (interaction.isModalSubmit() && interaction.customId.startsWith(`${BUTTON_PREFIX}mine:`)) {
            try {
                const id = interaction.customId.split(':').pop();
                if (!allowedUserIds.includes(interaction.user.id)) return;
                await interaction.deferReply();
                if (!loadDrafts()[id]) throw new Error('이미 처리됐거나 오래된 초안이에요.');
                const added = await applyStory(client, id, interaction.fields.getTextInputValue('story').trim());
                await interaction.editReply({
                    content: `✍️ 글 앞부분에 이렇게 넣었어요. 고치고 싶으면 [내 경험 넣기]를 다시 눌러 주세요.\n\n**${added[0]}**\n${added.slice(1).join('\n')}`.slice(0, 1900),
                    components: [new ActionRowBuilder().addComponents(openButton(id))],
                });
            } catch (err) {
                console.error(`[${NAME}] 이야기 넣기 실패:`, err.message);
                await interaction.editReply(`⚠️ 이야기를 넣지 못했어요: ${err.message}`.slice(0, 1900)).catch(() => {});
            }
            return;
        }
        if (!interaction.isButton() || !interaction.customId.startsWith(BUTTON_PREFIX)) return;
        try {
            const [action, id, index] = interaction.customId.slice(BUTTON_PREFIX.length).split(':');
            if (action === 'pick' || action === 'resuggest') {
                if (!allowedUserIds.includes(interaction.user.id)) {
                    await interaction.reply({ content: '허용된 사용자만 누를 수 있어요.', flags: MessageFlags.Ephemeral });
                    return;
                }
                const suggestion = loadStore(SUGGEST_FILE)[id];
                if (!suggestion || suggestion.used) {
                    await interaction.reply({ content: '이미 고른 후보이거나 오래된 후보예요.', flags: MessageFlags.Ephemeral });
                    return;
                }
                saveStore(SUGGEST_FILE, id, { ...suggestion, used: true }); // 같은 후보를 또 내지 않게 남겨 둔다
                if (action === 'resuggest') {
                    await interaction.update({ content: '🔁 새 후보를 고르는 중이에요.', components: suggestionRows(id, suggestion.topics.length, true) });
                    if (await dropMeetingDraft(interaction.channel, id)) await interaction.channel.send('🛑 회의에서 고른 글은 그만 쓸게요.');
                    await sendSuggestions(interaction.channel, { requester: interaction.user.id, focus: suggestion.focus, live: suggestion.live });
                    return;
                }
                const chosen = suggestion.topics[Number(index)];
                await interaction.update({ content: `👉 ${Number(index) + 1}번 "${chosen.topic}"을(를) 골랐어요.`, components: suggestionRows(id, suggestion.topics.length, true) });
                await createDraft(interaction.channel, {
                    topic: chosen.topic, category: chosen.category, related: chosen.related,
                    reason: `${chosen.category} · ${chosen.reason}`, angle: chosen.angle, requester: interaction.user.id,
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
            if (action === 'mine') {
                const input = new TextInputBuilder().setCustomId('story').setLabel('겪은 일이나 생각 (편하게 적어 주세요)').setStyle(TextInputStyle.Paragraph)
                    .setMinLength(10).setMaxLength(1000).setPlaceholder((draft.post.ask || '예: 지난주에 직접 가 봤는데 줄이 정말 길었어요').slice(0, 100));
                if (draft.story) input.setValue(draft.story);
                await interaction.showModal(new ModalBuilder().setCustomId(`${BUTTON_PREFIX}mine:${id}`).setTitle('내 경험 넣기').addComponents(new ActionRowBuilder().addComponents(input)));
            } else if (action === 'cancel') {
                saveDraft(id, null);
                await interaction.update({ content: '❎ 취소한 초안이에요.', components: [buttons(id, true)] });
            } else if (action === 'redo') {
                saveDraft(id, null);
                await interaction.update({ content: '🔁 다시 쓰는 중이에요 (이 초안은 버렸어요).', components: [buttons(id, true)] });
                await createDraft(interaction.channel, { topic: draft.post.topic, category: draft.post.category, reason: draft.reason, angle: draft.angle, requester: interaction.user.id });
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

    // 네이버 블로그(NAVER_BLOG_ID) RSS를 회의 직전과 매일 BLOG_CRON에 보고, 새로 올라온 글을 기록한다 ([올렸어요]를 안 눌러도 된다).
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
                office.note('edith', `네이버에 올라온 글을 확인했어요: ${p.title}`);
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

    // 회의 전에 새로 올라온 글부터 확인한다. 블로그 주소(NAVER_BLOG_ID)를 모르면 볼 숫자가 없어 회의를 열지 않는다.
    const meet = async (channel, requester, { scheduled = false } = {}) => {
        if (!process.env.NAVER_BLOG_ID) {
            await channel.send('NAVER_BLOG_ID가 없어 회의를 열 수 없어요.');
            return;
        }
        await checkBlog();
        const waiting = scheduled && waitingDraft();
        if (waiting) {
            await (await threadFor(channel)).send(`☕ 오늘 쓴 초안 "${waiting.post.title}"이(가) 아직 안 올라가서 이번 회의는 쉴게요. 그래도 하려면 "@이디스 회의하자"라고 불러 주세요.`);
            return;
        }
        const result = await holdMeeting(channel, { requester, clients: { jarvis: jarvisClient, friday: helperClient || client, edith: client } });
        if (!result) return;
        const { topic, category, related, reason, angle } = result.topic;
        await createDraft(result.channel, { topic, category, related, reason: `${category} · ${reason}`, angle, requester, sid: result.sid, run: result.run });
    };

    // 뉴스를 1시간마다 모아 7일치를 쌓는다 (켜질 때도 한 번).
    const collect = () => collectNews()
        .then((n) => {
            if (!n) return;
            console.log(`[${NAME}] 뉴스 ${n}건 보관`);
            office.note('edith', `새 뉴스 ${n}건을 모아 뒀어요`);
        })
        .catch((err) => console.error(`[${NAME}] 뉴스 수집 실패:`, err.message));
    cron.schedule('5 * * * *', collect, { timezone: 'Asia/Seoul' });
    collect();

    // 블로그 누적 방문자 수도 1시간마다 기록한다. 하루의 끝(23:59)에도 남겨야 날짜별 방문자가 정확하다.
    if (process.env.NAVER_BLOG_ID) {
        const sample = () => growth.sampleVisitors(process.env.NAVER_BLOG_ID)
            .catch((err) => console.error(`[${NAME}] 방문자 수 기록 실패:`, err.message));
        cron.schedule('5 * * * *', sample, { timezone: 'Asia/Seoul' });
        cron.schedule('59 23 * * *', sample, { timezone: 'Asia/Seoul' });
        sample();
    }

    // 평일 글 성적표와 운영 회의 (BLOG_CHANNEL_ID가 있을 때만)
    if (process.env.BLOG_CHANNEL_ID) {
        if (process.env.NAVER_BLOG_ID) {
            cron.schedule(SCORE_CRON, async () => {
                try {
                    await checkBlog();
                    await postScores(await client.channels.fetch(process.env.BLOG_CHANNEL_ID), helperClient || client);
                } catch (err) {
                    console.error(`[${NAME}] 글 성적표 실패:`, err.message);
                }
            }, { timezone: 'Asia/Seoul' });
        }
        meetingTask = cron.schedule(MEETING_CRON, async () => {
            const channel = await client.channels.fetch(process.env.BLOG_CHANNEL_ID).catch(() => null);
            if (!channel) {
                console.error(`[${NAME}] BLOG_CHANNEL_ID 채널을 찾지 못해 오늘 회의를 건너뜁니다.`);
                return;
            }
            await meet(channel, allowedUserIds[0], { scheduled: true });
        }, { timezone: 'Asia/Seoul' });
    }

    // 회의가 없는 주말에도 올린 글을 놓치지 않게 매일 한 번 확인한다.
    cron.schedule(DAILY_CRON, checkBlog, { timezone: 'Asia/Seoul' });

    client.login(token).catch((err) => {
        console.error(`❌ ${NAME} 로그인 실패, 프로세스를 끝내고 다시 시작합니다:`, err.message);
        process.exit(1);
    });
    return client;
}

module.exports = { MEETING_CRON, postScores, isScoreRequest, startBlogBot, holdMeeting, isMeetingRequest, parseTopic, parseFocus, wantsLive };
