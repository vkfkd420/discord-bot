// 연결한 프로젝트를 봇이 알아서 파악하고 보고한다.
// 흐름: 클로드코드에서 npm run project -- add <폴더> → projects.json에 'new'로 적힘 → 여기서 30초마다 보고 하나씩 진단 → 디스코드 카드 + 보고서 페이지
const fs = require('fs');
const http = require('http');
const os = require('os');
const path = require('path');
const cron = require('node-cron');
const { ActionRowBuilder, ButtonBuilder, ButtonStyle, EmbedBuilder } = require('discord.js');
const { createTodo, fetchProjects } = require('../../stock-bot/src/assistant/devlogApi');
const office = require('../office/status');
const { diagnose } = require('./diagnose');
const { checkFixed } = require('./fixed');
const notion = require('./notion');
const { page, esc } = require('./report');
const store = require('./store');
const watch = require('./watch');
const weekly = require('./weekly');

const BUTTON_PREFIX = 'project:';
const PORT = Number(process.env.PROJECT_PORT) || 3940;
const CHECK_MS = 30 * 1000;
const WATCH_MS = 5 * 60 * 1000;
const WEEKLY_MS = 10 * 60 * 1000;
const LIBRARY_CRON = '20 10 * * *';
const COLORS = { 높음: 0xe5484d, 보통: 0xf5b301, 낮음: 0x30a46c };
const STATES = { new: '진단을 기다리는 중', running: '진단하는 중', done: '보고서 있음', error: '진단 실패' };

const reportUrl = (id) => `http://127.0.0.1:${PORT}/${id}`;
const short = (s, max) => (s.length > max ? `${s.slice(0, max - 1)}…` : s);

// 보고서 페이지. 로그인이 없으므로 이 PC에서만 열린다.
function startServer() {
    const server = http.createServer((req, res) => {
        const send = (code, html) => {
            res.writeHead(code, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
            res.end(html);
        };
        try {
            const url = req.url.split('?')[0];
            const id = /^\/([a-z0-9]{8})$/.exec(url)?.[1];
            if (id && fs.existsSync(store.reportFile(id, 'html'))) return send(200, fs.readFileSync(store.reportFile(id, 'html')));
            if (url !== '/') return send(404, page('없음', '<p>아직 보고서가 없어요. <a href="/">프로젝트 목록</a></p>'));
            const cards = store.load().map((p) => `<div class="c"><h3>${p.reportAt ? `<a href="/${p.id}">${esc(p.name)}</a>` : esc(p.name)}</h3><p class="s">${esc(p.path)}</p><p>${p.paused ? '🔌 대기 중 · ' : ''}${STATES[p.state] || ''}${p.error ? `: ${esc(p.error)}` : ''}</p><p class="s">${watch.status(p).map(esc).join('<br>')}</p></div>`).join('');
            return send(200, page('연결한 프로젝트', `<h1>연결한 프로젝트</h1>${cards || '<p>아직 연결한 프로젝트가 없어요. 클로드코드에게 "이 프로젝트 연결해줘"라고 말해 주세요.</p>'}`));
        } catch (err) {
            console.error('[프로젝트] 보고서 화면 오류:', err.message);
            return send(500, page('오류', '<p>보고서를 읽지 못했어요.</p>'));
        }
    });
    server.on('error', (err) => console.error(`[프로젝트] 보고서 화면을 열지 못함 (포트 ${PORT}):`, err.message));
    server.listen(PORT, '127.0.0.1');
}

function reportCard(report) {
    const by = (level) => report.items.filter((i) => i.level === level);
    const urgent = by('높음');
    const top = report.items.slice(0, 3);
    const embed = new EmbedBuilder()
        .setColor(COLORS[top[0]?.level] || COLORS.낮음)
        .setTitle(short(`📋 ${report.name} 파악했어요`, 250))
        .setDescription(short(report.overview.what, 700))
        .setFooter({ text: '보고서는 봇이 켜진 PC에서만 열려요 · AI가 쓴 내용이라 고치기 전에 확인하세요' });
    const start = report.overview.startHere.slice(0, 3).map((s) => `\`${s.path}\` ${s.why}`).join('\n');
    if (start) embed.addFields({ name: '📖 여기부터 보세요', value: short(start, 1000) });
    embed.addFields({ name: `🔴 급함 ${urgent.length} · 🟡 이번 주 ${by('보통').length} · ⚪ 천천히 ${by('낮음').length}`, value: short(top.map((i) => `**${i.title}**${i.verdict === '맞음' ? '' : ' (확인 필요)'}\n${i.todo}`).join('\n') || '눈에 띄는 문제를 찾지 못했어요.', 1000) });
    const button = (action, label, style) => new ButtonBuilder().setCustomId(`${BUTTON_PREFIX}${action}:${report.id}`).setLabel(label).setStyle(style);
    const row = new ActionRowBuilder().addComponents(
        new ButtonBuilder().setStyle(ButtonStyle.Link).setLabel('보고서 열기').setURL(reportUrl(report.id)),
        ...(top.length ? [button('todo', urgent.length ? '급한 것 할 일로 등록' : '위 문제 할 일로 등록', ButtonStyle.Primary)] : []),
        button('again', '다시 진단', ButtonStyle.Secondary),
    );
    return { embeds: [embed], components: [row] };
}

// 할 일로 등록할 것: 급한 것이 있으면 급한 것 전부, 없으면 카드에 보이는 것
function todoItems(report) {
    const urgent = report.items.filter((i) => i.level === '높음');
    return urgent.length ? urgent : report.items.slice(0, 3);
}

// DevLog에 같은 폴더로 등록된 프로젝트가 있으면 거기에, 없으면 이름을 붙여 일반 할 일로 넣는다.
async function addTodos({ name, path }, todos) {
    const same = (a, b) => String(a).replace(/\\/g, '/').toLowerCase() === String(b).replace(/\\/g, '/').toLowerCase();
    const project = (await fetchProjects()).find((p) => same(p.rootPath, path));
    for (const t of todos) await createTodo({ ...t, title: `${project ? '' : `[${name}] `}${t.title}`, ...(project && { projectId: project.id }) });
}

async function handleButton(interaction, allowedUserIds) {
    if (!allowedUserIds.includes(interaction.user.id)) {
        await interaction.reply({ content: '허용된 사용자만 누를 수 있어요.', ephemeral: true });
        return;
    }
    const [action, id] = interaction.customId.slice(BUTTON_PREFIX.length).split(':');
    await interaction.deferReply();
    if (action === 'again') {
        const project = store.load().find((p) => p.id === id);
        if (!project) await interaction.editReply('연결이 끊긴 프로젝트예요.');
        else if (project.paused) await interaction.editReply('대기 중인 프로젝트예요. 사무실 화면에서 플러그를 꽂으면 다시 볼게요.');
        else if (['new', 'running'].includes(project.state)) await interaction.editReply('이미 진단하고 있어요.');
        else {
            store.update(id, { state: 'new' });
            await interaction.editReply(`**${project.name}** 다시 진단할게요. 몇 분 걸려요.`);
        }
        return;
    }
    if (action === 'mute') {
        watch.mute(id, interaction.customId.split(':').slice(3));
        await interaction.message.edit({ components: [] }).catch(() => {});
        await interaction.editReply('이 실패는 이제 알리지 않을게요.');
        return;
    }
    if (action === 'fix') {
        const alert = store.load().find((p) => p.id === id) && alerts.get(interaction.message.id);
        if (!alert) {
            await interaction.editReply('봇이 다시 켜져서 이 버튼은 만료됐어요. 할 일은 말로 등록해 주세요.');
            return;
        }
        alerts.delete(interaction.message.id);
        await addTodos(store.load().find((p) => p.id === id), alert.todos.map((title) => ({ title, priority: alert.urgent ? 'high' : 'normal' })));
        await interaction.message.edit({ components: [] }).catch(() => {});
        await interaction.editReply(`✅ 할 일 ${alert.todos.length}개를 등록했어요.`);
        return;
    }
    const report = store.loadReport(id);
    if (!report) {
        await interaction.editReply('보고서가 없어졌어요. 다시 진단해 주세요.');
        return;
    }
    if (report.todoAt) {
        await interaction.editReply('이미 할 일로 등록했어요.');
        return;
    }
    const items = todoItems(report);
    await addTodos(report, items.map((i) => ({ title: `${i.title}${i.file ? ` (${i.file}:${i.line})` : ''}`, priority: i.level === '높음' ? 'high' : 'normal' })));
    store.write(store.reportFile(id, 'json'), JSON.stringify({ ...report, todoAt: new Date().toISOString() }, null, 2));
    await interaction.editReply(`✅ 할 일 ${items.length}개를 등록했어요.`);
}

const alerts = new Map(); // 알림 메시지 id → 할 일로 등록할 내용 (봇을 다시 켜면 비워진다)

function alertCard(project, alert) {
    const embed = new EmbedBuilder()
        .setColor(alert.good ? COLORS.낮음 : alert.urgent ? COLORS.높음 : COLORS.보통)
        .setTitle(short(alert.title, 250))
        .setDescription(short(alert.text, 1500));
    for (const i of (alert.items || []).slice(0, 5)) embed.addFields({ name: short(i.title, 250), value: short(`\`${i.where}\`\n${i.why}\n**할 일** ${i.todo}`, 1000) });
    const buttons = [];
    if (alert.todos) buttons.push(new ButtonBuilder().setCustomId(`${BUTTON_PREFIX}fix:${project.id}`).setLabel('할 일로 등록').setStyle(ButtonStyle.Primary));
    if (alert.mute) buttons.push(new ButtonBuilder().setCustomId(`${BUTTON_PREFIX}mute:${project.id}:${alert.mute.join(':')}`).setLabel('이 실패는 그만 알리기').setStyle(ButtonStyle.Secondary));
    return { embeds: [embed], components: buttons.length ? [new ActionRowBuilder().addComponents(...buttons)] : [] };
}

let unsent = []; // 디스코드에 못 올린 알림. 다음 차례에 다시 보낸다.

async function sendAlert(client, channelId, userId, project, alert) {
    try {
        const channel = await client.channels.fetch(channelId);
        const message = await channel.send({ ...(alert.urgent && userId && { content: `<@${userId}>` }), ...alertCard(project, alert) });
        if (alert.todos) alerts.set(message.id, alert);
    } catch (err) {
        console.error('[감시] 알림을 올리지 못함:', err.message);
        unsent = [...unsent, { project, alert }].slice(-20);
    }
}

// 프로젝트마다 확인하고 문제가 있으면 올린다. 하나가 실패해도 나머지는 계속 본다.
async function patrol(client, channelId, userId, checks) {
    if (!client.isReady()) return;
    const waiting = unsent;
    unsent = [];
    for (const w of waiting) await sendAlert(client, channelId, userId, w.project, w.alert);
    for (const project of store.load()) {
        if (project.paused || !fs.existsSync(project.path)) continue;
        for (const check of checks(project)) {
            try {
                const alert = await check();
                if (!alert) continue;
                console.log(`[감시] ${alert.title}`);
                await sendAlert(client, channelId, userId, project, alert);
            } catch (err) {
                console.error(`[감시] ${project.name} 확인하지 못함:`, err.message);
            }
        }
    }
}

// 앞선 확인이 아직 안 끝났으면 이번 차례는 건너뛴다.
function once(run) {
    let running = false;
    return async () => {
        if (running) return;
        running = true;
        try { await run(); } catch (err) { console.error('[감시] 실패:', err.message); } finally { running = false; }
    };
}

const MAX_WORKERS = 2; // 동시에 파악하는 미니로봇 수 (하나가 AI를 네 개씩 부른다)
let working = 0;
async function tick(client, channelId) {
    if (working >= MAX_WORKERS || !client.isReady()) return;
    const project = store.load().find((p) => p.state === 'new' && !p.paused);
    if (!project) return;
    working += 1;
    const job = office.startJob('mini', 'files', `${office.short(project.name, 25)} 자료 꺼내는 중`, project.id);
    try {
        store.update(project.id, { state: 'running', error: undefined });
        const channel = await client.channels.fetch(channelId).catch(() => null);
        const post = (payload) => channel?.send(payload).catch((err) => console.error('[프로젝트] 디스코드에 올리지 못함:', err.message));
        await post(`🔎 **${project.name}** 미니로봇이 코드를 읽고 있어요. 정리가 끝나면 보고서를 올릴게요. 몇 분 걸려요.`);
        try {
            const report = await diagnose(project, (stage, text) => job.set(stage, text));
            store.update(project.id, { state: 'done', reportAt: report.at });
            job.end(`${project.name} 보고서를 다 썼어요`);
            console.log(`[프로젝트] ${project.name} 보고서 완성: ${reportUrl(project.id)}`);
            await post(reportCard(report));
        } catch (err) {
            store.update(project.id, { state: 'error', error: err.message });
            job.end(`${project.name}을(를) 파악하지 못했어요`);
            console.error(`[프로젝트] ${project.name} 진단 실패:`, err.message);
            await post(`⚠️ **${project.name}** 파악에 실패했어요: ${short(err.message, 300)}`);
        }
    } finally {
        job.end();
        working -= 1;
    }
}

// 진단하다가 봇이 꺼지면 임시 폴더에 코드 복사본이 남는다. 켜질 때 치운다.
function clearCopies() {
    const tmp = os.tmpdir();
    for (const name of fs.readdirSync(tmp).filter((n) => /^project-check-\w{6}$/.test(n))) {
        try {
            fs.rmSync(path.join(tmp, name), { recursive: true, force: true });
            console.log(`[프로젝트] 남아 있던 코드 복사본을 치움: ${name}`);
        } catch (err) {
            console.error(`[프로젝트] 코드 복사본을 치우지 못함 (${name}):`, err.message);
        }
    }
}

function startProjects({ client, allowedUserIds }) {
    const channelId = process.env.PROJECT_CHANNEL_ID || process.env.BRIEF_CHANNEL_ID || process.env.CHANNEL_ID;
    // 진단하다가 봇이 꺼졌으면 처음부터 다시 한다.
    for (const p of store.load()) if (p.state === 'running') store.update(p.id, { state: 'new' });
    clearCopies();
    startServer();
    client.on('interactionCreate', async (interaction) => {
        if (!interaction.isButton() || !interaction.customId.startsWith(BUTTON_PREFIX)) return;
        try {
            await handleButton(interaction, allowedUserIds);
        } catch (err) {
            console.error('[프로젝트] 버튼 처리 실패:', err.message);
            await interaction.editReply(`처리하지 못했어요: ${short(err.message, 200)}`).catch(() => {});
        }
    });
    setInterval(() => tick(client, channelId).catch((err) => console.error('[프로젝트] 확인 실패:', err.message)), CHECK_MS);
    const look = (checks) => once(() => patrol(client, channelId, allowedUserIds[0], checks));
    const targets = (p, url) => (p.watch || []).filter((t) => watch.isUrl(t) === url);
    setInterval(once(async () => {
        await patrol(client, channelId, allowedUserIds[0], (p) => [...targets(p, true).map((t) => () => watch.checkServer(p, t)), ...targets(p, false).map((t) => () => watch.checkLog(p, t))]);
        const seen = store.load().filter((p) => p.watch?.length && !p.paused).map((p) => p.id);
        if (client.isReady() && seen.length) office.visit(seen);
    }), WATCH_MS);
    setInterval(look((p) => (p.state === 'done' ? [() => watch.checkCommits(p), () => checkFixed(p)] : [])), 2 * WATCH_MS);
    cron.schedule(LIBRARY_CRON, look((p) => [() => watch.checkLibraries(p)]), { timezone: 'Asia/Seoul' });
    // 금요일 17:00에 만든다. 그때 꺼져 있었으면 켜지고 10분 안에 빠진 주를 채운다. 실패하면 한 시간마다 다시 하고, 알림은 처음 한 번만 올린다.
    let making = false;
    let failedAt = 0;
    const fillWeeks = async () => {
        if (!notion.enabled() || making || Date.now() - failedAt < 3600 * 1000) return;
        making = true;
        const send = (text) => client.channels.fetch(channelId).then((c) => c.send(text)).catch((err) => console.error('[주간 정리] 디스코드에 올리지 못함:', err.message));
        try {
            let due;
            while (([due] = weekly.missedWeeks()) && due) await send(await weekly.run(due));
            failedAt = 0;
        } catch (err) {
            console.error('[주간 정리] 실패:', err.message);
            if (!failedAt) await send(`⚠️ 주간 업무 정리에 실패했어요. 한 시간마다 다시 해 볼게요: ${short(err.message, 300)}`);
            failedAt = Date.now();
        } finally {
            making = false;
        }
    };
    cron.schedule(weekly.WEEKLY_CRON, fillWeeks, { timezone: 'Asia/Seoul' });
    setInterval(fillWeeks, WEEKLY_MS);
    console.log(`📋 프로젝트 파악·감시 켜짐 (http://127.0.0.1:${PORT})`);
}

module.exports = { startProjects, reportCard, todoItems };
