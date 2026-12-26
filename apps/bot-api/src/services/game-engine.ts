import type { Redis } from 'ioredis';
import { formatNumber, spyCard } from '../core/formatter.js';
import { GAME_QUESTION_BANKS, type GameQuestion } from '../data/games/questions.js';
import type { ActiveGameState, BotStore } from '../store/types.js';

export function maskHint(answer: string, maskRatio = 0.6): string {
  const chars = Array.from(answer);
  const letterIndices = chars
    .map((ch, idx) => (/[a-zA-Z0-9]/.test(ch) ? idx : -1))
    .filter((idx) => idx >= 0);
  const toMaskCount = Math.max(1, Math.round(letterIndices.length * maskRatio));

  // Deterministic spread so roughly 60% of alphanumeric characters are masked
  const maskedSet = new Set<number>();
  for (let i = 0; i < letterIndices.length && maskedSet.size < toMaskCount; i++) {
    if (i % 5 !== 0) {
      maskedSet.add(letterIndices[i]!);
    }
  }
  for (let i = letterIndices.length - 1; i >= 0 && maskedSet.size < toMaskCount; i--) {
    maskedSet.add(letterIndices[i]!);
  }

  return chars.map((ch, idx) => (maskedSet.has(idx) ? '_' : ch)).join(' ');
}

function levenshtein(a: string, b: string): number {
  const m = a.length;
  const n = b.length;
  const dp: number[][] = Array.from({ length: m + 1 }, () => Array<number>(n + 1).fill(0));
  for (let i = 0; i <= m; i++) dp[i]![0] = i;
  for (let j = 0; j <= n; j++) dp[0]![j] = j;
  for (let i = 1; i <= m; i++) {
    for (let j = 1; j <= n; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      dp[i]![j] = Math.min(dp[i - 1]![j]! + 1, dp[i]![j - 1]! + 1, dp[i - 1]![j - 1]! + cost);
    }
  }
  return dp[m]![n]!;
}

export function isFuzzyMatch(guessRaw: string, targetRaw: string): boolean {
  const guess = guessRaw.trim().toLowerCase().replace(/\s+/g, ' ');
  const target = targetRaw.trim().toLowerCase().replace(/\s+/g, ' ');
  if (!guess) return false;
  if (guess === target) return true;
  if (target.length <= 3) return false;
  const maxDist = target.length >= 8 ? 2 : 1;
  return levenshtein(guess, target) <= maxDist;
}

export function generateMathQuestion(difficulty: string): GameQuestion {
  const level = difficulty.toLowerCase();
  if (level === 'hard') {
    const a = 12 + Math.floor(Math.random() * 25);
    const b = 8 + Math.floor(Math.random() * 19);
    const c = 5 + Math.floor(Math.random() * 30);
    return {
      gameType: 'math',
      question: `Hitung cepat (Hard): (${a} × ${b}) - ${c} = ?`,
      answer: String(a * b - c),
      rewardPoints: 320,
      rewardExp: 80,
    };
  }
  if (level === 'medium') {
    const a = 15 + Math.floor(Math.random() * 35);
    const b = 4 + Math.floor(Math.random() * 12);
    const c = 10 + Math.floor(Math.random() * 25);
    return {
      gameType: 'math',
      question: `Hitung cepat (Medium): ${a} × ${b} + ${c} = ?`,
      answer: String(a * b + c),
      rewardPoints: 220,
      rewardExp: 55,
    };
  }
  const a = 10 + Math.floor(Math.random() * 40);
  const b = 10 + Math.floor(Math.random() * 40);
  return {
    gameType: 'math',
    question: `Hitung cepat (Easy): ${a} + ${b} = ?`,
    answer: String(a + b),
    rewardPoints: 140,
    rewardExp: 35,
  };
}

export class GameEngine {
  private readonly store: BotStore;
  private readonly redis: Redis | null;

  constructor(store: BotStore, redis: Redis | null) {
    this.store = store;
    this.redis = redis;
  }

  private redisKey(phone: string): string {
    return `game:${phone}`;
  }

  async getSession(phone: string): Promise<ActiveGameState | null> {
    if (this.redis) {
      const raw = await this.redis.get(this.redisKey(phone));
      if (raw) {
        return JSON.parse(raw) as ActiveGameState;
      }
    }
    return this.store.getActiveGame(phone);
  }

  async startGame(phone: string, gameType: string, arg = ''): Promise<ActiveGameState> {
    let picked: GameQuestion;
    if (gameType === 'math') {
      picked = generateMathQuestion(arg || 'easy');
    } else {
      const pool = GAME_QUESTION_BANKS[gameType] ?? GAME_QUESTION_BANKS.tebakkata!;
      picked = pool[Math.floor(Math.random() * pool.length)]!;
    }

    const ttlSeconds = gameType === 'family100' ? 90 : 75;
    const session: ActiveGameState = {
      userPhone: phone,
      gameType: picked.gameType,
      question: picked.question,
      answer: picked.answer,
      answersPool: picked.answersPool ? [...picked.answersPool] : [picked.answer],
      foundAnswers: [],
      clue: maskHint(picked.answer, 0.6),
      rewardPoints: picked.rewardPoints,
      rewardExp: picked.rewardExp,
      attemptsLeft: gameType === 'family100' ? 8 : 3,
      expiresAt: new Date(Date.now() + ttlSeconds * 1000).toISOString(),
    };

    if (this.redis) {
      await this.redis.set(this.redisKey(phone), JSON.stringify(session), 'EX', ttlSeconds);
    }
    await this.store.setActiveGame(session);
    return session;
  }

  async clearSession(phone: string): Promise<void> {
    if (this.redis) {
      await this.redis.del(this.redisKey(phone));
    }
    await this.store.clearActiveGame(phone);
  }

  async evaluateGuess(
    phone: string,
    guessText: string,
    prefix = '!',
  ): Promise<{
    handled: boolean;
    won?: boolean;
    partialFamily100?: boolean;
    replyText?: string;
    pointsAwarded?: number;
    expAwarded?: number;
  }> {
    const session = await this.getSession(phone);
    if (!session) return { handled: false };

    if (session.gameType === 'family100') {
      const matched = session.answersPool.find(
        (ans) => !session.foundAnswers.includes(ans) && isFuzzyMatch(guessText, ans),
      );
      if (matched) {
        session.foundAnswers.push(matched);
        const remaining = session.answersPool.length - session.foundAnswers.length;
        if (remaining === 0) {
          await this.clearSession(phone);
          return {
            handled: true,
            won: true,
            pointsAwarded: session.rewardPoints * 2,
            expAwarded: session.rewardExp * 2,
            replyText: spyCard({
              title: 'FAMILY 100 SAPU BERSIH!',
              badge: 'MENANG',
              sections: [
                {
                  lines: [
                    `• Jawaban Terakhir: *${matched}*`,
                    `• Total Terjawab: *${session.answersPool.length}/${session.answersPool.length}*`,
                    `• Hadiah: *+${formatNumber(session.rewardPoints * 2)} Points* & *+${formatNumber(session.rewardExp * 2)} EXP*`,
                  ],
                },
              ],
              footer: `Ketik ${prefix}family100 untuk babak berikutnya.`,
            }),
          };
        }
        await this.store.updateActiveGame(session);
        if (this.redis) {
          const ttl = Math.max(15, Math.ceil((new Date(session.expiresAt).getTime() - Date.now()) / 1000));
          await this.redis.set(this.redisKey(phone), JSON.stringify(session), 'EX', ttl);
        }
        return {
          handled: true,
          partialFamily100: true,
          pointsAwarded: session.rewardPoints,
          expAwarded: session.rewardExp,
          replyText: spyCard({
            title: 'TEBAKAN TEPAT',
            badge: 'FAMILY 100',
            sections: [
              {
                lines: [
                  `• Jawaban Ditemukan: *${matched}*`,
                  `• Hadiah Langsung: *+${formatNumber(session.rewardPoints)} Points*`,
                  `• Sisa Jawaban: *${remaining} slot* lagi`,
                ],
              },
            ],
            footer: `Kirim jawaban lain atau ketik ${prefix}nyerah untuk melihat kunci.`,
          }),
        };
      }
    } else if (isFuzzyMatch(guessText, session.answer)) {
      await this.clearSession(phone);
      return {
        handled: true,
        won: true,
        pointsAwarded: session.rewardPoints,
        expAwarded: session.rewardExp,
        replyText: spyCard({
          title: 'JAWABAN BENAR!',
          badge: session.gameType.toUpperCase(),
          sections: [
            {
              lines: [
                `• Kunci Jawaban: *${session.answer}*`,
                `• Hadiah: *+${formatNumber(session.rewardPoints)} Points* & *+${formatNumber(session.rewardExp)} EXP*`,
              ],
            },
          ],
          footer: `Ketik ${prefix}${session.gameType} untuk lanjut bermain.`,
        }),
      };
    }

    session.attemptsLeft = Math.max(0, session.attemptsLeft - 1);
    if (session.attemptsLeft === 0) {
      await this.clearSession(phone);
      return {
        handled: true,
        won: false,
        replyText: spyCard({
          title: 'KESEMPATAN HABIS',
          badge: session.gameType.toUpperCase(),
          sections: [
            {
              lines: [
                `Percobaan untuk sesi ini sudah habis.`,
                `• Kunci Jawaban: *${session.answer}*`,
              ],
            },
          ],
          footer: `Ketik ${prefix}${session.gameType} untuk ronde baru.`,
        }),
      };
    }

    await this.store.updateActiveGame(session);
    if (this.redis) {
      const ttl = Math.max(15, Math.ceil((new Date(session.expiresAt).getTime() - Date.now()) / 1000));
      await this.redis.set(this.redisKey(phone), JSON.stringify(session), 'EX', ttl);
    }

    return {
      handled: true,
      won: false,
      replyText: spyCard({
        title: 'TEBAKAN BELUM TEPAT',
        badge: `${session.attemptsLeft}x SISA`,
        sections: [
          {
            lines: [
              `• Jawabanmu: "${guessText}"`,
              `• Sisa Percobaan: *${session.attemptsLeft} kali*`,
            ],
          },
        ],
        footer: `Ketik ${prefix}hint untuk petunjuk atau ${prefix}nyerah untuk menyerah.`,
      }),
    };
  }
}
