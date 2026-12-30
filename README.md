# discord-bot

디스코드에서 말로 부리는 개인 비서 봇 **자비스**와, 자비스가 일을 넘기는 보조봇 **프라이데이**입니다.
자비스는 내 Claude 구독(Claude Code CLI)으로 답하고, 주식 정보와 DevLog(할 일·업무일지)를 도구로 다룹니다.
주식 브리핑·개발 이슈 자동 게시도 자비스가 맡습니다.

## 주요 기능

| 기능 | 설명 |
|------|------|
| 대화 | 자비스를 멘션해서 말하면 Claude가 답변 (허용한 사용자만) |
| 주식 | 시세, 뉴스, AI 브리핑, 경제 일정, 관심종목, 등락 원인 분석, 개발 이슈 (결과는 카드로 표시) |
| DevLog | 프로젝트·할 일·요약·히트맵·리포트, 업무일지 초안 목록·생성·확정·확정 취소 |
| 예약 작업 | "매일 아침 8시에 관심종목 알려줘"처럼 말로 예약, 정한 시각에 자비스가 실행 |
| 승인 버튼 | 삭제·확정 같은 위험한 작업은 ✅/❌ 버튼으로 승인해야 실행 (요청한 사람만, 10분 유효) |
| 일 넘기기 | "프라이데이한테 맡겨줘"라고 하면 보조봇 프라이데이가 이어서 처리 |
| 자동 게시 | 브리핑 08:30 / 11:00 / 15:30, 개발 이슈 3시간마다 (KST) |
| 상시 실행 | Windows 로그온 시 자동 시작, 꺼지면 10초 뒤 자동 재시작 |

## 동작 방식

```
디스코드 메시지 (자비스 멘션)
   ↓
자비스 (jarvis/main.js, discord.js)
   ↓  claude -p  +  MCP 서버(jarvis/mcpServer.js)
켜진 모듈의 도구 실행 ── stock    : 주식 시세·뉴스·브리핑·관심종목 (stock-bot 코드 재사용)
                     ├─ devlog   : DevLog 서버 API (자비스가 시작할 때 같이 띄움, localhost:3000)
                     ├─ schedule : 예약 작업 (jarvis/data/schedules.json)
                     └─ handoff  : 프라이데이에게 일 넘기기
   ↓
답변 + 카드(Embed·버튼) 전송
```

- **모듈**은 `jarvis/modules`에 있고 `JARVIS_MODULES`로 켜고 끕니다 (비우면 전부).
- **위험한 작업**(관심종목 삭제, 할 일 완료, 프로젝트 등록·보관, 자동 초안 설정 변경, 예약 삭제, 업무일지 확정)은 바로 실행하지 않고 승인 카드를 띄웁니다 (`jarvis/confirm.js`).
- **프라이데이**는 같은 프로세스에서 도는 두 번째 디스코드 봇입니다. 이름·역할·쓸 모듈은 `jarvis/helper.config.js`에서 바꿉니다. 프라이데이는 자비스가 넘긴 메시지에만 반응하고, 예약·일 넘기기 도구는 쓰지 않습니다.
- **예약 작업**은 한 사람당 최대 20개, 최소 1시간 간격(분은 고정값)입니다. 1회성 예약은 실행 후 자동 삭제됩니다.

## 사전 준비

- [Node.js](https://nodejs.org/) **20.x 이상** (`.nvmrc` 참고)
- [Claude Code](https://claude.com/claude-code) CLI 설치 후 로그인 (`claude` 명령이 되어야 함, 구독으로 답변)
- [Discord Developer Portal](https://discord.com/developers/applications)에서 봇 애플리케이션 2개 생성 (자비스, 프라이데이)
  - **Bot → Privileged Gateway Intents → MESSAGE CONTENT INTENT** 켜기 (둘 다)
  - Token 발급 → `JARVIS_DISCORD_TOKEN`, `FRIDAY_DISCORD_TOKEN`
  - 서버에 초대 (메시지 읽기·보내기, 스레드, 임베드 권한)
- 디스코드 개발자 모드 ON → 우클릭 → ID 복사로 내 사용자 ID, 게시 채널 ID 확인

## 설치 및 실행

```bash
git clone https://github.com/vkfkd420/discord-bot.git
cd discord-bot
npm install

# DevLog 서버 (자비스가 시작할 때 devlog/dist/main.js를 같이 띄움)
npm run devlog:install
npm run devlog:build

# 환경 변수 설정 후 실행
npm run jarvis      # = npm run assistant
```

### 항상 켜 두기 (Windows)

`scripts/run-jarvis.cmd`는 감시 스크립트(`scripts/run-jarvis.js`)를 실행하고, 감시 스크립트는 자비스가 꺼지면 10초 뒤 다시 띄웁니다. 감시 스크립트와 자비스는 콘솔 없이 따로 돌아서 작업이 끝나거나 Ctrl+C 신호가 와도 꺼지지 않고, 이미 감시 중이면 새로 띄우지 않습니다. 작업 스케줄러에 **부팅 시** 실행 작업(`Jarvis Discord Bot`)으로 등록해 두면 재부팅·크래시 후에도 윈도우 로그인 없이 다시 켜집니다. 로그는 `logs/jarvis.log`(오늘 로그)이고, 날짜가 바뀌면 `jarvis-YYYY-MM-DD.log`로 바뀌며 7일이 지난 파일은 지워집니다. `run-jarvis.cmd`는 nvm에 있는 Node 20 이상 중 Claude Code가 설치된 최신 버전을 골라 쓰므로(nvm이 없으면 설치된 Node), 다른 프로젝트 때문에 `nvm use`로 버전을 바꿔도 자비스는 영향을 받지 않습니다.

관리자 PowerShell에서 등록합니다. S4U 방식이라 윈도우 비밀번호를 저장하지 않고, Claude 로그인은 `~/.claude` 파일을 그대로 씁니다.

```powershell
$cmd = "$PWD\scripts\run-jarvis.cmd"
$action = New-ScheduledTaskAction -Execute 'powershell.exe' -Argument "-NoProfile -WindowStyle Hidden -Command `"& '$cmd'`""
$trigger = New-ScheduledTaskTrigger -AtStartup
$principal = New-ScheduledTaskPrincipal -UserId "$env:USERDOMAIN\$env:USERNAME" -LogonType S4U -RunLevel Limited
$settings = New-ScheduledTaskSettingsSet -ExecutionTimeLimit ([TimeSpan]::Zero) -MultipleInstances IgnoreNew -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -StartWhenAvailable
Register-ScheduledTask -TaskName 'Jarvis Discord Bot' -Action $action -Trigger $trigger -Principal $principal -Settings $settings
```

부팅 시 작업으로 뜬 프로세스는 로그인 세션과 따로 돌아서 관리자 권한 없이는 종료할 수 없습니다. 대신 `logs` 폴더에 파일을 만들면 감시 스크립트가 2초 안에 처리합니다.

- 코드 수정 후 다시 시작: `New-Item logs\restart.flag` → 자비스(와 DevLog 서버)를 끄고 10초 뒤 다시 띄웁니다.
- 완전히 끄기: `New-Item logs\stop.flag` → 자비스와 감시 스크립트가 모두 꺼집니다. 다시 켜려면 `Start-ScheduledTask -TaskName 'Jarvis Discord Bot'`.
- 자비스가 떠 있는 동안 `npm run jarvis`를 따로 실행하면 두 개가 떠 있게 되니 주의하세요.
- PC가 절전 모드에 들어가면 그동안은 봇도 멈춥니다.

## 환경 변수

| 변수 | 필수 | 설명 |
|------|------|------|
| `JARVIS_DISCORD_TOKEN` | ✅ | 자비스 봇 토큰 |
| `CLAUDE_BOT_ALLOWED_USER_IDS` | ✅ | 자비스·프라이데이가 응답할 디스코드 사용자 ID (쉼표 구분) |
| `FRIDAY_DISCORD_TOKEN` | ⬜ | 프라이데이 봇 토큰 (비우면 프라이데이·일 넘기기 없이 실행) |
| `CHANNEL_ID` | ✅ | 브리핑을 자동 게시할 채널 ID |
| `DEV_ISSUE_CHANNEL_ID` | ⬜ | 개발 이슈를 게시할 채널 ID (미설정 시 `CHANNEL_ID`) |
| `DEV_ISSUE_USER_ID` | ⬜ | 오늘의 이슈·오늘의 주식 스레드에 자동 참여시킬 사용자 ID |
| `TWELVEDATA_API_KEY` | ⬜ | 브리핑 지수 조회·미국 종목명 검색 ([Twelve Data](https://twelvedata.com)) |
| `GEMINI_API_KEY` | ✅* | 브리핑·관심종목 포인트·원인 분석·이슈 요약 ([Google AI Studio](https://aistudio.google.com/apikey), 무료) |
| `GROQ_API_KEY` / `OPENAI_API_KEY` | ✅* | Gemini 대신 쓸 수 있는 LLM 키 (`LLM_PROVIDER`로 선택) |
| `DEVLOG_API_BASE` | ⬜ | DevLog 서버 주소 (기본 `http://localhost:3000`) |
| `DEVLOG_APP_DIR` | ⬜ | 같이 띄울 DevLog 서버 폴더 (기본 이 저장소의 `devlog/`) |
| `JARVIS_MODULES` | ⬜ | 켤 모듈 (`stock,devlog,schedule,handoff`, 비우면 전부) |
| `CLAUDE_BOT_MODEL` | ⬜ | `claude -p`에 넘길 모델 (예: `opus`) |
| `CLAUDE_CLI_PATH` | ⬜ | `claude` 실행 파일 경로 (PATH에 없을 때) |

\* 주식 AI 기능은 **Gemini, Groq, OpenAI 중 하나**만 설정하면 됩니다. 자비스의 대화 자체는 Claude 구독을 쓰므로 API 키가 필요 없습니다.

DevLog 서버는 `devlog/.env`를 따로 씁니다 (자비스 `.env` 값은 넘기지 않음).

> ⚠️ `.env` 파일은 Git에 올리지 마세요. 토큰이 노출되면 Developer Portal에서 즉시 재발급하세요.

## 주식봇 슬래시 커맨드 (선택)

`stock-bot/`은 원래 단독 주식봇이고, 지금은 자비스가 이 코드를 도구로 재사용합니다. 슬래시 커맨드로 쓰고 싶으면 `DISCORD_TOKEN`, `CLIENT_ID`, `GUILD_ID`를 설정하고 `npm start`(개발: `npm run dev`)로 따로 실행합니다. 자비스와 같이 켜 두면 자동 게시가 두 번씩 올라가니 둘 중 하나만 켜세요.

| 커맨드 | 설명 |
|------|------|
| `/주가` | 한국 종목명·종목코드로 현재가 조회 (KOSPI/KOSDAQ) |
| `/뉴스` | 주식·경제 RSS 뉴스 (한국·미국) |
| `/브리핑` | AI 투자 브리핑 즉시 생성 |
| `/일정` | 오늘~7일 주요 경제·실적 일정 (날짜별 목록) |
| `/관심등록` · `/관심목록` · `/관심삭제` | 관심종목 관리 (한국·미국, 최대 20개) + AI **오늘의 포인트** |
| `/왜` | 종목 상승·하락 원인 AI 분석 (한국·미국) |
| `/개발이슈` | 개발 관련 이슈 요약 카드 |

### `/주가 종목:<이름 또는 코드>`

```
/주가 종목:삼성전자
/주가 종목:005930
/주가 종목:카카오
```

- 종목명 **완전·부분 일치** 검색
- 여러 종목이 매칭되면 **선택 메뉴** 표시
- 6자리 종목코드는 바로 조회

### `/뉴스`

최신 주식·경제 뉴스를 Embed로 표시합니다. (한국·미국 탭 전환)

### `/브리핑`

**AI 투자 브리핑**을 즉시 생성합니다 (약 1분 소요). **카드 한 장**에 30초면 읽히는 분량입니다.

- 제목: 시간대(장 시작 전·장중·장 마감)에 맞춘 브리핑, 맨 위에 오늘 시장 한 줄 결론
- 지수 3줄: 🇰🇷 코스피·코스닥·원/달러 / 🇺🇸 S&P·나스닥·VIX / 🌐 美 10년물·WTI
- 핵심 이슈: 🇰🇷 한국 3개 · 🇺🇸 미국 3개 (제목 — 한 줄 설명)
- 📅 오늘 볼 일정: 다음 한국장 개장 전까지, 실제 경제 일정 데이터에서 중요한 순으로 최대 6개
- ⭐ 내 관심종목: 현재가·등락, 관련 뉴스가 있을 때만 한 줄 코멘트
- ✅ 체크포인트 한 줄
- 숫자·일정·시세는 코드가 데이터로 직접 쓰고, AI는 결론·이슈·코멘트 문장만 씁니다. 투자 유의 문구와 생성 시각은 카드 아래에 표시합니다.
- 자비스에게 브리핑을 부탁하면 같은 카드를 보여 주고, 답변에서는 내용을 되풀이하지 않습니다.

### `/일정`

오늘부터 7일간 **주요 경제·실적 일정**을 날짜별 목록으로 표시합니다.

- CPI · FOMC · GDP · 실업률 · 옵션만기(OPEX) · 빅테크 실적 등
- 중요도(⭐) · KST 시각 · 예상 영향 요약
- **중요만 / 전체 보기** 토글, 페이지 넘김

### `/관심등록 종목:<이름·코드·티커>`

```
/관심등록 종목:삼성전자
/관심등록 종목:SK하이닉스
/관심등록 종목:NVDA
```

- 사용자별 저장 (`stock-bot/src/data/watchlist.json`)
- 최대 **20개**, 중복 등록 방지
- 한국주식(종목명·6자리 코드) · 미국주식(티커) 모두 지원

### `/관심목록`

등록한 관심종목의 **현재가·등락률**과 AI **오늘의 포인트**를 표시합니다.

- 오늘의 포인트: 최근 24시간 뉴스·실적·공시·주요 인물 발언을 20~40자로 요약
- 뉴스 제목 복사 없이 투자자 관점 한 줄 요약

### `/관심삭제 종목:<이름·코드·티커>`

관심목록에서 해당 종목을 삭제합니다.

### `/왜 종목:<이름·코드·티커>`

```
/왜 종목:삼성전자
/왜 종목:NVDA
/왜 종목:SK하이닉스
```

종목이 **오늘 왜 올랐는지/내렸는지** AI가 원인을 분석합니다.

- 현재가·등락률·거래량 표시
- 등락 방향에 따라 **「오늘 왜 오르지?」** / **「오늘 왜 내리지?」** 형식 출력
- 주요 원인 최대 3개, 관련 뉴스 요약, 시장 영향, 지속 가능성, 주의할 점
- 한국·미국 주식 모두 지원 (종목명·코드·티커)

**뉴스 조회 범위 (동적)**

| 조건 | 범위 |
|------|------|
| 기본 | 최근 24시간 |
| 월요일 (KST) | 72시간 |
| 장 시작 후 1시간 (KR 09~10시 / US 09:30~10:30 ET) | 48시간 |

**뉴스가 부족할 때** 섹터 흐름, 시장 지수, 거래량(평균 대비), 동종업계 움직임으로 보조 분석합니다.

## 자동 스케줄

자비스가 실행 중일 때 돕니다 (주식봇을 단독 실행하면 주식봇이 대신 돌림).

| 시간 (KST) | 동작 |
|------------|------|
| 08:00 | KIND에서 종목 캐시 갱신 (`krxStocks.json`) |
| 08:30 | AI 투자 브리핑 (오전) |
| 11:00 | AI 투자 브리핑 (11시) |
| 15:30 | AI 투자 브리핑 (장 마감) |
| 00:00부터 3시간마다 | 개발 이슈 요약 게시 |
| 사용자가 예약한 시각 | 대화로 등록한 예약 작업 |

## 프로젝트 구조

```
discord-bot/
├── jarvis/                       # 자비스 (npm run jarvis)
│   ├── main.js                   # 진입점: 모듈 서버 실행, 자비스·프라이데이 로그인, 자동 게시·예약 실행
│   ├── claudeCli.js              # claude -p 로 답변 (시스템 프롬프트, MCP 설정)
│   ├── mcpServer.js              # 모듈 도구를 MCP로 노출, 위험한 작업은 승인 카드로 돌림
│   ├── views.js                  # 도구 결과를 디스코드 카드로 전송
│   ├── confirm.js                # 위험한 작업 승인 버튼
│   ├── scheduleRunner.js         # 예약 작업 실행 (node-cron)
│   ├── scheduleStore.js          # 예약 작업 저장
│   ├── helper.js                 # 보조봇 프라이데이
│   ├── helper.config.js          # 프라이데이 이름·역할·모듈
│   ├── projects/                 # 연결한 프로젝트 파악·진단·감시 (연결: npm run project -- add <폴더> 또는 사무실 1.5층, 자세히: CLAUDE.md)
│   ├── modules/                  # stock · devlog · schedule · handoff
│   └── data/                     # schedules.json (자동 생성, Git 제외)
├── scripts/
│   ├── run-jarvis.cmd            # 작업 스케줄러가 실행하는 진입점
│   └── run-jarvis.js             # 감시 스크립트: 자비스가 꺼지면 다시 띄움, 로그 기록
├── devlog/                       # DevLog AI 서버 (NestJS, git subtree, devlog/README.md 참고)
├── stock-bot/                    # 주식봇 (npm start)
│   └── src/
│       ├── index.js              # 단독 실행 진입점, 슬래시 커맨드 처리
│       ├── assistant/            # 자비스가 쓰는 도구 (stockTools, devlogTools, bot.js)
│       ├── commands/             # 슬래시 커맨드
│       ├── service/              # 브리핑·관심종목·원인 분석·개발 이슈 로직
│       ├── ui/                   # 카드(Embed) UI
│       ├── utils/                # 시세·뉴스·일정·지수 조회
│       ├── scheduler.js          # 브리핑·개발 이슈 자동 게시
│       └── data/                 # krxStocks.json · watchlist.json (자동 생성, Git 제외)
├── logs/                         # jarvis.log·날짜별 로그 7일치 (Git 제외)
├── .env.example
└── package.json
```

## 주의사항

- **봇은 한 번만 실행**하세요. 같은 토큰으로 프로세스가 2개 떠 있으면 답변이 두 번 오거나 `Unknown interaction` 오류가 날 수 있습니다. 작업 스케줄러로 돌리는 중이면 `npm run jarvis`를 따로 실행하지 마세요.
- 자비스·프라이데이는 `CLAUDE_BOT_ALLOWED_USER_IDS`에 있는 사용자에게만 응답합니다 (개인 구독 사용).
- 승인 버튼은 요청한 사람만 누를 수 있고, 10분이 지나거나 자비스가 재시작되면 만료됩니다.
- 업무일지를 확정하면 편집·재생성이 막힙니다. 되돌리려면 자비스에게 "확정 취소"를 요청하세요.
- 브리핑의 해외 지수는 Twelve Data API 키가 필요합니다. 한국 주식 시세는 네이버 API를 사용하므로 별도 키가 필요 없습니다.
- `watchlist.json`, `krxStocks.json`, `schedules.json`은 자동 생성되는 데이터라 Git에 포함되지 않습니다.

## 라이선스

ISC
