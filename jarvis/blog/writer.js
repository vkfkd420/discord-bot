// 블로그 글쓰기: 최근 7일 주식·경제 뉴스에서 가장 핫한 주제를 고르고(또는 사용자가 준 주제로), 네이버 블로그 글을 쓴다.
// Claude 구독(claude -p, 도구 없음)을 쓴다.
const fs = require('fs');
const path = require('path');
const { runClaudeText } = require('../claudeCli');
const { posterText, overviewText } = require('./images');
const { recentNews, searchNews } = require('./newsArchive');

const HISTORY_FILE = path.join(__dirname, '..', 'data', 'blog-posts.json');
const MAX_TOPIC_NEWS = 500; // 주제 고를 때 넘기는 기사 제목 수 (최신순)
const MAX_RELATED = 15; // 글쓸 때 근거로 넘기는 기사 수
const TIMEOUT_MS = 5 * 60 * 1000;
const DISCLAIMER = '※ 이 글은 공개된 뉴스를 바탕으로 정리한 것으로, 투자 권유가 아니며 투자 판단의 책임은 본인에게 있습니다.';

function extractJson(text) {
    const match = String(text).match(/\{[\s\S]*\}/);
    if (!match) return null;
    try {
        return JSON.parse(match[0]);
    } catch {
        return null;
    }
}

// 최근에 쓴 주제 (같은 주제를 연달아 쓰지 않게)
function loadHistory() {
    try {
        const list = JSON.parse(fs.readFileSync(HISTORY_FILE, 'utf8'));
        return Array.isArray(list) ? list : [];
    } catch {
        return [];
    }
}

function recordPost(entry) {
    const list = [...loadHistory(), { at: new Date().toISOString(), ...entry }].slice(-50);
    fs.mkdirSync(path.dirname(HISTORY_FILE), { recursive: true });
    const tmp = `${HISTORY_FILE}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(list, null, 2));
    fs.renameSync(tmp, HISTORY_FILE);
}

function newsLine(n, i) {
    const day = n.publishedAt.slice(5, 10);
    return `${i + 1}. [${day} ${n.category || '경제'}·${n.region === 'kr' ? '한국' : '미국'}·${n.source}] ${n.title}`;
}

const SUGGEST_DAYS = 3; // 주제 후보는 최근 3일 이슈에서
const SUGGEST_COUNT = 8;
const CATEGORIES = ['경제', '부동산', 'IT·테크', '연예', '스포츠', '사회', '생활·건강'];

// focus(사용자가 말한 분야·키워드)가 있으면 그 안에서만 고른다.
const suggestPrompt = (focus) => `당신은 네이버 블로그 편집자입니다. 최근 뉴스 제목 목록에서 블로그 글로 쓰기 좋은 주제 후보 ${SUGGEST_COUNT}개를 고릅니다.

기준:
- 여러 매체에 걸쳐 반복해서 다뤄진, 지금 사람들이 많이 궁금해할 이슈를 고릅니다 (한 번 나온 단신은 피함).
- 한 편의 글로 정리할 수 있는 크기로 잡습니다 (너무 넓은 "증시 동향"·"연예계 소식"은 피함).
${focus
        ? `- 사용자가 "${focus}" 관련 주제를 원합니다. 모든 후보를 "${focus}"와 직접 관련된 것으로만 고르고, 서로 다른 이야기로 나눕니다. 맞는 것이 적으면 개수를 줄입니다. category는 ${CATEGORIES.join(', ')} 중 가장 가까운 것.`
        : `- 분야가 골고루 섞이게 합니다. 분야는 ${CATEGORIES.join(', ')} 중 하나. 경제·부동산은 2~3개, 나머지 분야에서 1개씩 정도.`}
- 정치 공방·사건사고·특정인 비방처럼 논란이 큰 주제는 피합니다.
- "최근에 쓴 주제"와 겹치지 않게 합니다.
- "이미 보여 준 후보"와 같은 이야기는 표현만 바꿔 다시 내지 말고, 다른 이야기를 고릅니다.
- 인기순(가장 핫한 것부터)으로 정렬합니다.

JSON만 출력합니다: {"topics": [{"topic": "주제 (20자 이내)", "category": "분야", "reason": "왜 지금 핫한지 한 문장 (30자 이내)", "keywords": ["이 주제가 궁금한 사람이 네이버 검색창에 칠 짧은 말 2개 (각 1~3단어)"], "newsIds": [관련 기사 번호들, 최대 ${MAX_RELATED}개]}]}`;

// focus와 관련된 최근 7일 기사: 그 분야 기사 + 제목에 그 말이 든 기사 + 뉴스 검색 결과
async function focusNews(focus) {
    const words = focus.toLowerCase().split(/[\s,·/]+/).filter((w) => w.length >= 2);
    const category = CATEGORIES.find((c) => c.toLowerCase().split('·').some((part) => focus.toLowerCase().includes(part)));
    const kept = recentNews().filter((n) => n.category === category || words.some((w) => n.title.toLowerCase().includes(w)));
    const seen = new Set();
    return [...await searchNews(focus), ...kept]
        .filter((n) => n.title && !seen.has(n.title) && seen.add(n.title))
        .sort((a, b) => b.publishedAt.localeCompare(a.publishedAt));
}

// 최근 이슈에서 주제 후보를 고른다. [{ topic, category, reason, related: [기사] }]
// focus: 사용자가 말한 분야·키워드 (없으면 전 분야), shown: 이미 보여 준 후보 이름들, live: 최근 24시간 기사만
// guide: 운영 회의에서 정한 방향 (growth.js)
async function suggestTopics({ focus = null, shown = [], live = false, guide = '' } = {}) {
    const dayAgo = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
    const news = (focus ? await focusNews(focus) : recentNews(SUGGEST_DAYS))
        .filter((n) => !live || n.publishedAt >= dayAgo)
        .slice(0, MAX_TOPIC_NEWS);
    if (news.length < (focus ? 3 : 10)) throw new Error(`모인 뉴스가 ${news.length}건뿐이라 주제를 고를 수 없어요. 뉴스가 더 쌓인 뒤 다시 시도해 주세요.`);
    const recentTopics = loadHistory().slice(-10).map((p) => p.topic);
    const prompt = [
        `최근에 쓴 주제: ${recentTopics.length ? recentTopics.join(', ') : '(없음)'}`,
        `이미 보여 준 후보: ${shown.length ? shown.join(', ') : '(없음)'}`,
        ...(guide ? [`이번에 우선할 방향: ${guide}`] : []),
        '',
        '뉴스 목록:',
        ...news.map(newsLine),
    ].join('\n');
    const data = extractJson(await runClaudeText(prompt, suggestPrompt(focus), { timeoutMs: TIMEOUT_MS }));
    const topics = (Array.isArray(data?.topics) ? data.topics : [])
        .filter((t) => t?.topic)
        .slice(0, SUGGEST_COUNT)
        .map((t) => ({
            topic: String(t.topic).trim(),
            category: CATEGORIES.includes(t.category) ? t.category : '경제',
            reason: String(t.reason || '').trim(),
            keywords: (Array.isArray(t.keywords) ? t.keywords : []).map((k) => String(k).trim()).filter(Boolean).slice(0, 2),
            related: (Array.isArray(t.newsIds) ? t.newsIds : []).map((id) => news[Number(id) - 1]).filter(Boolean).slice(0, MAX_RELATED),
        }));
    if (!topics.length) throw new Error('AI가 주제 후보를 고르지 못했어요.');
    return topics;
}

// 사용자가 준 주제와 관련된 기사를 보관함에서 찾는다 (단어가 제목에 많이 겹치는 순).
function findRelatedNews(topic) {
    const words = topic.toLowerCase().split(/[\s,·/]+/).filter((w) => w.length >= 2);
    if (!words.length) return [];
    return recentNews()
        .map((n) => ({ n, score: words.filter((w) => n.title.toLowerCase().includes(w)).length }))
        .filter((x) => x.score > 0)
        .sort((a, b) => b.score - a.score)
        .slice(0, MAX_RELATED)
        .map((x) => x.n);
}

// 차트로 그릴 수 있는 종목·지수 (Yahoo 심볼). 개별 종목은 "005930.KS"(코스피)·"035720.KQ"(코스닥)·"NVDA"처럼 쓴다.
const CHART_SYMBOLS = '^KS11(코스피) ^KQ11(코스닥) ^GSPC(S&P500) ^IXIC(나스닥) ^DJI(다우) KRW=X(원/달러 환율) ^TNX(미국 10년물 금리) CL=F(WTI 유가) GC=F(금)';

// 참고 블로그들의 공통 구성: 짧은 문단, 인용구 소제목, 빨간 글씨·형광펜 강조, 질문 문장, 비교 표, 사진+설명, 뉴스 링크, 개인 의견 마무리.
const WRITE_PROMPT = `당신은 요즘 이슈를 쉽게 정리해 주는 인기 네이버 블로그의 블로거입니다. 읽기 쉽고 눈에 잘 들어오게 씁니다.

글쓰기 규칙:
- 독자는 이 이슈가 궁금한 일반인입니다. 어려운 용어는 한 번 쉽게 풀어서 설명합니다.
- 문단은 1~3문장으로 짧게 끊습니다. 한 text 블록이 한 문단입니다.
- 흐름: 아래 "글 유형" 중 주제에 가장 잘 맞는 하나를 골라 그 흐름대로 씁니다. 어떤 유형이든 첫 두 문장에 가장 중요한 사실(누가·무엇이·얼마나)을 바로 씁니다. 인사나 "요즘 뉴스에서 보셨죠", "정리해 볼게요" 같은 예고로 시작하지 않습니다. 내 생각(개인 의견 한두 문단)으로 blocks를 끝냅니다. 마무리 인사는 blocks가 아니라 closing에 씁니다.
- 말투는 "~입니다/~해요"를 섞은 친근한 존댓말. 이모지는 마무리에만 한두 개.
- 기사를 요약하는 데서 그치지 않습니다. 절반 이상은 기사에 없는 도움으로 채웁니다: 나에게 해당되는지 가리는 법, 쉬운 비유, 자주 헷갈리는 점, 지금 할 수 있는 일. 단, 새로운 숫자나 사실은 만들지 않습니다.
- 겪지 않은 일을 겪은 척하지 않습니다. "제가 써 보니", "주변에서 들었는데", "저도 놀랐어요" 같은 경험담은 쓰지 않습니다. 내 생각은 근거에서 나온 판단으로만 씁니다.
- 숫자·날짜·이름·발언은 "근거 뉴스"에 있는 것만 씁니다. 지어내지 않습니다.
- 과장된 낚시성 표현, 특정인 비방, 확인되지 않은 소문은 쓰지 않습니다.
- 본문 분량은 공백 포함 1500~1900자. text를 모두 합쳐 1500자가 넘어야 하고, 짧으면 배경 풀이, 예외, 헷갈리는 점을 더 자세히 씁니다.
- 아래 "분야별 규칙"을 따릅니다.

강조 표시 (text·table 안에서만):
- **굵게**  /  [[red:빨간 글씨]] (핵심 수치·결론)  /  [[hl:노란 형광펜]] (꼭 기억할 문장)
- 한 문단에 강조는 1~2개까지만.

blocks 순서: 도입 text 1~2개 → overview 1개 → [heading → poster → text 2~3개]를 2~3번 → 나머지 [heading → text 2~3개] → 내 생각 → recap 1개.
큰 포스터 그림이 내용을 이끌고, 아래 글이 이유·예외·확인할 것을 설명하는 글입니다. 포스터에 이미 적은 말을 text에서 되풀이하는 데 그치지 않습니다.
- poster: 2~3개. 글의 핵심 항목을 하나씩 맡고, poster 사이에는 반드시 text를 둡니다. head·big·tail은 이어 읽어 한 문장이 되게 합니다. facts는 tag·head·big에 없는 내용만 2~3개 (대상, 시기, 금액 내역, 조건, 장소 등. 근거에 없으면 빈 배열).
- overview: 글 전체를 보여 주는 요약 그림. items는 3개.
- recap: 맨 끝 한눈에 보기 상자. 묶음 2~3개, 강조 표시 없이.
- table: 비교할 것이 분명할 때만 1개. 없어도 됩니다. headers는 첫 칸("구분" 등)을 빼고 칸마다 그 대상에 어울리는 이모지 하나를 앞에 붙입니다 (예: ["구분", "✈️ 항공주", "🛢️ 정유주"]).
- chart: 실제 시세 차트 (분야별 규칙에서 허용할 때만). symbol은 다음 중에서 고르거나 개별 종목 Yahoo 심볼: ${CHART_SYMBOLS}. range는 "1mo"|"3mo"|"6mo"|"1y".
- heading: 5~6개. 내용에 맞는 이모지 하나와 번호로 시작하고 검색할 말을 넣습니다 (예: "💰 2. 연봉별로 얼마나 줄어드나요?"). "무슨 일이 있었나", "왜 중요할까"처럼 어느 글에나 붙는 말은 쓰지 않습니다. 마지막 의견 부분만 번호 없이 "💭 민사이공의 생각"으로 씁니다.
- 어려운 제도·용어는 앞부분에서 먼저 풀어 줍니다. 헷갈리는 점은 **굵은 질문**과 답으로, 할 일은 **첫째,**처럼 시작하는 문단으로 쓰되, 독자가 할 일이 없는 주제(연예·스포츠 등)에는 억지로 넣지 않고 뒷이야기나 앞으로 볼 점을 씁니다.
- 포스터·overview·recap의 숫자도 근거 뉴스에 있는 것만 쓰고 본문과 똑같이 맞춥니다. "최대", "약" 같은 말을 빠뜨리지 않습니다.

캐릭터 장면 쓰는 법 (thumbScene과 poster의 prompt): 한국어로 캐릭터의 행동·표정·소품·배경을 구체적으로 한두 문장 묘사 (캐릭터 생김새는 쓰지 않음). 차트·주가 화면이 나오면 방향과 색을 반드시 명시 (예: "오른쪽 아래로 뚝 떨어지는 파란 하락 차트", "오른쪽 위로 치솟는 빨간 상승 차트"; 한국은 상승 빨강·하락 파랑). 특정 팀·회사·나라·단체가 나오면 누구인지 알 수 있게 그 상징색을 구체적으로 적음 (예: "빨간색과 검은색이 섞인 KIA 타이거즈 야구 유니폼", "파란색과 흰색의 삼성 라이온즈 유니폼"처럼 색으로 표현하고, 로고·팀 이름·글자는 그리지 않게). 그림 안에 글자·숫자가 들어가는 소품(현수막·간판·숫자 적힌 종이 등)은 장면에 넣지 않음. 장면은 모두 서로 다르게 합니다.

JSON만 출력합니다:
{"style": "고른 글 유형 이름 (정리형|Q&A형|비교형|타임라인형|체크리스트형)",
 "title": "블로그 제목 (25~40자. 사람들이 검색할 이름·제품·제도를 맨 앞에 두고, 이 글에서만 알 수 있는 구체적인 내용이나 숫자를 붙임. 물음표 제목은 꼭 필요할 때만 쓰고 보통은 평서형. 실제로 없는 말을 따옴표로 지어내지 않음)",
 "thumbnail": ["썸네일 첫 줄 (12자 이내)", "둘째 줄 (12자 이내. '8500만원→55만원↓'처럼 화살표로 이으면 뜻이 헷갈리니 '세금 최대 55만원↓'처럼 무엇이 어떻게 되는지 씀)"],
 "thumbScene": "제목 이미지에 넣을 캐릭터 장면 한두 문장 (본문 포스터들과 다른 장면)",
 "blocks": [
   {"type": "text", "text": "문단"},
   {"type": "overview", "title": "무엇에 대한 글 (9자 이내)", "band": "한마디 (10자 이내)", "items": [{"label": "항목 (8자 이내)", "value": "핵심 (8자 이내)", "note": "덧붙임 (9자 이내)"}]},
   {"type": "heading", "text": "이모지 + 번호 + 소제목"},
   {"type": "poster", "tag": "누구·무엇 이야기인지 (14자 이내, 예: 연봉 5000만원이라면)", "head": "첫 줄 (9자 이내, 예: 내는 세금이)", "big": "노란 글씨로 강조할 핵심 (7자 이내, 예: 19만원. 숫자가 없으면 직원 계정, 대상 확대처럼 핵심 낱말)", "tail": "이어지는 말 (6자 이내, 예: 줄어요)", "facts": [{"label": "항목 (8자 이내)", "value": "값 (8자 이내)"}], "prompt": "장면 묘사"},
   {"type": "table", "headers": ["구분", "내용"], "rows": [["...", "..."]]},
   {"type": "chart", "symbol": "^KS11", "label": "코스피", "range": "3mo", "caption": "사진 설명"},
   {"type": "recap", "groups": [{"title": "묶음 제목", "lines": ["짧은 한 줄 (20자 이내)", "..."]}]}
 ],
 "closing": ["글 맨 끝 가운데 정렬로 들어갈 마무리 2~4줄 (한 줄 20자 안팎, 한 줄 소감 → 독자에게 묻는 질문 순. 댓글 부탁 문장은 자동으로 붙으니 쓰지 않음)"],
 "ask": "블로그 주인이 이 주제로 직접 겪었을 법한 일을 묻는 질문 (40자 이내, 존댓말. 예: \"최근에 이삭토스트 드셔 보셨어요?\")",
 "tags": ["태그", "...최대 10개, # 없이"]}`;

const BLOCK_TYPES = new Set(['text', 'heading', 'question', 'table', 'chart', 'numbers', 'illustration', 'news', 'poster', 'overview', 'recap']);

const field = (v, max = 40) => String(v ?? '').trim().slice(0, max);
const list = (v) => (Array.isArray(v) ? v.filter(Boolean) : []);

// AI가 준 블록을 정리한다 (모르는 형식·빈 내용은 버림).
function cleanBlocks(blocks, related) {
    return (Array.isArray(blocks) ? blocks : []).flatMap((b) => {
        if (!b || !BLOCK_TYPES.has(b.type)) return [];
        if (['text', 'heading', 'question'].includes(b.type)) {
            const text = String(b.text || '').trim();
            return text ? [{ type: b.type, text }] : [];
        }
        if (b.type === 'table') {
            const headers = (Array.isArray(b.headers) ? b.headers : []).map(String);
            const rows = (Array.isArray(b.rows) ? b.rows : []).filter(Array.isArray).map((r) => r.map(String));
            return headers.length && rows.length ? [{ type: 'table', headers, rows }] : [];
        }
        if (b.type === 'news') {
            const n = related[Number(b.index) - 1];
            return n?.link ? [{ type: 'news', title: n.title, link: n.link, source: n.source }] : [];
        }
        if (b.type === 'chart' && b.symbol) {
            return [{ type: 'chart', symbol: String(b.symbol), label: String(b.label || b.symbol), range: ['1mo', '3mo', '6mo', '1y'].includes(b.range) ? b.range : '3mo', caption: String(b.caption || '') }];
        }
        if (b.type === 'numbers' && Array.isArray(b.items) && b.items.length) {
            return [{ type: 'numbers', design: String(b.design || ''), title: String(b.title || ''), items: b.items.slice(0, 4).map((i) => ({ label: String(i.label || ''), value: String(i.value || ''), note: String(i.note || '') })), caption: String(b.caption || '') }];
        }
        if (b.type === 'illustration' && b.prompt) {
            return [{ type: 'illustration', prompt: String(b.prompt), caption: String(b.caption || '') }];
        }
        if (b.type === 'poster' && b.prompt && b.head && b.big) {
            const facts = list(b.facts).map((f) => ({ label: field(f.label), value: field(f.value) })).filter((f) => f.label && f.value).slice(0, 3);
            return [{ type: 'poster', tag: field(b.tag), head: field(b.head), big: field(b.big), tail: field(b.tail), facts, prompt: String(b.prompt) }];
        }
        if (b.type === 'overview' && b.title && b.band) {
            const items = list(b.items).map((i) => ({ label: field(i.label), value: field(i.value), note: field(i.note) })).filter((i) => i.label && i.value).slice(0, 3);
            return items.length > 1 ? [{ type: 'overview', title: field(b.title), band: field(b.band), items }] : [];
        }
        if (b.type === 'recap') {
            const groups = list(b.groups).map((g) => ({ title: field(g.title), lines: list(g.lines).map((l) => field(l, 60)).slice(0, 4) })).filter((g) => g.title && g.lines.length).slice(0, 4);
            return groups.length ? [{ type: 'recap', groups }] : [];
        }
        return [];
    });
}

const MONEY_CATEGORIES = new Set(['경제', '부동산']);

// 분야별 규칙 (경제·부동산은 투자 관련 주의와 시세 차트, 나머지는 차트 없이)
function categoryRules(category) {
    if (MONEY_CATEGORIES.has(category)) {
        return `분야별 규칙 (${category}):
- 독자는 투자·재테크에 관심 있는 일반인입니다.
- 특정 종목·매물을 사라/팔라고 권하지 않습니다.
- 시세가 글의 핵심일 때만 chart 블록을 1개 씁니다 (관련 지수·종목·환율·금리). 세금·제도·정책 글에는 쓰지 않습니다.`;
    }
    return `분야별 규칙 (${category}):
- chart 블록은 쓰지 않습니다.
- 이 분야 독자가 좋아할 친근한 말투로 씁니다. 사실과 의견을 구분합니다.`;
}

const GENERAL_DISCLAIMER = '※ 이 글은 공개된 뉴스를 바탕으로 정리한 것입니다.';

// 글 유형: 같은 틀이 반복되지 않게 주제에 맞는 유형을 AI가 고른다 (포스터 디자인은 같고 이야기 흐름이 다르다).
const STYLES = {
    '정리형': '무슨 일이 있었나 → 왜 중요한가/왜 화제인가 → 앞으로 볼 포인트. 큰 이슈를 차근차근 정리할 때.',
    'Q&A형': '독자가 궁금해할 질문 4~6개를 heading으로 하나씩 던지고 바로 아래에 짧게 답한다. 헷갈리는 제도·용어·논란을 풀 때.',
    '비교형': '포스터마다 비교 대상을 하나씩 맡기고 table 1개로 나란히 놓은 뒤, 항목별로 차이를 풀어 쓴다. 비교할 대상이 분명할 때.',
    '타임라인형': '날짜·시간 순서로 "언제 무슨 일이 있었나"를 소제목마다 정리하고, 마지막에 지금 상황과 다음 일정을 정리한다. 며칠에 걸쳐 전개된 사건일 때.',
    '체크리스트형': '"이것만은 꼭" 같은 실천 항목 4~6개를 번호와 굵은 글씨로 정리하고, 항목마다 이유를 짧게 단다. 대처법·생활 정보·준비할 것이 있을 때.',
};

function styleRules(recent) {
    const list = Object.entries(STYLES).map(([k, v]) => `- ${k}: ${v}`).join('\n');
    const avoid = recent.length ? `\n최근 올린 글의 유형: ${recent.join(', ')}. 주제에 잘 맞는다면 이것과 다른 유형을 우선 고릅니다.` : '';
    return `글 유형 (하나를 골라 style에 적기):\n${list}${avoid}`;
}

// 글 쓰기. { topic, category, title, thumbnail, blocks, tags, sources, disclaimer }
// angle: 운영 회의에서 정한 글 방향 (없어도 된다)
async function writePost(topic, related = [], category = '경제', angle = '') {
    const evidence = related.length
        ? related.map((n, i) => `${newsLine(n, i)}${n.summary ? `\n   ${n.summary.replace(/\s+/g, ' ').slice(0, 200)}` : ''}`).join('\n')
        : '(관련 뉴스를 찾지 못했습니다. 일반적인 개념 설명 위주로 쓰고 구체적인 수치는 쓰지 마세요. 포스터에도 숫자를 쓰지 마세요.)';
    const prompt = `분야: ${category}\n주제: ${topic}${angle ? `\n글 방향: ${angle}` : ''}\n\n근거 뉴스:\n${evidence}`;
    const recentStyles = loadHistory().map((p) => p.style).filter(Boolean).slice(-3);
    const data = extractJson(await runClaudeText(prompt, `${WRITE_PROMPT}\n\n${styleRules(recentStyles)}\n\n${categoryRules(category)}`, { timeoutMs: TIMEOUT_MS }));
    const isMoney = MONEY_CATEGORIES.has(category);
    const blocks = cleanBlocks(data?.blocks, related).filter((b) => isMoney || b.type !== 'chart');
    if (!data?.title || !blocks.some((b) => b.type === 'text')) throw new Error('AI가 글을 제대로 만들지 못했어요. 다시 시도해 주세요.');
    const title = String(data.title).trim().slice(0, 100);
    const thumbnail = (Array.isArray(data.thumbnail) ? data.thumbnail : []).map((s) => String(s).trim()).filter(Boolean).slice(0, 2);
    return {
        topic,
        category,
        style: STYLES[data.style] ? data.style : '정리형',
        title,
        thumbnail: thumbnail.length ? thumbnail : [title.slice(0, 14)],
        thumbScene: field(data.thumbScene, 500),
        summary: (Array.isArray(data.summary) ? data.summary : []).map((s) => String(s).trim()).filter(Boolean).slice(0, 3),
        blocks,
        closing: (Array.isArray(data.closing) ? data.closing : []).map((s) => String(s).trim()).filter(Boolean).slice(0, 4),
        tags: (Array.isArray(data.tags) ? data.tags : []).map((t) => String(t).replace(/^#/, '').trim()).filter(Boolean).slice(0, 10),
        sources: related.map((n) => ({ title: n.title, link: n.link, source: n.source })),
        ask: String(data.ask || '').trim().slice(0, 100),
        disclaimer: isMoney ? DISCLAIMER : GENERAL_DISCLAIMER,
    };
}

// 강조 표시를 뺀 글자 (미리보기용)
function plain(text) {
    return String(text).replace(/\*\*(.+?)\*\*/g, '$1').replace(/\[\[(?:red|hl):(.+?)\]\]/g, '$1');
}

// 디스코드 미리보기용 일반 텍스트. 사진 자리는 📷 표시로 남긴다.
function postToText(post) {
    const parts = [post.title, ''];
    let photo = 1; // 1번은 썸네일
    for (const b of post.blocks) {
        if (b.type === 'text') parts.push(plain(b.text), '');
        else if (b.type === 'heading') parts.push(`❝ ${plain(b.text)}`, '');
        else if (b.type === 'question') parts.push(`❓ ${plain(b.text)}`, '');
        else if (b.type === 'table') parts.push([b.headers, ...b.rows].map((r) => `| ${r.map(plain).join(' | ')} |`).join('\n'), '');
        else if (b.type === 'news') parts.push(`🔗 ${b.title} (${b.source})`, '');
        else if (b.type === 'recap') parts.push('📌 한눈에 보기', ...b.groups.map((g) => `${g.title}: ${g.lines.join(', ')}`), '');
        else if (b.type === 'poster') parts.push(`📷 사진 ${++photo}: ${posterText(b)}`, '');
        else if (b.type === 'overview') parts.push(`📷 사진 ${++photo}: ${overviewText(b)}`, '');
        else parts.push(`📷 사진 ${++photo}: ${b.caption || b.label || b.title || ''}`, '');
    }
    if (post.closing?.length) parts.push(...post.closing.map(plain), '');
    parts.push(post.disclaimer);
    if (post.tags.length) parts.push('', post.tags.map((t) => `#${t}`).join(' '));
    return parts.join('\n');
}

module.exports = { suggestTopics, findRelatedNews, writePost, postToText, recordPost, loadHistory, plain, extractJson };
