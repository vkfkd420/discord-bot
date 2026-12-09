// 데이터를 지우거나 되돌리기 어렵게 바꾸는 도구는 바로 실행하지 않고, 디스코드에 [실행] [취소] 버튼을 띄워 승인받은 뒤 실행한다.
// 흐름: 도구 서버(mcpServer.js)가 실행 대신 'confirm' 카드 데이터를 남김 → 자비스가 답변 아래에 버튼 카드를 띄움(views.js)
//       → 요청한 사람이 [실행]을 누르면 자비스 본 프로세스가 그 도구를 직접 실행(handleConfirm, main.js).
const { ActionRowBuilder, ButtonBuilder, ButtonStyle } = require('discord.js');
const { loadSchedules } = require('./scheduleStore');

const BUTTON_PREFIX = 'jarvis_confirm:';
const EXPIRE_MS = 10 * 60 * 1000;

// 승인이 필요한 도구와 버튼 카드에 보일 설명. 추가·조회처럼 쉽게 되돌릴 수 있는 도구는 넣지 않는다.
const CONFIRM_TOOLS = {
    remove_watchlist: (i) => `관심종목에서 **${i.query}** 삭제`,
    complete_todo: (i) => `할 일 완료 처리: **${i.titleContains}**${i.project ? ` (${i.project})` : ''}`,
    archive_project: (i) => `프로젝트 **${i.project}** 비활성화/활성화 전환`,
    add_project: (i) => `프로젝트 등록: **${i.name}** (${i.path}) — 커넥터 등록과 동기화까지 실행`,
    finalize_worklog: (i) => `업무일지 확정: **${i.date}**${i.project ? ` (${i.project})` : ''} — 확정하면 편집·재생성이 막혀요 (확정 취소로 되돌릴 수 있음)`,
    delete_worklog_draft: (i) => `업무일지 초안 삭제: **${i.date}**${i.project ? ` (${i.project})` : ''} — 버전 기록까지 지워지고 되돌릴 수 없어요`,
    update_autodraft_settings: (i) => `자동 업무일지 설정 변경: ${JSON.stringify(i)}`,
    remove_schedule: (i) => {
        let s = null;
        try { s = loadSchedules().find((x) => x.id === i.id); } catch { /* 파일을 못 읽으면 id만 보여 준다 */ }
        return s ? `예약 작업 삭제: **${s.title}** (cron \`${s.cron}\`)` : `예약 작업 **${i.id}** 삭제`;
    },
};

function needsConfirm(toolName, context) {
    return Boolean(CONFIRM_TOOLS[toolName]) && !context.confirmed;
}

function describe(toolName, input) {
    try {
        return CONFIRM_TOOLS[toolName](input || {});
    } catch {
        return `${toolName} ${JSON.stringify(input)}`;
    }
}

// 본 프로세스에만 있는 승인 대기 목록 (자비스를 재시작하면 사라져서 버튼은 만료 처리된다).
const pending = new Map();

function buildButtons(id, disabled = false) {
    return new ActionRowBuilder().addComponents(
        new ButtonBuilder().setCustomId(`${BUTTON_PREFIX}ok:${id}`).setLabel('실행').setStyle(ButtonStyle.Danger).setDisabled(disabled),
        new ButtonBuilder().setCustomId(`${BUTTON_PREFIX}no:${id}`).setLabel('취소').setStyle(ButtonStyle.Secondary).setDisabled(disabled),
    );
}

// views.js가 부른다. message: 요청 메시지(또는 예약 실행 때 만든 대용 객체)
async function sendConfirm(message, { tool, input, summary }) {
    const id = Math.random().toString(36).slice(2, 10);
    pending.set(id, {
        tool,
        input,
        userId: message.author.id,
        channelId: message.channel?.id || '',
        expiresAt: Date.now() + EXPIRE_MS,
    });
    setTimeout(() => pending.delete(id), EXPIRE_MS).unref?.();
    await message.reply({
        content: `🔐 **실행 전 확인이 필요해요**\n${summary}\n-# 10분 안에 눌러 주세요.`,
        components: [buildButtons(id)],
    });
}

// main.js의 interactionCreate에서 부른다. modules: 켜진 자비스 모듈 (도구 실행용)
async function handleConfirm(interaction, modules) {
    const [, action, id] = interaction.customId.slice(BUTTON_PREFIX.length).match(/^(ok|no):(.+)$/) || [];
    const item = pending.get(id);

    if (!item || item.expiresAt < Date.now()) {
        pending.delete(id);
        await interaction.update({ content: `${interaction.message.content}\n⌛ 만료된 요청이에요. 다시 말해 주세요.`, components: [buildButtons(id, true)] });
        return;
    }
    if (interaction.user.id !== item.userId) {
        await interaction.reply({ content: '요청한 사람만 누를 수 있어요.', ephemeral: true });
        return;
    }
    pending.delete(id);

    if (action === 'no') {
        await interaction.update({ content: `${interaction.message.content}\n❎ 취소했어요.`, components: [buildButtons(id, true)] });
        return;
    }

    // 실행이 길어질 수 있어 먼저 버튼을 잠근다.
    await interaction.update({ content: `${interaction.message.content}\n⏳ 실행 중…`, components: [buildButtons(id, true)] });
    const base = interaction.message.content;
    let result;
    try {
        const mod = modules.find((m) => m.toolNames.has(item.tool));
        if (!mod) throw new Error(`도구를 찾지 못했어요: ${item.tool}`);
        result = String(await mod.executeTool(item.tool, item.input, {
            userId: item.userId,
            channelId: item.channelId,
            confirmed: true,
        }));
        result = `✅ ${result}`;
    } catch (err) {
        result = `⚠️ 실행 실패: ${err.message}`;
    }
    await interaction.message.edit({ content: `${base}\n${result}`.slice(0, 1900), components: [buildButtons(id, true)] });
}

module.exports = { BUTTON_PREFIX, needsConfirm, describe, sendConfirm, handleConfirm };
