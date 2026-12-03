import type { CommandExecutionContext } from '../commands/context.js';

interface TicTacToeState {
  board: string[];
  finished: boolean;
}

interface AkinatorState {
  candidates: Array<{
    name: string;
    anime: boolean;
    superpower: boolean;
    human: boolean;
    musicOrSport: boolean;
  }>;
  step: number;
}

interface SambungKataState {
  currentWord: string;
  usedWords: string[];
  score: number;
}

interface UlarTanggaState {
  positions: Record<string, number>;
  startedAt: number;
}

interface UnoCard {
  color: 'Merah' | 'Biru' | 'Hijau' | 'Kuning';
  value: string;
}

interface UnoState {
  hand: UnoCard[];
  botHandCount: number;
  top: UnoCard;
}

interface UndercoverState {
  phase: 'LOBBY' | 'PLAYING';
  players: string[];
  undercoverPhone: string;
  civilianWord: string;
  undercoverWord: string;
  clues: Record<string, string>;
}

interface WerewolfState {
  phase: 'LOBBY' | 'NIGHT' | 'DAY';
  players: string[];
  roles: Record<string, 'WEREWOLF' | 'SEER' | 'VILLAGER'>;
  alive: string[];
}

const AKINATOR_BANK: AkinatorState['candidates'] = [
  { name: 'Naruto Uzumaki', anime: true, superpower: true, human: true, musicOrSport: false },
  { name: 'Satoru Gojo', anime: true, superpower: true, human: true, musicOrSport: false },
  { name: 'Pikachu', anime: true, superpower: true, human: false, musicOrSport: false },
  { name: 'Doraemon', anime: true, superpower: false, human: false, musicOrSport: false },
  { name: 'Lionel Messi', anime: false, superpower: false, human: true, musicOrSport: true },
  { name: 'Taylor Swift', anime: false, superpower: false, human: true, musicOrSport: true },
  { name: 'Elon Musk', anime: false, superpower: false, human: true, musicOrSport: false },
  { name: 'Iron Man', anime: false, superpower: true, human: true, musicOrSport: false },
];

const AKINATOR_QUESTIONS: Array<{
  key: keyof AkinatorState['candidates'][number];
  q: string;
}> = [
  { key: 'anime', q: 'Apakah tokoh ini berasal dari dunia *Anime / Kartun*?' },
  { key: 'superpower', q: 'Apakah tokoh ini punya *kekuatan super / jurus tempur*?' },
  { key: 'human', q: 'Apakah tokoh ini berbentuk *manusia*?' },
  { key: 'musicOrSport', q: 'Apakah tokoh ini terkenal di dunia *olahraga atau musik*?' },
];

const KBBI_WORDS = [
  'api', 'ikan', 'nanas', 'sapu', 'ular', 'rumah', 'hujan', 'naga', 'awan', 'niaga',
  'angin', 'nada', 'apel', 'lampu', 'udara', 'alam', 'mata', 'akar', 'roti', 'ilmu',
  'elang', 'gajah', 'harimau', 'ubur', 'rantai', 'istana', 'ombak', 'kucing', 'gitar', 'rasa',
];

const LADDERS: Record<number, number> = { 4: 25, 13: 46, 42: 63, 50: 69, 74: 92 };
const SNAKES: Record<number, number> = { 27: 5, 40: 3, 54: 31, 66: 45, 89: 53, 99: 41 };

const UNO_COLORS: UnoCard['color'][] = ['Merah', 'Biru', 'Hijau', 'Kuning'];
const UNO_VALUES = ['1', '2', '3', '4', '5', '6', '7', '8', '9', 'Skip', '+2'];

function randomUnoCard(): UnoCard {
  return {
    color: UNO_COLORS[Math.floor(Math.random() * UNO_COLORS.length)]!,
    value: UNO_VALUES[Math.floor(Math.random() * UNO_VALUES.length)]!,
  };
}

function formatTttBoard(board: string[]): string {
  const numEmoji = ['1️⃣', '2️⃣', '3️⃣', '4️⃣', '5️⃣', '6️⃣', '7️⃣', '8️⃣', '9️⃣'];
  const cell = (idx: number) =>
    board[idx] === 'X' ? '❌' : board[idx] === 'O' ? '⭕' : numEmoji[idx]!;
  return [
    `${cell(0)}${cell(1)}${cell(2)}`,
    `${cell(3)}${cell(4)}${cell(5)}`,
    `${cell(6)}${cell(7)}${cell(8)}`,
  ].join('\n');
}

function checkTttWinner(board: string[]): 'X' | 'O' | 'DRAW' | null {
  const lines = [
    [0, 1, 2],
    [3, 4, 5],
    [6, 7, 8],
    [0, 3, 6],
    [1, 4, 7],
    [2, 5, 8],
    [0, 4, 8],
    [2, 4, 6],
  ];
  for (const [a, b, c] of lines) {
    if (board[a!] && board[a!] === board[b!] && board[a!] === board[c!]) {
      return board[a!] === 'X' ? 'X' : 'O';
    }
  }
  if (board.every((cell) => cell === 'X' || cell === 'O')) return 'DRAW';
  return null;
}

const tttSessions = new Map<string, TicTacToeState>();
const akiSessions = new Map<string, AkinatorState>();
const skSessions = new Map<string, SambungKataState>();
const utSessions = new Map<string, UlarTanggaState>();
const unoSessions = new Map<string, UnoState>();
const ucSessions = new Map<string, UndercoverState>();
const wwSessions = new Map<string, WerewolfState>();

export async function handleMaxInteractiveGame(
  ctx: CommandExecutionContext,
): Promise<string | null> {
  const { command, args, adapter, senderPhone, store, user, config } = ctx;
  const name = command.name;
  const prefix = config.prefix;
  const key = ctx.replyJid ?? senderPhone;

  // 1. Suit (Batu Gunting Kertas)
  if (name === 'suit') {
    const pick = (args[0] || '').toLowerCase();
    const map: Record<string, string> = {
      batu: 'batu',
      rock: 'batu',
      gunting: 'gunting',
      scissors: 'gunting',
      kertas: 'kertas',
      paper: 'kertas',
    };
    const playerChoice = map[pick];
    if (!playerChoice) {
      const msg = `✊✌️✋ Gunakan: *${prefix}suit <batu|gunting|kertas>*`;
      await adapter.sendText(senderPhone, msg);
      return msg;
    }
    const choices = ['batu', 'gunting', 'kertas'] as const;
    const botChoice = choices[Math.floor(Math.random() * 3)]!;
    const playerWins =
      (playerChoice === 'batu' && botChoice === 'gunting') ||
      (playerChoice === 'gunting' && botChoice === 'kertas') ||
      (playerChoice === 'kertas' && botChoice === 'batu');

    if (playerWins) {
      await store.updateUser(user.phone, { pointsDelta: 120, expDelta: 30 });
    }
    const statusText =
      playerChoice === botChoice
        ? '🤝 *SERI!*'
        : playerWins
          ? '🏆 *KAMU MENANG!* (+120 Points, +30 EXP)'
          : '😅 *Bot Menang!* Coba lagi.';
    const msg = `✊✌️✋ Kamu: *${playerChoice}* vs Bot: *${botChoice}*\n${statusText}`;
    await adapter.sendText(senderPhone, msg);
    return msg;
  }

  // 2. TicTacToe
  if (name === 'tictactoe') {
    const arg = (args[0] || '').toLowerCase();
    let state = tttSessions.get(key);
    if (!state || state.finished || arg === 'reset' || arg === 'new') {
      state = { board: ['', '', '', '', '', '', '', '', ''], finished: false };
      tttSessions.set(key, state);
      if (!arg || arg === 'reset' || arg === 'new') {
        const msg = `⭕❌ *TicTacToe Dimulai!*\nKamu bermain sebagai ❌.\n\n${formatTttBoard(state.board)}\n\nPilih kotak 1–9: *${prefix}ttt <angka>*`;
        await adapter.sendText(senderPhone, msg);
        return msg;
      }
    }

    const pos = Number.parseInt(arg, 10) - 1;
    if (Number.isNaN(pos) || pos < 0 || pos > 8 || state.board[pos]) {
      const msg = `❌ Posisi tidak valid atau sudah terisi.\n\n${formatTttBoard(state.board)}\nPilih angka kosong: *${prefix}ttt 1..9*`;
      await adapter.sendText(senderPhone, msg);
      return msg;
    }

    state.board[pos] = 'X';
    let winner = checkTttWinner(state.board);
    if (!winner) {
      const openIdx = state.board
        .map((v, i) => (v === '' ? i : -1))
        .filter((i) => i >= 0);
      if (openIdx.length > 0) {
        const botPos = openIdx[Math.floor(Math.random() * openIdx.length)]!;
        state.board[botPos] = 'O';
        winner = checkTttWinner(state.board);
      }
    }

    let footer = `Giliranmu (❌): ketik *${prefix}ttt <1-9>*`;
    if (winner === 'X') {
      state.finished = true;
      await store.updateUser(user.phone, { pointsDelta: 250, expDelta: 60 });
      footer = '🏆 *KAMU MENANG!* (+250 Points, +60 EXP)';
    } else if (winner === 'O') {
      state.finished = true;
      footer = '🤖 *Bot (⭕) Menang!* Ketik *!ttt* untuk tanding ulang.';
    } else if (winner === 'DRAW') {
      state.finished = true;
      await store.updateUser(user.phone, { pointsDelta: 60, expDelta: 15 });
      footer = '🤝 *SERI!* (+60 Points)';
    }
    const msg = `⭕❌ *TicTacToe*\n\n${formatTttBoard(state.board)}\n\n${footer}`;
    await adapter.sendText(senderPhone, msg);
    return msg;
  }

  // 3. Akinator
  if (name === 'akinator') {
    const ans = (args[0] || '').toLowerCase();
    let state = akiSessions.get(senderPhone);
    if (!state || !ans || ans === 'reset' || ans === 'mulai') {
      state = { candidates: [...AKINATOR_BANK], step: 0 };
      akiSessions.set(senderPhone, state);
      const firstQ = AKINATOR_QUESTIONS[0]!;
      const msg = `🧞 *AKINATOR SPY*\nPikirkan satu tokoh terkenal...\n1️⃣ ${firstQ.q}\n\nJawab: *${prefix}aki ya* atau *${prefix}aki tidak*`;
      await adapter.sendText(senderPhone, msg);
      return msg;
    }

    const currQ = AKINATOR_QUESTIONS[state.step];
    if (currQ && (ans === 'ya' || ans === 'yes' || ans === 'tidak' || ans === 'no')) {
      const want = ans === 'ya' || ans === 'yes';
      const narrowed = state.candidates.filter((c) => Boolean(c[currQ.key]) === want);
      if (narrowed.length > 0) {
        state.candidates = narrowed;
      }
      state.step += 1;
    }

    if (state.candidates.length === 1 || state.step >= AKINATOR_QUESTIONS.length) {
      const guess = state.candidates[0]!;
      akiSessions.delete(senderPhone);
      await store.updateUser(user.phone, { pointsDelta: 150, expDelta: 40 });
      const msg = `🧞 *Tebakan Akinator:* Tokoh yang kamu pikirkan pasti **${guess.name}**! 🎉\n(+150 Points, +40 EXP • Ketik *${prefix}aki* untuk main lagi)`;
      await adapter.sendText(senderPhone, msg);
      return msg;
    }

    const nextQ = AKINATOR_QUESTIONS[state.step]!;
    const msg = `🧞 Pertanyaan #${state.step + 1}: ${nextQ.q}\nJawab: *${prefix}aki ya* atau *${prefix}aki tidak*`;
    await adapter.sendText(senderPhone, msg);
    return msg;
  }

  // 4. Sambung Kata
  if (name === 'sambungkata') {
    const word = (args[0] || '').toLowerCase().replace(/[^a-z]/g, '');
    let state = skSessions.get(key);
    if (!state || !word || word === 'reset') {
      const starter = KBBI_WORDS[Math.floor(Math.random() * KBBI_WORDS.length)]!;
      state = { currentWord: starter, usedWords: [starter], score: 0 };
      skSessions.set(key, state);
      const msg = `🔤 *Sambung Kata KBBI Dimulai!*\nKata pertama: *${starter.toUpperCase()}*\nSambung dari huruf *${starter.slice(-1).toUpperCase()}*: ketik *${prefix}sk <kata>*`;
      await adapter.sendText(senderPhone, msg);
      return msg;
    }

    const neededChar = state.currentWord.slice(-1);
    if (word.length < 3) {
      const msg = '⚠️ Minimal 3 huruf untuk menyambung kata!';
      await adapter.sendText(senderPhone, msg);
      return msg;
    }
    if (word[0] !== neededChar) {
      const msg = `❌ Kata *${word.toUpperCase()}* harus diawali huruf *${neededChar.toUpperCase()}*!`;
      await adapter.sendText(senderPhone, msg);
      return msg;
    }
    if (state.usedWords.includes(word)) {
      const msg = `⚠️ Kata *${word.toUpperCase()}* sudah dipakai pada ronde ini.`;
      await adapter.sendText(senderPhone, msg);
      return msg;
    }

    state.usedWords.push(word);
    state.score += 40;
    await store.updateUser(user.phone, { pointsDelta: 40, expDelta: 15 });

    const playerLastChar = word.slice(-1);
    const botReply =
      KBBI_WORDS.find((w) => w[0] === playerLastChar && !state.usedWords.includes(w)) ??
      `${playerLastChar}mbar`;
    state.usedWords.push(botReply);
    state.currentWord = botReply;

    const msg = `✅ *${word.toUpperCase()}* (+40 pts) -> Bot balas: *${botReply.toUpperCase()}*\nGiliranmu dari huruf *${botReply.slice(-1).toUpperCase()}*! (Skor sesi: ${state.score})`;
    await adapter.sendText(senderPhone, msg);
    return msg;
  }

  // 5. Ular Tangga
  if (name === 'ulartangga') {
    const sub = (args[0] || '').toLowerCase();
    let state = utSessions.get(key);
    if (!state || sub === 'reset') {
      state = { positions: { [senderPhone]: 1 }, startedAt: Date.now() };
      utSessions.set(key, state);
      if (sub === 'reset' || !sub) {
        const msg = `🎲🐍 *Ular Tangga Dimulai!*\nPosisi *${user.pushName}*: Kotak 1/100.\nLempar dadu: *${prefix}ut roll*`;
        await adapter.sendText(senderPhone, msg);
        return msg;
      }
    }

    if (state.positions[senderPhone] === undefined) {
      state.positions[senderPhone] = 1;
    }

    const dice = 1 + Math.floor(Math.random() * 6);
    let nextPos = state.positions[senderPhone]! + dice;
    if (nextPos > 100) nextPos = 100 - (nextPos - 100);
    let eventNote = '';
    if (LADDERS[nextPos]) {
      eventNote = ` 🪜 *Naik Tangga* ke ${LADDERS[nextPos]}!`;
      nextPos = LADDERS[nextPos]!;
    } else if (SNAKES[nextPos]) {
      eventNote = ` 🐍 *Kena Ular* turun ke ${SNAKES[nextPos]}!`;
      nextPos = SNAKES[nextPos]!;
    }
    state.positions[senderPhone] = nextPos;

    if (nextPos === 100) {
      utSessions.delete(key);
      await store.updateUser(user.phone, { pointsDelta: 400, expDelta: 100 });
      const msg = `🎲 Dadu: *${dice}* -> Kotak *100*!\n🏆 *SELAMAT ${user.pushName.toUpperCase()} MENANG ULAR TANGGA!* (+400 Points, +100 EXP)`;
      await adapter.sendText(senderPhone, msg);
      return msg;
    }

    const boardLines = Object.entries(state.positions)
      .map(([p, pos]) => `• ${p === senderPhone ? user.pushName : p}: Kotak *${pos}/100*`)
      .join('\n');
    const msg = `🎲 Dadu: *${dice}*${eventNote}\nPosisi kamu sekarang: *${nextPos}/100*\n\n${boardLines}\nLanjut: *${prefix}ut roll*`;
    await adapter.sendText(senderPhone, msg);
    return msg;
  }

  // 6. UNO
  if (name === 'uno') {
    const sub = (args[0] || '').toLowerCase();
    let state = unoSessions.get(senderPhone);
    if (!state || !sub || sub === 'reset' || sub === 'start') {
      state = {
        hand: Array.from({ length: 6 }, () => randomUnoCard()),
        botHandCount: 6,
        top: randomUnoCard(),
      };
      unoSessions.set(senderPhone, state);
      const list = state.hand.map((c, i) => `${i + 1}. [${c.color} ${c.value}]`).join(' | ');
      const msg = `🃏 *UNO Dimulai!*\nKartu Atas: *[${state.top.color} ${state.top.value}]*\nKartumu:\n${list}\n\nMainkan: *${prefix}uno play <no>* atau *${prefix}uno draw*`;
      await adapter.sendText(senderPhone, msg);
      return msg;
    }

    if (sub === 'draw') {
      const drawn = randomUnoCard();
      state.hand.push(drawn);
      const msg = `🃏 Kamu mengambil kartu *[${drawn.color} ${drawn.value}]* (Total kartu: ${state.hand.length}).`;
      await adapter.sendText(senderPhone, msg);
      return msg;
    }

    if (sub === 'play') {
      const idx = (Number.parseInt(args[1] || '0', 10) || 0) - 1;
      const chosen = state.hand[idx];
      if (!chosen) {
        const msg = `Nomor kartu tidak valid. Pilih 1..${state.hand.length}.`;
        await adapter.sendText(senderPhone, msg);
        return msg;
      }
      if (chosen.color !== state.top.color && chosen.value !== state.top.value) {
        const msg = `⚠️ Kartu *[${chosen.color} ${chosen.value}]* tidak cocok dengan *[${state.top.color} ${state.top.value}]*!`;
        await adapter.sendText(senderPhone, msg);
        return msg;
      }
      state.hand.splice(idx, 1);
      state.top = chosen;
      if (state.hand.length === 0) {
        unoSessions.delete(senderPhone);
        await store.updateUser(user.phone, { pointsDelta: 350, expDelta: 80 });
        const msg = '🏆 *UNO!! KAMU MENANG!* Kartu habis! (+350 Points, +80 EXP)';
        await adapter.sendText(senderPhone, msg);
        return msg;
      }
      const list = state.hand.map((c, i) => `${i + 1}. [${c.color} ${c.value}]`).join(' | ');
      const msg = `🃏 Dimainkan: *[${chosen.color} ${chosen.value}]*!\nSisa kartumu (${state.hand.length}):\n${list}`;
      await adapter.sendText(senderPhone, msg);
      return msg;
    }

    const list = state.hand.map((c, i) => `${i + 1}. [${c.color} ${c.value}]`).join(' | ');
    const msg = `🃏 Kartu Atas: *[${state.top.color} ${state.top.value}]*\nKartumu: ${list}`;
    await adapter.sendText(senderPhone, msg);
    return msg;
  }

  // 7. Undercover
  if (name === 'undercover') {
    const sub = (args[0] || '').toLowerCase();
    let state = ucSessions.get(key);
    if (!state || sub === 'reset') {
      state = {
        phase: 'LOBBY',
        players: [senderPhone],
        undercoverPhone: senderPhone,
        civilianWord: 'Kopi',
        undercoverWord: 'Teh',
        clues: {},
      };
      ucSessions.set(key, state);
      if (sub !== 'start' && sub !== 'join') {
        const msg = `🕵️ *Undercover Lobby*\nPemain: ${state.players.length} (Kamu bergabung)\nKetik *${prefix}uc join*, *${prefix}uc start*, *${prefix}uc clue <kata>*, atau *${prefix}uc vote <nomor>*`;
        await adapter.sendText(senderPhone, msg);
        return msg;
      }
    }
    if (sub === 'join') {
      if (!state.players.includes(senderPhone)) state.players.push(senderPhone);
      const msg = `✅ *${user.pushName}* bergabung ke Undercover (${state.players.length} pemain).`;
      await adapter.sendText(senderPhone, msg);
      return msg;
    }
    if (sub === 'start') {
      const pairs: Array<[string, string]> = [
        ['Kopi', 'Teh'],
        ['Laptop', 'Tablet'],
        ['Gitar', 'Biola'],
        ['Matahari', 'Bulan'],
      ];
      const [cw, uw] = pairs[Math.floor(Math.random() * pairs.length)]!;
      state.phase = 'PLAYING';
      state.civilianWord = cw;
      state.undercoverWord = uw;
      state.undercoverPhone = state.players[Math.floor(Math.random() * state.players.length)]!;
      for (const p of state.players) {
        const w = p === state.undercoverPhone ? uw : cw;
        await adapter.sendText(p, `🕵️ Kata Rahasia Undercover kamu: *${w}*`);
      }
      const msg = `🕵️ *Permainan Undercover Dimulai!* (${state.players.length} pemain)\nKirim petunjuk satu kata via *${prefix}uc clue <kata>*, lalu *${prefix}uc vote <nomor>*.`;
      await adapter.sendText(senderPhone, msg);
      return msg;
    }
    if (sub === 'clue') {
      state.clues[senderPhone] = args.slice(1).join(' ') || 'Rahasia';
      const msg = `🗣️ Clue dari *${user.pushName}*: "${state.clues[senderPhone]}"`;
      await adapter.sendText(senderPhone, msg);
      return msg;
    }
    if (sub === 'vote') {
      const voted = (args[1] || '').replace(/\D/g, '');
      const caught = voted && state.undercoverPhone.includes(voted);
      ucSessions.delete(key);
      if (caught) await store.updateUser(user.phone, { pointsDelta: 300, expDelta: 75 });
      const msg = caught
        ? `🎉 *TEPAT!* ${state.undercoverPhone} adalah Undercover (kata: ${state.undercoverWord})! +300 Points!`
        : `😈 *Meleset!* Undercover sebenarnya adalah ${state.undercoverPhone} (${state.undercoverWord} vs ${state.civilianWord}).`;
      await adapter.sendText(senderPhone, msg);
      return msg;
    }
    const msg = `🕵️ Status Undercover: ${state.phase} (${state.players.length} pemain)`;
    await adapter.sendText(senderPhone, msg);
    return msg;
  }

  // 8. Werewolf
  if (name === 'werewolf') {
    const sub = (args[0] || '').toLowerCase();
    let state = wwSessions.get(key);
    if (!state || sub === 'reset') {
      state = {
        phase: 'LOBBY',
        players: [senderPhone],
        roles: {},
        alive: [senderPhone],
      };
      wwSessions.set(key, state);
      if (sub !== 'start' && sub !== 'join') {
        const msg = `🐺 *Werewolf Lobby*\nPemain: ${state.players.length}\nKetik *${prefix}ww join*, *${prefix}ww start*, atau *${prefix}ww vote <nomor>*`;
        await adapter.sendText(senderPhone, msg);
        return msg;
      }
    }
    if (sub === 'join') {
      if (!state.players.includes(senderPhone)) {
        state.players.push(senderPhone);
        state.alive.push(senderPhone);
      }
      const msg = `🐺 *${user.pushName}* ikut masuk desa (${state.players.length} pemain).`;
      await adapter.sendText(senderPhone, msg);
      return msg;
    }
    if (sub === 'start') {
      state.phase = 'NIGHT';
      state.alive = [...state.players];
      const shuffled = [...state.players].sort(() => Math.random() - 0.5);
      shuffled.forEach((p, idx) => {
        state!.roles[p] = idx === 0 ? 'WEREWOLF' : idx === 1 ? 'SEER' : 'VILLAGER';
      });
      for (const p of state.players) {
        await adapter.sendText(p, `🐺 Peran Werewolf kamu adalah: *${state.roles[p]}*!`);
      }
      const msg = `🌙 *Malam Pertama Werewolf Tiba!* (${state.players.length} warga)\nVoting pagi bisa langsung lewat *${prefix}ww vote <nomor>* atau *${prefix}ww check <nomor>*.`;
      await adapter.sendText(senderPhone, msg);
      return msg;
    }
    if (sub === 'check' && state.roles[senderPhone] === 'SEER') {
      const target = (args[1] || '').replace(/\D/g, '');
      const role = state.roles[target] ?? 'VILLAGER';
      const msg = `🔮 Terawangan Seer untuk ${target}: *${role}*`;
      await adapter.sendText(senderPhone, msg);
      return msg;
    }
    if (sub === 'vote') {
      const target = (args[1] || '').replace(/\D/g, '');
      const isWolf = state.roles[target] === 'WEREWOLF';
      wwSessions.delete(key);
      if (isWolf) await store.updateUser(user.phone, { pointsDelta: 350, expDelta: 90 });
      const wolves = Object.entries(state.roles)
        .filter(([, r]) => r === 'WEREWOLF')
        .map(([p]) => p);
      const msg = isWolf
        ? `☀️ *WEREWOLF TERTANGKAP!* ${target} berhasil dieksekusi warga (+350 Points, +90 EXP)!`
        : `🌕 Warga salah mengeksekusi! Werewolf asli adalah: ${wolves.join(', ') || 'AI Bot'}.`;
      await adapter.sendText(senderPhone, msg);
      return msg;
    }
    const msg = `🐺 Status Werewolf: ${state.phase} (${state.alive.length} hidup)`;
    await adapter.sendText(senderPhone, msg);
    return msg;
  }

  return null;
}
