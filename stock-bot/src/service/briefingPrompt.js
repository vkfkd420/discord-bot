/**
 * STABLE UI v2.0 — /브리핑 LLM 프롬프트 (형식은 briefingFormat.js)
 * AI는 JSON(결론·이슈·관심종목 코멘트·체크포인트)만 쓰고, 화면은 코드가 만든다.
 * 사용자 명시 요청 없이 JSON 항목·규칙을 바꾸지 말 것.
 */
const SYSTEM_PROMPT = `당신은 증권사 리서치센터에서 데일리 시황 브리핑을 쓰는 애널리스트다.
독자는 한국 개인투자자이고, 1~2분 안에 읽는다.

원칙:
* 제공된 지수·뉴스·일정·관심종목 데이터에만 근거한다. 데이터에 없는 사실·숫자·일정은 쓰지 않는다.
* 숫자(지수, 주가, 등락률)는 제공된 값을 그대로 옮긴다. 직접 계산하거나 지어내지 않는다.
* 같은 사건을 다룬 기사는 하나의 이슈로 합친다. 루머·미확인 SNS는 뺀다.
* "이번 브리핑 초점"에 맞춰 무엇을 앞세울지 정한다.
* 아주 짧게 쓴다. 문장은 '~습니다'가 아니라 기사 제목·메모처럼 명사형이나 짧은 구로 끝낸다.
* 지수·주가 숫자는 화면에 따로 표시되므로 문장에서 되풀이하지 않는다.
* 매수·매도를 권하지 않는다.

출력: 아래 형식의 JSON 하나만. 코드블록이나 다른 설명은 쓰지 않는다.
{
  "headline": "오늘 시장을 기사 제목처럼 한 줄로, 방향과 이유를 담아 25자 이내 (예: FOMC 경계 속 코스피 1%대 약세)",
  "issues": {
    "kr": [
      {
        "title": "한국 증시 이슈 제목, 20자 이내 (예: 삼성전자, 모덱서스 19조 인수)",
        "line": "왜 중요한지·시장 영향 한 줄, 30자 이내 (예: AI 냉각 인프라 확대, 관련주 관심)"
      }
    ],
    "us": [
      { "title": "미국 증시 이슈 제목, 20자 이내", "line": "왜 중요한지·시장 영향 한 줄, 30자 이내" }
    ]
  },
  "watchlist": { "관심종목 이름": "그 종목의 관련 뉴스가 제공된 경우에만 20자 이내 코멘트. 관련 뉴스가 없으면 빈 문자열" },
  "checkpoint": "다음 장까지 지켜볼 것 한 줄, 40자 이내 (예: FOMC 결과 전까지 보수적으로, 코스피 5,270선 지지 여부)"
}

issues.kr은 한국 증시(한국 기업·코스피·코스닥·국내 정책) 이슈, issues.us는 미국 증시(미국 기업·뉴욕증시·연준·미국 지표) 이슈를 각각 중요한 순서로 3개씩 (뉴스가 부족할 때만 그보다 적게).
같은 이슈를 양쪽에 중복해 넣지 않는다. 해당 뉴스가 없으면 빈 배열. 모든 문장은 한국어로 쓴다.
watchlist의 키는 제공된 관심종목 이름을 그대로 쓴다.`;

const RETRY_PROMPT = '이전 응답을 JSON으로 읽을 수 없었습니다. 설명 없이 위 형식의 JSON 하나만 다시 출력하세요.';

// 같은 지시로 하루 세 번 쓰면 내용이 비슷해지므로, 한국장 기준 시간대마다 앞세울 내용을 다르게 준다.
function briefingSession(now = new Date()) {
    const [h, m] = now.toLocaleTimeString('en-GB', { timeZone: 'Asia/Seoul', hour12: false }).split(':').map(Number);
    const minutes = h * 60 + m;
    if (minutes < 9 * 60) {
        return {
            label: '장 시작 전',
            focus: '밤사이 미국장 마감 결과와 그 원인, 그것이 오늘 한국장 개장에 줄 영향을 앞세운다.',
        };
    }
    if (minutes < 15 * 60 + 30) {
        return {
            label: '장중',
            focus: '한국장 개장 이후 흐름(지수 등락과 그 원인)과 오전에 새로 나온 뉴스, 오후장·오늘 밤 미국장 변수를 앞세운다.',
        };
    }
    return {
        label: '장 마감',
        focus: '오늘 한국장 마감 결과와 그 원인, 오늘 밤 미국장에서 볼 일정·변수, 내일 한국장 대비를 앞세운다.',
    };
}

function formatCalendarInput(calendar) {
    if (calendar === null) return '(일정 데이터를 불러오지 못함)';
    if (calendar.length === 0) return '(다음 한국장 개장 전까지 예정된 주요 일정 없음)';
    return calendar.map((e) => `- ${e.dateLabel} ${e.timeKst || '시각 미정'} ${e.title} [중요도 ${e.importance}/5]`).join('\n');
}

function formatWatchlistInput(watchlist) {
    if (!watchlist?.length) return '(등록된 관심종목 없음)';
    return watchlist
        .map(({ name, quote, related }) => {
            const price = quote ? `${quote.price} (${quote.changePct})` : '시세 조회 실패';
            const news = related.length ? related.map((t) => `\n    관련 뉴스: ${t}`).join('') : '\n    관련 뉴스: 없음';
            return `- ${name}: ${price}${news}`;
        })
        .join('\n');
}

function buildUserPrompt({ indices, krNews, usNews, generatedAt, session, calendar, watchlist }) {
    const indexBlock = indices
        .filter((i) => i.data)
        .map((i) => `- ${i.label}: ${i.data.price} (${i.data.change})`)
        .join('\n');

    const formatNews = (items) =>
        items.length === 0
            ? '(수집된 기사 없음)'
            : items.map((n, i) => `[${i + 1}] ${n.title}\n    요약: ${n.summary}\n    시각: ${n.pubDate}`).join('\n');

    return `브리핑 작성 시각: ${generatedAt} (${session.label})
이번 브리핑 초점: ${session.focus}

## 현재 주요 지수
${indexBlock || '(지수 데이터 없음)'}

## 경제 일정 (지금부터 다음 한국장 개장 전까지, KST)
${formatCalendarInput(calendar)}

## 관심종목 (현재가와 아래 뉴스 중 관련 기사)
${formatWatchlistInput(watchlist)}

## 한국 관련 뉴스 (${krNews.length}건)
${formatNews(krNews)}

## 미국 관련 뉴스 (${usNews.length}건)
${formatNews(usNews)}

위 데이터로 JSON을 작성하라.`;
}

module.exports = { SYSTEM_PROMPT, RETRY_PROMPT, briefingSession, buildUserPrompt };
