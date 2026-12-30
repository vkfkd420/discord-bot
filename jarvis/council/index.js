// 경영 회의: 매주 월요일 20:00에 클로드·GPT·제미나이가 블로그를 키울 일을 하나 정해 올리고, 사용자가 버튼으로 결정한다.
// 봇이 스스로 코드를 고치지는 않는다. [하자]를 누르면 할 일에 넣고, 만드는 것은 클로드코드에서 한다.
const { ActionRowBuilder, ButtonBuilder, ButtonStyle, EmbedBuilder, ModalBuilder, TextInputBuilder, TextInputStyle } = require('discord.js');
const { createTodo } = require('../../stock-bot/src/assistant/devlogApi');
const office = require('../office/status');
const meeting = require('./meeting');
const VOICES = require('./voices');

const BUTTON_PREFIX = 'council:';
const STAY_MS = 20 * 1000; // 끝난 뒤 사무실 화면에 결론을 보여 주는 시간
const CHECK_MS = 5 * 60 * 1000;
const DAY = 864e5;
const KST = 9 * 3600 * 1000;
const RESULT = { go: '✅ 하기로 했어요', later: '🕒 나중에 하기로 했어요', no: '👎 안 하기로 했어요' };
const label = (v) => `${VOICES[v].icon} ${VOICES[v].name}`;
const cut = (s, max) => (s.length > max ? `${s.slice(0, max - 1)}…` : s);

const isCouncilRequest = (text) => /^(주간\s*)?(경영|에이전시|에이젼시)\s*회의\s*(좀\s*)?(하자|해|해\s*줘|열어\s*줘|시작|시작해|시작해\s*줘|시작하자)?[.!?~]*$/.test(String(text || '').trim());

// 가장 최근에 지난 월요일 20:00 (한국 시각)
function lastDue(now) {
    const local = now + KST;
    const midnight = local - (local % DAY);
    const monday = midnight - ((new Date(midnight).getUTCDay() + 6) % 7) * DAY + 20 * 3600 * 1000;
    return (monday <= local ? monday : monday - 7 * DAY) - KST;
}

// 정기 회의를 열 때인지. 월요일 밤에 꺼져 있었으면 다음에 켜졌을 때 연다. 다른 일을 하는 중이거나 블로그 회의 시간 앞뒤면 미룬다.
function isDue(now = Date.now(), busy = office.snapshot().jobs.length > 0) {
    const { triedAt } = meeting.load();
    if (!triedAt) { // 처음 켰을 때는 다음 월요일부터
        meeting.update((d) => { d.triedAt = new Date(now).toISOString(); });
        return false;
    }
    const hour = new Date(now + KST).getUTCHours();
    return !busy && Date.parse(triedAt) < lastDue(now) && hour >= 8 && ![9, 13].includes(hour);
}

function card(m) {
    const embed = new EmbedBuilder()
        .setColor(0x5b8def)
        .setTitle(cut(`💼 이번 주 안건: ${m.title}`, 250))
        .addFields(
            { name: '무엇을', value: cut(m.what, 1000) },
            { name: '왜', value: cut(m.why, 1000) },
            { name: '일의 크기', value: m.size, inline: true },
            { name: '잘됐는지 확인', value: cut(m.check || '-', 1000), inline: true },
        );
    if (m.state && m.state !== 'waiting') return { embeds: [embed.setFooter({ text: cut(`${RESULT[m.state]}${m.reason ? ` · ${m.reason}` : ''}`, 2000) })], components: [] };
    const button = (action, text, style) => new ButtonBuilder().setCustomId(`${BUTTON_PREFIX}${action}:${m.id}`).setLabel(text).setStyle(style);
    return { embeds: [embed], components: [new ActionRowBuilder().addComponents(button('go', '하자', ButtonStyle.Success), button('later', '나중에', ButtonStyle.Secondary), button('no', '별로', ButtonStyle.Secondary))] };
}

let holding = false;

async function run(channel) {
    if (office.snapshot().jobs.some((j) => j.stage === 'meet') && !holding) {
        await channel.send('지금 다른 회의를 하는 중이에요. 끝나고 다시 불러 주세요.');
        return;
    }
    if (holding) {
        await channel.send('지금 경영 회의를 하는 중이에요. 끝나면 결과를 올릴게요.');
        return;
    }
    holding = true;
    const job = office.startJob('jarvis', 'meet', '경영 회의를 시작할게요');
    const seats = Object.fromEntries(Object.keys(VOICES).map((v) => [v, office.startJob(v, 'meet', '자료 읽는 중…')])); // 사무실 화면의 손님 자리
    const quiet = { allowedMentions: { parse: [] } };
    try {
        const first = await channel.send('💼 **이번 주 경영 회의를 시작할게요.** 클로드·GPT·제미나이가 블로그를 키울 일을 하나 정해요. (5분 안팎)');
        const room = !channel.isThread?.() && first.startThread ? await first.startThread({ name: `💼 경영 회의 ${new Date().toLocaleDateString('ko-KR', { timeZone: 'Asia/Seoul', month: 'numeric', day: 'numeric' })}` }).catch(() => channel) : channel;
        const onStep = async (step, data) => {
            if (step === 'brief') {
                job.set('meet', '');
                if (data.length) await room.send({ ...quiet, content: cut(`**📋 지난번에 하기로 한 것**\n${data.map((t) => `- ${t}`).join('\n')}`, 1900) });
            } else if (step === 'ideas') {
                job.set('meet', '이름을 가리고 서로 따져 볼까요?');
                for (const [v, ideas] of data) await room.send({ ...quiet, content: cut(`**${label(v)}의 아이디어**\n${ideas.map((i) => `**${i.title}** (일의 크기: ${i.size})\n${i.what}\n-# 근거: ${i.why}`).join('\n\n')}`, 1900) });
            } else if (step === 'reviews') {
                job.set('meet', '음, 하나로 정해 볼게요…');
                const lines = data.map((i) => `**${i.score.toFixed(1)}점 · ${i.title}** (${VOICES[i.by].name})\n${i.weak.map((r) => `> ${label(r.v)}: ${r.weak}`).join('\n')}`);
                const parts = [''];
                for (const line of ['**⚖️ 이름을 가리고 서로 따져 봤어요** (자기 것에 준 점수는 뺐어요)', ...lines]) {
                    if (parts.at(-1).length + line.length > 1800) parts.push('');
                    parts[parts.length - 1] += `${line}\n`;
                }
                for (const content of parts) await room.send({ ...quiet, content: cut(content, 1900) });
            }
        };
        // 한 명씩 답할 때마다 말풍선을 바꾼다. 서로 따지는 동안에는 낸 아이디어가 계속 보인다.
        const onVoice = (v, answer) => {
            if (!answer) seats[v].end();
            else if (answer.ideas) seats[v].set('meet', `이건 어때요? ${answer.ideas.map((i) => office.short(i.title, 24)).join(' / ')}`);
            else if (answer.worst) seats[v].set('meet', `"${office.short(answer.worst.title, 20)}"은(는) 별로예요. ${office.short(answer.worst.weak, 45)}`);
        };
        const m = await meeting.hold({ blogId: process.env.NAVER_BLOG_ID, onStep, onVoice });
        for (const seat of Object.values(seats)) seat.set('meet', '');
        job.set('meet', `이번 주는 "${office.short(m.title, 30)}"로 해요!`);
        const gone = [...m.absent].map(([v, why]) => `${VOICES[v].name}(${cut(why, 80)})`).join(', ');
        await room.send({ ...quiet, content: cut(`**🤵 자비스의 결론**\n${m.say}${gone ? `\n-# 끝까지 함께하지 못한 AI: ${gone}` : ''}`, 1900) });
        await channel.send({ ...quiet, ...card(m) });
        setTimeout(() => {
            job.end(`경영 회의에서 "${office.short(m.title, 30)}"을(를) 안건으로 정했어요`);
            for (const seat of Object.values(seats)) seat.end();
        }, STAY_MS);
    } catch (err) {
        console.error('[경영 회의] 실패:', err.message);
        job.end('경영 회의를 마치지 못했어요');
        for (const seat of Object.values(seats)) seat.end();
        await channel.send({ ...quiet, content: `⚠️ 경영 회의를 마치지 못했어요: ${cut(err.message, 300)}\n"@자비스 경영 회의"로 다시 열 수 있어요.` }).catch(() => {});
    } finally {
        holding = false;
    }
}

async function handle(interaction, allowedUserIds) {
    if (!allowedUserIds.includes(interaction.user.id)) return interaction.reply({ content: '허용된 사용자만 누를 수 있어요.', ephemeral: true });
    const [, action, id] = interaction.customId.split(':');
    const found = meeting.load().meetings.find((m) => m.id === id);
    if (!found) return interaction.reply({ content: '이 안건의 기록을 찾지 못했어요.', ephemeral: true });
    if (found.state !== 'waiting') return interaction.reply({ content: `이미 정한 안건이에요: ${RESULT[found.state]}`, ephemeral: true });
    if (action === 'no' && interaction.isButton()) { // 이유를 묻는 창. 비워도 된다
        const input = new TextInputBuilder().setCustomId('reason').setLabel('왜 별로인가요? (다음 회의에서 세 AI가 참고해요)').setStyle(TextInputStyle.Paragraph).setMaxLength(300).setRequired(false);
        return interaction.showModal(new ModalBuilder().setCustomId(interaction.customId).setTitle('안 하기').addComponents(new ActionRowBuilder().addComponents(input)));
    }
    await interaction.deferUpdate();
    const change = { state: action };
    if (action === 'no') change.reason = interaction.fields.getTextInputValue('reason').replace(/\s+/g, ' ').trim();
    if (action === 'go') change.todoId = (await createTodo({ title: `[에이전시] ${found.title}`, priority: 'normal' }))?.id;
    const { meetings } = meeting.update((d) => { Object.assign(d.meetings.find((m) => m.id === id), change); });
    await interaction.editReply(card(meetings.find((m) => m.id === id)));
    if (action === 'go') await interaction.followUp({ content: '할 일에 넣었어요. 클로드코드에서 "경영 회의에서 정한 거 만들어줘"라고 하면 만들 수 있어요. 다 되면 할 일을 완료로 바꿔 주세요. 그날부터 효과를 확인해요.' });
    return null;
}

function startCouncil({ client, allowedUserIds }) {
    client.on('interactionCreate', async (interaction) => {
        if (!(interaction.isButton() || interaction.isModalSubmit()) || !interaction.customId.startsWith(BUTTON_PREFIX)) return;
        try {
            await handle(interaction, allowedUserIds);
        } catch (err) {
            console.error('[경영 회의] 버튼 처리 실패:', err.message);
            await interaction.followUp({ content: `처리하지 못했어요: ${cut(err.message, 200)}`, ephemeral: true }).catch(() => {});
        }
    });
    if (!process.env.BLOG_CHANNEL_ID || !process.env.NAVER_BLOG_ID) return;
    setInterval(async () => {
        try {
            if (!client.isReady() || holding || !isDue()) return;
            const channel = await client.channels.fetch(process.env.BLOG_CHANNEL_ID);
            meeting.update((d) => { d.triedAt = new Date().toISOString(); }); // 실패해도 되풀이하지 않는다
            await run(channel);
        } catch (err) {
            console.error('[경영 회의] 시작 실패:', err.message);
        }
    }, CHECK_MS);
}

module.exports = { startCouncil, run, isCouncilRequest, isDue, card, handle };
