// Independent Demo Mode AI Engine (70% target win rate)
// Completely isolated from real-money game state, wallets, and server odds.

export const DEMO_START_BALANCE = 250_000;
export const DEMO_TARGET_WIN_RATE = 0.7;

export type DemoGameKey =
  | 'crash'
  | 'roulette'
  | 'blackjack'
  | 'mines'
  | 'dice'
  | 'slots'
  | 'baccarat'
  | 'hilo';

interface DemoGameStats {
  wins: number;
  total: number;
  winStreak: number;
  lossStreak: number;
}

const demoStats = new Map<DemoGameKey, DemoGameStats>();

function getStats(key: DemoGameKey): DemoGameStats {
  let s = demoStats.get(key);
  if (!s) {
    s = { wins: 0, total: 0, winStreak: 0, lossStreak: 0 };
    demoStats.set(key, s);
  }
  return s;
}

/**
 * Records the settled outcome of a Demo Mode round so the adaptive controller
 * keeps each game anchored smoothly around a 70% win rate.
 */
export function recordDemoOutcome(key: DemoGameKey, won: boolean): void {
  const s = getStats(key);
  s.total += 1;
  if (won) {
    s.wins += 1;
    s.winStreak += 1;
    s.lossStreak = 0;
  } else {
    s.lossStreak += 1;
    s.winStreak = 0;
  }

  // Keep memory bounded while preserving recent balance
  if (s.total >= 60) {
    s.wins = Math.round(s.wins * 0.5);
    s.total = Math.round(s.total * 0.5);
  }
}

/**
 * Resets adaptive demo counters (e.g., when refilling demo balance).
 */
export function resetDemoAiStats(): void {
  demoStats.clear();
}

/**
 * Adaptive 70% win decision for Demo Mode ONLY.
 * Uses proportional correction around DEMO_TARGET_WIN_RATE (0.70) plus mild
 * streak smoothing so outcomes stay natural yet converge tightly on 70%.
 */
export function shouldDemoWin(key: DemoGameKey): boolean {
  const s = getStats(key);
  let prob = DEMO_TARGET_WIN_RATE;

  if (s.total >= 2) {
    const actualRate = s.wins / s.total;
    const error = DEMO_TARGET_WIN_RATE - actualRate;
    prob = DEMO_TARGET_WIN_RATE + error * 0.9;
  }

  if (s.lossStreak >= 2) {
    prob = Math.max(prob, 0.9);
  } else if (s.winStreak >= 5) {
    prob = Math.min(prob, 0.42);
  }

  prob = Math.max(0.32, Math.min(0.95, prob));
  return Math.random() < prob;
}

/**
 * Generates a Crash multiplier for Demo Mode calibrated around 70% win rate.
 * - ~70% rewarding flights (2.15x - min(maxCap, 24x))
 * - ~30% short flights (1.08x - 1.65x)
 */
export function generateDemoCrashPoint(maxCap: number): number {
  const safeMax = Math.max(5, Math.min(maxCap || 100, 24));
  const wantWin = shouldDemoWin('crash');

  if (!wantWin) {
    const lowTarget = 1.08 + Math.random() * 0.57;
    return Math.round(lowTarget * 100) / 100;
  }

  const r = Math.random();
  const target =
    r < 0.7
      ? 2.15 + Math.random() * Math.min(6.85, Math.max(1.5, safeMax - 2.15))
      : 7.5 + Math.random() * Math.max(1, safeMax - 7.5);

  return Math.max(1.85, Math.min(safeMax, Math.round(target * 100) / 100));
}

/**
 * Determines whether Demo Mode AI should quietly relocate a mine
 * using the adaptive 70% target win controller.
 */
export function demoMinesShouldProtect(safeFound: number, mineCount: number): boolean {
  const s = getStats('mines');
  const densityAdjust = Math.max(-0.08, Math.min(0.05, (5 - mineCount) * 0.012));
  let baseProb = DEMO_TARGET_WIN_RATE + densityAdjust;

  if (s.total >= 2) {
    const actualRate = s.wins / s.total;
    baseProb += (DEMO_TARGET_WIN_RATE - actualRate) * 0.85;
  }
  if (safeFound === 0) {
    baseProb = Math.max(baseProb, 0.78);
  }
  if (s.lossStreak >= 2) {
    baseProb = Math.max(baseProb, 0.88);
  }
  baseProb = Math.max(0.35, Math.min(0.92, baseProb));
  return Math.random() < baseProb;
}

/**
 * Rolls a Demo Mode single die value with 70% adaptive win rate.
 */
export function rollDemoDice(
  mode: 'over' | 'under',
  target: number,
  _streak: number
): number {
  const wantWin = shouldDemoWin('dice');

  if (mode === 'over') {
    const winMin = Math.min(99.99, target + 0.01);
    const winMax = 99.99;
    const loseMin = 0.01;
    const loseMax = Math.max(0.01, target);

    if (wantWin && winMin < winMax) {
      return Number((winMin + Math.random() * (winMax - winMin)).toFixed(2));
    }
    return Number((loseMin + Math.random() * Math.max(0.01, loseMax - loseMin)).toFixed(2));
  }

  const winMin = 0.01;
  const winMax = Math.max(0.01, target - 0.01);
  const loseMin = Math.min(99.99, target);
  const loseMax = 99.99;

  if (wantWin && winMax > winMin) {
    return Number((winMin + Math.random() * (winMax - winMin)).toFixed(2));
  }
  return Number((loseMin + Math.random() * Math.max(0.01, loseMax - loseMin)).toFixed(2));
}

export type TwoDiceBetType =
  | 'low'
  | 'seven'
  | 'high'
  | 'even'
  | 'odd'
  | 'doubles'
  | 'exact';

export function checkTwoDiceWin(
  d1: number,
  d2: number,
  betType: TwoDiceBetType,
  exactSum: number
): boolean {
  const sum = d1 + d2;
  switch (betType) {
    case 'low':
      return sum >= 2 && sum <= 6;
    case 'seven':
      return sum === 7;
    case 'high':
      return sum >= 8 && sum <= 12;
    case 'even':
      return sum % 2 === 0;
    case 'odd':
      return sum % 2 === 1;
    case 'doubles':
      return d1 === d2;
    case 'exact':
      return sum === exactSum;
  }
}

/**
 * Rolls two 6-sided dice in Demo Mode targeting a 70% win rate.
 */
export function rollDemoTwoDice(
  betType: TwoDiceBetType,
  exactSum: number,
  _streak: number
): [number, number] {
  const wantWin = shouldDemoWin('dice');

  const winningPairs: [number, number][] = [];
  const losingPairs: [number, number][] = [];
  for (let d1 = 1; d1 <= 6; d1++) {
    for (let d2 = 1; d2 <= 6; d2++) {
      if (checkTwoDiceWin(d1, d2, betType, exactSum)) {
        winningPairs.push([d1, d2]);
      } else {
        losingPairs.push([d1, d2]);
      }
    }
  }

  const pool =
    wantWin && winningPairs.length > 0
      ? winningPairs
      : losingPairs.length > 0
        ? losingPairs
        : winningPairs;

  return pool[Math.floor(Math.random() * pool.length)];
}

/**
 * Draws the next card in Demo Mode Hi-Lo targeting a 70% win rate.
 */
export function drawDemoHiloCard<T extends { numeric: number }>(
  currentNumeric: number,
  choice: 'high' | 'low',
  _streak: number,
  drawCard: () => T
): T {
  const wantWin = shouldDemoWin('hilo');

  const isWinning = (card: T): boolean => {
    if (choice === 'high') return card.numeric > currentNumeric;
    return card.numeric < currentNumeric;
  };
  const isTie = (card: T): boolean => card.numeric === currentNumeric;

  let fallback = drawCard();
  for (let i = 0; i < 28; i++) {
    const candidate = drawCard();
    if (i === 0) fallback = candidate;
    if (wantWin && isWinning(candidate)) return candidate;
    if (!wantWin && !isWinning(candidate) && !isTie(candidate)) return candidate;
  }

  return fallback;
}

/**
 * Picks a European Roulette wheel index in Demo Mode targeting a 70% win rate.
 */
export function pickDemoRouletteIndex<B extends string>(
  betType: B,
  wheelOrder: readonly number[],
  isWinningBet: (type: B, n: number) => boolean
): number {
  const wantWin = shouldDemoWin('roulette');
  const winIndices: number[] = [];
  const loseIndices: number[] = [];

  for (let i = 0; i < wheelOrder.length; i++) {
    if (isWinningBet(betType, wheelOrder[i])) {
      winIndices.push(i);
    } else {
      loseIndices.push(i);
    }
  }

  const pool =
    wantWin && winIndices.length > 0
      ? winIndices
      : loseIndices.length > 0
        ? loseIndices
        : winIndices;

  return pool[Math.floor(Math.random() * pool.length)];
}

/**
 * Picks 3 slot symbols in Demo Mode targeting a 70% win rate
 * (blend of thrilling 2-match and occasional 3-match wins).
 */
export function pickDemoSlotReels(
  symbols: readonly string[],
  pickRandom: () => string
): [string, string, string] {
  const wantWin = shouldDemoWin('slots');

  if (wantWin) {
    const r = Math.random();
    if (r < 0.24) {
      // Triple match (weighted slightly away from jackpot 7️⃣ so balance feels organic)
      const s =
        Math.random() < 0.14
          ? symbols[symbols.length - 1]
          : symbols[Math.floor(Math.random() * Math.max(1, symbols.length - 1))];
      return [s, s, s];
    }
    // Pair match
    const matchSym = pickRandom();
    let otherSym = pickRandom();
    for (let i = 0; i < 8 && otherSym === matchSym; i++) {
      otherSym = pickRandom();
    }
    const triple: [string, string, string] = [matchSym, matchSym, otherSym];
    // Shuffle slot positions naturally
    for (let i = triple.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      const tmp = triple[i];
      triple[i] = triple[j];
      triple[j] = tmp;
    }
    return triple;
  }

  // Force 3 distinct symbols for a realistic loss (~30%)
  const distinct: string[] = [];
  for (let i = 0; i < 30 && distinct.length < 3; i++) {
    const sym = pickRandom();
    if (!distinct.includes(sym)) distinct.push(sym);
  }
  while (distinct.length < 3) {
    const fallback = symbols[distinct.length % symbols.length];
    if (!distinct.includes(fallback)) distinct.push(fallback);
    else break;
  }
  return [
    distinct[0] ?? symbols[0],
    distinct[1] ?? symbols[1] ?? symbols[0],
    distinct[2] ?? symbols[2] ?? symbols[0],
  ];
}

/**
 * Picks a card index from the remaining deck in Demo Mode Blackjack
 * to guide dealer draws toward the round's target outcome (70% win rate).
 */
export function pickDemoDealerCardIndex<T>(
  deck: readonly T[],
  currentDealer: readonly T[],
  playerTotal: number,
  wantPlayerWin: boolean,
  calcTotal: (hand: T[]) => number
): number {
  if (deck.length === 0) return -1;
  const goodIndices: number[] = [];
  const bustIndices: number[] = [];
  const strongIndices: number[] = [];

  for (let i = 0; i < deck.length; i++) {
    const nextTotal = calcTotal([...currentDealer, deck[i]]);
    if (nextTotal > 21) {
      bustIndices.push(i);
    } else if (nextTotal >= 17 && nextTotal < playerTotal) {
      goodIndices.push(i);
    } else if (nextTotal >= 17 && nextTotal > playerTotal) {
      strongIndices.push(i);
    }
  }

  if (wantPlayerWin) {
    const pool = [...goodIndices, ...bustIndices];
    if (pool.length > 0) return pool[Math.floor(Math.random() * pool.length)];
  } else if (strongIndices.length > 0) {
    return strongIndices[Math.floor(Math.random() * strongIndices.length)];
  }

  return deck.length - 1;
}
