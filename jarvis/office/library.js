// 자료실 화면(library.html)에 보여 줄 두 가상 투자 대결의 저장된 기록. 읽기만 하고, 대결을 진행하지는 않는다.
const coin = require('../trader/contest');
const stock = require('../stocks/contest');

// 참가자마다 색을 정해 둔다 (자료실과 지하방 칠판이 같이 쓴다). 순위가 바뀌어도 색은 그대로다.
const COLORS = ['#338ced', '#e76624', '#00a888', '#d28e05', '#e24d8b', '#0aac23', '#9887ef'];
const color = (players, key) => COLORS[Object.keys(players).indexOf(key)];

// 지하방 폐인들의 신세 한탄 (농담). 사무실 화면과 아침 브리핑이 같이 쓴다.
const GRUMBLE = { guru: ['버핏 형님도 이렇게 사셨을까…', '해 뜬 게 언제였더라'], ai: ['눈이 뻑뻑해요, 뉴스를 너무 읽었어요', '밥이요? 장 끝나면요'], student: ['투자법 하나만 더 보고 잘게요', '사흘째 밤새는 중이에요'], even: ['컵라면도 똑같이 넷으로 나눴어요', '이불도 똑같이 나눠 덮어요'], random: ['저 여기 왜 있어요?', '주사위를 굴릴 힘도 없어요'], index: ['안 고르는데 왜 못 나가요?', '저는 그냥 들고만 있어도 피곤해요'] };

const rank = (list) => list.sort((a, b) => b.value - a.value);

function stockData() {
    const state = stock.load();
    if (!state) return null;
    const name = (s) => stock.FUNDS[s] || state.names[s] || s;
    const parts = (weights) => Object.entries(weights).sort((a, b) => b[1] - a[1]).map(([s, w]) => ({ name: name(s), weight: w }));
    return {
        began: state.began,
        last: state.last ?? null,
        players: rank(Object.entries(state.players).map(([key, p]) => {
            const now = Object.entries(state.now?.[key] || {});
            return {
                key, name: stock.PLAYERS[key], color: color(stock.PLAYERS, key), value: p.value, gain: p.value / p.start - 1, mdd: p.mdd,
                holding: now.length > 0, grumble: GRUMBLE[key] || [],
                parts: parts(now.length ? Object.fromEntries(now.map(([s, v]) => [s, v / p.value])) : p.target?.weights || {}),
            };
        })),
        history: state.history || [],
        guru: state.guru || [],
        methods: state.methods || [],
        ai: state.ai && { at: state.ai.at, note: state.ai.note, picks: Object.entries(state.ai.why).map(([s, why]) => ({ name: name(s), why })) },
        calls: (state.calls || []).filter((c) => !c.dropped).map(({ symbol, ...c }) => ({ ...c, name: name(symbol) })).reverse(),
    };
}

function coinData() {
    const state = coin.load();
    if (!state) return null;
    return {
        began: state.began,
        last: state.last,
        players: rank(Object.entries(state.players).map(([key, p]) => ({
            key, name: coin.PLAYERS[key].name, color: color(coin.PLAYERS, key), value: p.money, gain: p.money / p.start - 1, mdd: p.mdd || 0,
            trades: p.trades, wins: p.wins, size: p.qty ? (p.qty * p.last) / p.money : 0,
        }))),
        history: state.history || [],
        seen: state.seen.at(-1) || null,
    };
}

module.exports = { data: () => ({ start: coin.START, stock: stockData(), coin: coinData() }) };
