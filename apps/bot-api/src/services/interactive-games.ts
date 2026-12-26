import type { CommandExecutionContext } from '../commands/context.js';
import { formatNumber, spyCard, spyUsageError } from '../core/formatter.js';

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
  const prefix = ctx.prefix || config.prefix;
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
      const msg = spyUsageError({
        command: 'suit',
        prefix,
        reason: 'Pilihan suit belum ditentukan (batu, gunting, atau kertas).',
        usage: `${prefix}suit <batu|gunting|kertas>`,
        examples: [`${prefix}suit batu`, `${prefix}suit gunting`],
      });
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
    const badge = playerChoice === botChoice ? 'SERI' : playerWins ? 'MENANG' : 'KALAH';
    const msg = spyCard({
      title: 'SUIT JEPANG',
      badge,
      sections: [
        {
          lines: [
            `• Kamu: *${playerChoice}* vs Bot: *${botChoice}*`,
            `• Hasil: ${playerChoice === botChoice ? 'Seri!' : playerWins ? '*+120 Points* & *+30 EXP*' : 'Belum beruntung, coba lagi!'}`,
          ],
        },
      ],
      footer: `Ketik ${prefix}suit kertas untuk tanding ronde berikutnya.`,
    });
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
        const msg = spyCard({
          title: 'TICTACTOE DIMULAI',
          badge: 'SIMBOL ❌',
          sections: [
            {
              lines: [formatTttBoard(state.board)],
            },
          ],
          footer: `Pilih kotak 1–9 dengan ${prefix}ttt <angka>.`,
        });
        await adapter.sendText(senderPhone, msg);
        return msg;
      }
    }

    const pos = Number.parseInt(arg, 10) - 1;
    if (Number.isNaN(pos) || pos < 0 || pos > 8 || state.board[pos]) {
      const msg = spyCard({
        title: 'POSISI TIDAK VALID',
        badge: 'TICTACTOE',
        sections: [
          {
            lines: [
              'Kotak sudah terisi atau berada di luar rentang 1–9.',
              formatTttBoard(state.board),
            ],
          },
        ],
        footer: `Pilih angka kotak kosong via ${prefix}ttt 1..9.`,
      });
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

    let badge = 'GILIRANMU';
    let statusLine = `• Giliran: ❌ (ketik \`${prefix}ttt <1-9>\`)`;
    let footer = `Pilih kotak berikutnya dengan ${prefix}ttt <angka>.`;
    if (winner === 'X') {
      state.finished = true;
      await store.updateUser(user.phone, { pointsDelta: 250, expDelta: 60 });
      badge = 'MENANG';
      statusLine = '• Hasil: *KAMU MENANG!* (+250 Points, +60 EXP)';
      footer = `Ketik ${prefix}ttt untuk memulai pertandingan baru.`;
    } else if (winner === 'O') {
      state.finished = true;
      badge = 'BOT MENANG';
      statusLine = '• Hasil: *Bot (⭕) Menang!*';
      footer = `Ketik ${prefix}ttt untuk tanding ulang.`;
    } else if (winner === 'DRAW') {
      state.finished = true;
      await store.updateUser(user.phone, { pointsDelta: 60, expDelta: 15 });
      badge = 'SERI';
      statusLine = '• Hasil: *Seri!* (+60 Points, +15 EXP)';
      footer = `Ketik ${prefix}ttt untuk ronde penentuan.`;
    }
    const msg = spyCard({
      title: 'TICTACTOE',
      badge,
      sections: [
        { lines: [formatTttBoard(state.board)] },
        { lines: [statusLine] },
      ],
      footer,
    });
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
      const msg = spyCard({
        title: 'AKINATOR SPY',
        badge: 'PERTANYAAN #1',
        sections: [
          {
            lines: [
              'Pikirkan satu tokoh terkenal...',
              `1. ${firstQ.q}`,
            ],
          },
        ],
        footer: `Jawab dengan ${prefix}aki ya atau ${prefix}aki tidak.`,
      });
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
      const msg = spyCard({
        title: 'TEBAKAN AKINATOR',
        badge: 'SELESAI',
        sections: [
          {
            lines: [
              `Tokoh yang kamu pikirkan pasti *${guess.name}*!`,
              '• Hadiah Sesi: *+150 Points* & *+40 EXP*',
            ],
          },
        ],
        footer: `Ketik ${prefix}aki untuk bermain lagi.`,
      });
      await adapter.sendText(senderPhone, msg);
      return msg;
    }

    const nextQ = AKINATOR_QUESTIONS[state.step]!;
    const msg = spyCard({
      title: 'AKINATOR SPY',
      badge: `Pertanyaan #${state.step + 1}`,
      sections: [
        {
          lines: [`Pertanyaan #${state.step + 1}: ${nextQ.q}`],
        },
      ],
      footer: `Jawab dengan ${prefix}aki ya atau ${prefix}aki tidak.`,
    });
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
      const msg = spyCard({
        title: 'Sambung Kata KBBI',
        badge: 'MULAI',
        sections: [
          {
            lines: [
              `• Kata Pembuka: *${starter.toUpperCase()}*`,
              `• Lanjutkan Dari Huruf: *${starter.slice(-1).toUpperCase()}*`,
            ],
          },
        ],
        footer: `Ketik ${prefix}sk <kata> untuk melanjutkan rantai kata.`,
      });
      await adapter.sendText(senderPhone, msg);
      return msg;
    }

    const neededChar = state.currentWord.slice(-1);
    if (word.length < 3) {
      const msg = spyUsageError({
        command: 'sk',
        prefix,
        reason: 'Panjang kata minimal 3 huruf agar valid dalam rantai Sambung Kata.',
        usage: `${prefix}sk <kata_kbbi>`,
        examples: [`${prefix}sk ${neededChar}kan`, `${prefix}sk ${neededChar}wan`],
      });
      await adapter.sendText(senderPhone, msg);
      return msg;
    }
    if (word[0] !== neededChar) {
      const msg = spyCard({
        title: 'AWALAN TIDAK COCOK',
        badge: `HURUF ${neededChar.toUpperCase()}`,
        sections: [
          {
            lines: [
              `Kata *${word.toUpperCase()}* harus diawali huruf *${neededChar.toUpperCase()}*.`,
            ],
          },
        ],
        footer: `Coba kata lain yang berawalan ${neededChar.toUpperCase()} via ${prefix}sk <kata>.`,
      });
      await adapter.sendText(senderPhone, msg);
      return msg;
    }
    if (state.usedWords.includes(word)) {
      const msg = spyCard({
        title: 'KATA SUDAH DIPAKAI',
        badge: word.toUpperCase(),
        sections: [{ lines: [`Kata *${word.toUpperCase()}* sudah muncul di ronde ini.`] }],
        footer: `Cari kata lain dari huruf ${neededChar.toUpperCase()} via ${prefix}sk <kata>.`,
      });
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

    const msg = spyCard({
      title: 'Sambung Kata KBBI',
      badge: `SKOR ${formatNumber(state.score)}`,
      sections: [
        {
          lines: [
            `• Katamu: *${word.toUpperCase()}* (+40 Points)`,
            `• Balasan Bot: *${botReply.toUpperCase()}*`,
            `• Huruf Berikutnya: *${botReply.slice(-1).toUpperCase()}*`,
          ],
        },
      ],
      footer: `Ketik ${prefix}sk <kata> dimulai dari huruf ${botReply.slice(-1).toUpperCase()}.`,
    });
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
        const msg = spyCard({
          title: 'ULAR TANGGA',
          badge: 'KOTAK 1/100',
          sections: [
            {
              lines: [
                `• Pemain: *${user.pushName}*`,
                '• Posisi Awal: Kotak *1/100*',
              ],
            },
          ],
          footer: `Lempar dadu pertama dengan ${prefix}ut roll.`,
        });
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
    let eventNote = 'Jalan normal';
    if (LADDERS[nextPos]) {
      eventNote = `Naik tangga ke kotak *${LADDERS[nextPos]}*`;
      nextPos = LADDERS[nextPos]!;
    } else if (SNAKES[nextPos]) {
      eventNote = `Kena ular turun ke kotak *${SNAKES[nextPos]}*`;
      nextPos = SNAKES[nextPos]!;
    }
    state.positions[senderPhone] = nextPos;

    if (nextPos === 100) {
      utSessions.delete(key);
      await store.updateUser(user.phone, { pointsDelta: 400, expDelta: 100 });
      const msg = spyCard({
        title: 'PEMENANG ULAR TANGGA',
        badge: 'KOTAK 100',
        sections: [
          {
            lines: [
              `• Dadu: *${dice}* -> Kotak *100*`,
              `• Juara: *${user.pushName.toUpperCase()}*`,
              '• Hadiah: *+400 Points* & *+100 EXP*',
            ],
          },
        ],
        footer: `Ketik ${prefix}ut roll untuk memulai papan permainan baru.`,
      });
      await adapter.sendText(senderPhone, msg);
      return msg;
    }

    const boardLines = Object.entries(state.positions).map(
      ([p, pos]) => `• ${p === senderPhone ? user.pushName : p}: Kotak *${pos}/100*`,
    );
    const msg = spyCard({
      title: 'ULAR TANGGA',
      badge: `KOTAK ${nextPos}/100`,
      sections: [
        {
          lines: [
            `• Dadu: *${dice}*`,
            `• Kejadian: ${eventNote}`,
          ],
        },
        {
          heading: 'Posisi Pemain',
          lines: boardLines,
        },
      ],
      footer: `Ketik ${prefix}ut roll untuk giliran selanjutnya.`,
    });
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
      const msg = spyCard({
        title: 'UNO SPY STUDIO',
        badge: 'MULAI',
        sections: [
          {
            lines: [
              `• Kartu Atas: *[${state.top.color} ${state.top.value}]*`,
              `• Kartumu (${state.hand.length}): ${list}`,
            ],
          },
        ],
        footer: `Ketik ${prefix}uno play <no> untuk bermain atau ${prefix}uno draw untuk ambil kartu.`,
      });
      await adapter.sendText(senderPhone, msg);
      return msg;
    }

    if (sub === 'draw') {
      const drawn = randomUnoCard();
      state.hand.push(drawn);
      const msg = spyCard({
        title: 'AMBIL KARTU UNO',
        badge: `${state.hand.length} KARTU`,
        sections: [
          {
            lines: [
              `• Kartu Diambil: *[${drawn.color} ${drawn.value}]*`,
              `• Kartu Atas: *[${state.top.color} ${state.top.value}]*`,
            ],
          },
        ],
        footer: `Ketik ${prefix}uno play <no> jika sudah ada kartu yang cocok.`,
      });
      await adapter.sendText(senderPhone, msg);
      return msg;
    }

    if (sub === 'play') {
      const idx = (Number.parseInt(args[1] || '0', 10) || 0) - 1;
      const chosen = state.hand[idx];
      if (!chosen) {
        const msg = spyUsageError({
          command: 'uno',
          prefix,
          reason: `Nomor kartu di luar jangkauan tanganmu (pilih 1 sampai ${state.hand.length}).`,
          usage: `${prefix}uno play <nomor_kartu>`,
          examples: [`${prefix}uno play 1`, `${prefix}uno draw`],
        });
        await adapter.sendText(senderPhone, msg);
        return msg;
      }
      if (chosen.color !== state.top.color && chosen.value !== state.top.value) {
        const msg = spyCard({
          title: 'KARTU TIDAK COCOK',
          badge: `${state.top.color.toUpperCase()}`,
          sections: [
            {
              lines: [
                `• Kartu Dipilih: *[${chosen.color} ${chosen.value}]*`,
                `• Kartu Atas: *[${state.top.color} ${state.top.value}]*`,
              ],
            },
          ],
          footer: `Mainkan warna/angka yang sama atau ketik ${prefix}uno draw.`,
        });
        await adapter.sendText(senderPhone, msg);
        return msg;
      }
      state.hand.splice(idx, 1);
      state.top = chosen;
      if (state.hand.length === 0) {
        unoSessions.delete(senderPhone);
        await store.updateUser(user.phone, { pointsDelta: 350, expDelta: 80 });
        const msg = spyCard({
          title: 'UNO!! MENANG',
          badge: '+350 PTS',
          sections: [
            {
              lines: [
                'Semua kartumu habis!',
                '• Hadiah: *+350 Points* & *+80 EXP*',
              ],
            },
          ],
          footer: `Ketik ${prefix}uno untuk memulai ronde baru.`,
        });
        await adapter.sendText(senderPhone, msg);
        return msg;
      }
      const list = state.hand.map((c, i) => `${i + 1}. [${c.color} ${c.value}]`).join(' | ');
      const msg = spyCard({
        title: 'KARTU DIMAINKAN',
        badge: `${state.hand.length} SISA`,
        sections: [
          {
            lines: [
              `• Dimainkan: *[${chosen.color} ${chosen.value}]*`,
              `• Kartu Atas: *[${state.top.color} ${state.top.value}]*`,
              `• Sisa Kartumu (${state.hand.length}): ${list}`,
            ],
          },
        ],
        footer: `Ketik ${prefix}uno play <no> atau ${prefix}uno draw.`,
      });
      await adapter.sendText(senderPhone, msg);
      return msg;
    }

    const list = state.hand.map((c, i) => `${i + 1}. [${c.color} ${c.value}]`).join(' | ');
    const msg = spyCard({
      title: 'STATUS KARTU UNO',
      badge: `${state.hand.length} KARTU`,
      sections: [
        {
          lines: [
            `• Kartu Atas: *[${state.top.color} ${state.top.value}]*`,
            `• Kartumu: ${list}`,
          ],
        },
      ],
      footer: `Ketik ${prefix}uno play <no> untuk bermain.`,
    });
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
        const msg = spyCard({
          title: 'UNDERCOVER LOBBY',
          badge: `${state.players.length} PEMAIN`,
          sections: [
            {
              lines: [
                `• Pemain Masuk: *${state.players.length}*`,
                `• Bergabung: \`${prefix}uc join\``,
                `• Mulai Ronde: \`${prefix}uc start\``,
              ],
            },
          ],
          footer: `Setelah dimulai, kirim petunjuk lewat ${prefix}uc clue <kata>.`,
        });
        await adapter.sendText(senderPhone, msg);
        return msg;
      }
    }
    if (sub === 'join') {
      if (!state.players.includes(senderPhone)) state.players.push(senderPhone);
      const msg = spyCard({
        title: 'BERGABUNG UNDERCOVER',
        badge: `${state.players.length} PEMAIN`,
        sections: [{ lines: [`• Pemain Baru: *${user.pushName}*`] }],
        footer: `Mulai permainan ketika semua siap lewat ${prefix}uc start.`,
      });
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
        await adapter.sendText(
          p,
          spyCard({
            title: 'KATA RAHASIA UNDERCOVER',
            badge: 'PRIVAT',
            sections: [{ lines: [`• Kata Kamu: *${w}*`] }],
            footer: 'Jangan bocorkan katamu secara gamblang; beri clue aman!',
          }),
        );
      }
      const msg = spyCard({
        title: 'Undercover Dimulai',
        badge: `${state.players.length} PEMAIN`,
        sections: [
          {
            lines: [
              'Kata rahasia sudah dikirim ke DM masing-masing pemain.',
              `• Kirim Clue: \`${prefix}uc clue <kata>\``,
              `• Vote Tersangka: \`${prefix}uc vote <nomor>\``,
            ],
          },
        ],
        footer: `Waspadai penyusup yang memberi clue janggal.`,
      });
      await adapter.sendText(senderPhone, msg);
      return msg;
    }
    if (sub === 'clue') {
      state.clues[senderPhone] = args.slice(1).join(' ') || 'Rahasia';
      const msg = spyCard({
        title: 'CLUE UNDERCOVER',
        badge: user.pushName,
        sections: [{ lines: [`• Petunjuk: "${state.clues[senderPhone]}"`] }],
        footer: `Lanjut diskusi dan vote lewat ${prefix}uc vote <nomor>.`,
      });
      await adapter.sendText(senderPhone, msg);
      return msg;
    }
    if (sub === 'vote') {
      const voted = (args[1] || '').replace(/\D/g, '');
      const caught = voted && state.undercoverPhone.includes(voted);
      ucSessions.delete(key);
      if (caught) await store.updateUser(user.phone, { pointsDelta: 300, expDelta: 75 });
      const msg = spyCard({
        title: caught ? 'PENYUSUP TERTANGKAP' : 'VOTE MELESET',
        badge: caught ? '+300 PTS' : 'GAME OVER',
        sections: [
          {
            lines: [
              `• Undercover Asli: \`${state.undercoverPhone}\``,
              `• Kata Undercover: *${state.undercoverWord}* (Warga: *${state.civilianWord}*)`,
              caught ? '• Hadiah: *+300 Points* & *+75 EXP*' : null,
            ],
          },
        ],
        footer: `Ketik ${prefix}uc start untuk ronde baru.`,
      });
      await adapter.sendText(senderPhone, msg);
      return msg;
    }
    const msg = spyCard({
      title: 'STATUS UNDERCOVER',
      badge: state.phase,
      sections: [{ lines: [`• Total Pemain: *${state.players.length}*`] }],
      footer: `Ketik ${prefix}uc vote <nomor> untuk menentukan tersangka.`,
    });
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
        const msg = spyCard({
          title: 'WEREWOLF LOBBY',
          badge: `${state.players.length} WARGA`,
          sections: [
            {
              lines: [
                `• Pemain Masuk: *${state.players.length}*`,
                `• Ikut Bermain: \`${prefix}ww join\``,
                `• Mulai Malam Pertama: \`${prefix}ww start\``,
              ],
            },
          ],
          footer: `Saat permainan berjalan gunakan ${prefix}ww vote <nomor>.`,
        });
        await adapter.sendText(senderPhone, msg);
        return msg;
      }
    }
    if (sub === 'join') {
      if (!state.players.includes(senderPhone)) {
        state.players.push(senderPhone);
        state.alive.push(senderPhone);
      }
      const msg = spyCard({
        title: 'WARGA BARU BERGABUNG',
        badge: `${state.players.length} PEMAIN`,
        sections: [{ lines: [`• Pemain: *${user.pushName}* memasuki desa.`] }],
        footer: `Mulai permainan lewat ${prefix}ww start.`,
      });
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
        await adapter.sendText(
          p,
          spyCard({
            title: 'PERAN WEREWOLF',
            badge: state.roles[p]!,
            sections: [{ lines: [`• Peranmu Malam Ini: *${state.roles[p]}*`] }],
            footer: 'Rahasiakan peranmu hingga waktu voting siang tiba.',
          }),
        );
      }
      const msg = spyCard({
        title: 'Malam Pertama Werewolf Tiba',
        badge: `${state.players.length} WARGA`,
        sections: [
          {
            lines: [
              'Semua peran telah dikirim ke DM masing-masing.',
              `• Terawang Seer: \`${prefix}ww check <nomor>\``,
              `• Voting Eksekusi: \`${prefix}ww vote <nomor>\``,
            ],
          },
        ],
        footer: 'Diskusikan kecurigaan dan tangkap Werewolf sebelum warga habis.',
      });
      await adapter.sendText(senderPhone, msg);
      return msg;
    }
    if (sub === 'check' && state.roles[senderPhone] === 'SEER') {
      const target = (args[1] || '').replace(/\D/g, '');
      const role = state.roles[target] ?? 'VILLAGER';
      const msg = spyCard({
        title: 'TERAWANGAN SEER',
        badge: role,
        sections: [
          {
            lines: [
              `• Target: \`${target}\``,
              `• Hasil Terawangan: *${role}*`,
            ],
          },
        ],
        footer: 'Gunakan informasi ini secara strategis saat voting.',
      });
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
      const msg = spyCard({
        title: isWolf ? 'WEREWOLF TERTANGKAP' : 'EKSEKUSI MELESET',
        badge: isWolf ? '+350 PTS' : 'DESA TERANCAM',
        sections: [
          {
            lines: isWolf
              ? [
                  `• Target: \`${target}\``,
                  '• Hasil: *Werewolf Asli* berhasil dieksekusi warga!',
                  '• Hadiah: *+350 Points* & *+90 EXP*',
                ]
              : [
                  `• Target: \`${target || '-'}\` bukan Werewolf.`,
                  `• Werewolf Asli: ${wolves.join(', ') || 'AI Bot'}`,
                ],
          },
        ],
        footer: `Ketik ${prefix}ww start untuk ronde Werewolf berikutnya.`,
      });
      await adapter.sendText(senderPhone, msg);
      return msg;
    }
    const msg = spyCard({
      title: 'STATUS WEREWOLF',
      badge: state.phase,
      sections: [{ lines: [`• Warga Hidup: *${state.alive.length} pemain*`] }],
      footer: `Ketik ${prefix}ww vote <nomor> untuk menentukan tersangka.`,
    });
    await adapter.sendText(senderPhone, msg);
    return msg;
  }

  return null;
}
