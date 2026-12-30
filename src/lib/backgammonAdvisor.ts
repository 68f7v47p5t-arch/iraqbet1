import type { BackgammonState, BgColor, BgMove } from './onlineApi';

export type AiDifficulty = 'easy' | 'medium' | 'hard';

export interface SmartHint {
  from: number | 'bar';
  to: number | 'off';
  die: number;
  reason: string;
  sequence: BgMove[];
}

export function createInitialLocalBgState(): BackgammonState {
  const points = Array<number>(24).fill(0);
  // White moves 0 -> 23 (bears off > 23, home 18..23)
  points[0] = 2;
  points[11] = 5;
  points[16] = 3;
  points[18] = 5;
  // Black moves 23 -> 0 (bears off < 0, home 0..5)
  points[23] = -2;
  points[12] = -5;
  points[7] = -3;
  points[5] = -5;

  return {
    points,
    bar: { white: 0, black: 0 },
    borneOff: { white: 0, black: 0 },
    dice: null,
    remainingDice: [],
    needsRoll: true,
    validMoves: [],
    rollId: 0,
    lastMove: null,
    statusText: null,
    canUndo: false,
    openingRoll: null,
  };
}

export function isAllInHomeLocal(bg: BackgammonState, color: BgColor): boolean {
  if (bg.bar[color] > 0) return false;
  if (color === 'white') {
    for (let i = 0; i < 18; i++) {
      if (bg.points[i] > 0) return false;
    }
    return true;
  }
  for (let i = 6; i < 24; i++) {
    if (bg.points[i] < 0) return false;
  }
  return true;
}

export function computeValidBgMovesLocal(bg: BackgammonState, color: BgColor): BgMove[] {
  if (bg.remainingDice.length === 0) return [];
  const uniqueDice = Array.from(new Set(bg.remainingDice));
  const moves: BgMove[] = [];
  const dir = color === 'white' ? 1 : -1;
  const isMine = (count: number) => (color === 'white' ? count > 0 : count < 0);
  const isOpen = (idx: number) =>
    color === 'white' ? bg.points[idx] >= -1 : bg.points[idx] <= 1;

  if (bg.bar[color] > 0) {
    for (const die of uniqueDice) {
      const target = color === 'white' ? die - 1 : 24 - die;
      if (target >= 0 && target < 24 && isOpen(target)) {
        moves.push({ from: 'bar', to: target, die });
      }
    }
    return moves;
  }

  const canBearOff = isAllInHomeLocal(bg, color);

  for (const die of uniqueDice) {
    for (let from = 0; from < 24; from++) {
      if (!isMine(bg.points[from])) continue;
      const target = from + die * dir;

      if (target >= 0 && target < 24) {
        if (isOpen(target)) {
          moves.push({ from, to: target, die });
        }
      } else if (canBearOff) {
        const exact = color === 'white' ? target === 24 : target === -1;
        if (exact) {
          moves.push({ from, to: 'off', die });
        } else {
          let hasFurtherChecker = false;
          if (color === 'white') {
            for (let k = 18; k < from; k++) {
              if (bg.points[k] > 0) {
                hasFurtherChecker = true;
                break;
              }
            }
          } else {
            for (let k = 5; k > from; k--) {
              if (bg.points[k] < 0) {
                hasFurtherChecker = true;
                break;
              }
            }
          }
          if (!hasFurtherChecker) {
            moves.push({ from, to: 'off', die });
          }
        }
      }
    }
  }

  return moves;
}

export function applyBgMoveLocal(
  bg: BackgammonState,
  color: BgColor,
  mv: BgMove
): { next: BackgammonState; hit: boolean } {
  const points = [...bg.points];
  const bar = { ...bg.bar };
  const borneOff = { ...bg.borneOff };
  const remainingDice = [...bg.remainingDice];
  const sign = color === 'white' ? 1 : -1;
  const oppColor: BgColor = color === 'white' ? 'black' : 'white';
  let hit = false;

  if (mv.from === 'bar') {
    bar[color] -= 1;
  } else {
    points[mv.from] -= sign;
  }

  if (mv.to === 'off') {
    borneOff[color] += 1;
  } else {
    const destCount = points[mv.to];
    if ((color === 'white' && destCount === -1) || (color === 'black' && destCount === 1)) {
      hit = true;
      points[mv.to] = sign;
      bar[oppColor] += 1;
    } else {
      points[mv.to] += sign;
    }
  }

  const dieIdx = remainingDice.indexOf(mv.die);
  if (dieIdx !== -1) remainingDice.splice(dieIdx, 1);

  const next: BackgammonState = {
    ...bg,
    points,
    bar,
    borneOff,
    remainingDice,
    lastMove: { from: mv.from, to: mv.to, hit, color },
    validMoves: [],
  };
  next.validMoves = computeValidBgMovesLocal(next, color);
  return { next, hit };
}

export function rollOpeningDiceLocal(): BackgammonState {
  const bg = createInitialLocalBgState();
  let white = 1 + Math.floor(Math.random() * 6);
  let black = 1 + Math.floor(Math.random() * 6);
  let rerolls = 0;
  while (white === black) {
    rerolls += 1;
    white = 1 + Math.floor(Math.random() * 6);
    black = 1 + Math.floor(Math.random() * 6);
  }
  const winner: BgColor = white > black ? 'white' : 'black';
  const high = Math.max(white, black);
  const low = Math.min(white, black);
  bg.openingRoll = { white, black, winner, rerolls, active: true, at: Date.now() };
  bg.dice = [high, low];
  bg.remainingDice = [high, low];
  bg.rollId = 1;
  bg.needsRoll = false;
  bg.validMoves = computeValidBgMovesLocal(bg, winner);
  bg.statusText =
    rerolls > 0
      ? `القرعة (بعد إعادة التعادل): أبيض (${white}) × أسود (${black}) — يبدأ ${winner === 'white' ? 'أنت' : 'الذكاء'}`
      : `القرعة: أبيض (${white}) × أسود (${black}) — يبدأ ${winner === 'white' ? 'أنت' : 'الذكاء'}`;
  return bg;
}

/** Normalized perspective index: 24 = farthest from home (bar edge), 1 = closest to bear-off */
function normPoint(idx: number, color: BgColor): number {
  return color === 'white' ? 24 - idx : idx + 1;
}

function evaluateBoard(bg: BackgammonState, color: BgColor): number {
  const opp: BgColor = color === 'white' ? 'black' : 'white';
  const mySign = color === 'white' ? 1 : -1;

  if (bg.borneOff[color] >= 15) return 100_000;
  if (bg.borneOff[opp] >= 15) return -100_000;

  let score = 0;
  let myPips = bg.bar[color] * 25;
  let oppPips = bg.bar[opp] * 25;
  let oppHomeMade = 0;
  let myHomeMade = 0;
  let furthestMine = 0;
  let furthestOpp = 0;

  // Build normalized views (1..24 where 1 = 1-point in own home, 24 = opponent's 1-point)
  const myCount = Array<number>(25).fill(0);
  const oppCount = Array<number>(25).fill(0);

  for (let i = 0; i < 24; i++) {
    const raw = bg.points[i];
    if (raw === 0) continue;
    const isMine = raw * mySign > 0;
    const c = Math.abs(raw);
    if (isMine) {
      const np = normPoint(i, color);
      myCount[np] = c;
      myPips += c * np;
      if (np > furthestMine) furthestMine = np;
      if (np <= 6 && c >= 2) myHomeMade += 1;
    } else {
      const op = normPoint(i, opp);
      oppCount[op] = c;
      oppPips += c * op;
      if (op > furthestOpp) furthestOpp = op;
      if (op <= 6 && c >= 2) oppHomeMade += 1;
    }
  }

  // Contact exists if my furthest checker is still behind opponent's furthest checker
  const hasContact = bg.bar[color] > 0 || bg.bar[opp] > 0 || furthestMine + furthestOpp > 25;

  // 1. Borne off & bar control
  score += bg.borneOff[color] * 54;
  score -= bg.borneOff[opp] * 54;
  score += bg.bar[opp] * (28 + myHomeMade * 9.5);
  score -= bg.bar[color] * (32 + oppHomeMade * 10);

  // 2. Race advantage
  score += (oppPips - myPips) * (hasContact ? 0.55 : 2.1);

  // 3. Made points & positional value
  const pointValue = (np: number): number => {
    if (np === 5) return 30; // Golden point!
    if (np === 7) return 24; // Bar point
    if (np === 6) return 22;
    if (np === 4) return 21;
    if (np === 3) return 17;
    if (np === 8) return 15;
    if (np === 2) return 13;
    if (np === 1) return 8;
    if (np === 20) return 26; // Strong defensive anchor on opponent's 5-point
    if (np === 18) return 16; // Opponent's bar anchor
    if (np === 21 || np === 19) return 14;
    return np >= 9 && np <= 13 ? 11 : 7;
  };

  let consecutive = 0;
  let bestPrime = 0;
  for (let np = 1; np <= 24; np++) {
    const c = myCount[np];
    if (c >= 2) {
      consecutive += 1;
      if (consecutive > bestPrime) bestPrime = consecutive;
      score += pointValue(np);
      // Slight penalty for burying too many checkers on 1/2 points while still in contact
      if (hasContact && c > 4 && np <= 2) {
        score -= (c - 4) * 5.5;
      } else if (c > 5 && hasContact) {
        score -= (c - 5) * 2.5;
      }
    } else {
      consecutive = 0;
    }

    // 4. Blot safety evaluation (weighted by exact shot danger)
    if (c === 1 && hasContact) {
      // Check how many opponent checkers sit behind us (can hit us from opp perspective)
      const oppIdx = 25 - np; // our np maps to opponent's (25 - np)
      let shots = 0;
      // Direct shot (distance 1..6)
      for (let d = 1; d <= 6; d++) {
        const attackerNp = oppIdx + d;
        if (attackerNp <= 24 && oppCount[attackerNp] > 0) {
          shots += 11 / 36;
        }
      }
      // Opponent entering from bar onto our blot!
      if (bg.bar[opp] > 0 && oppIdx <= 6) {
        shots += 11 / 36;
      }
      // Indirect long shot (distance 7..12)
      for (let d = 7; d <= 12; d++) {
        const attackerNp = oppIdx + d;
        if (attackerNp <= 24 && oppCount[attackerNp] > 0) {
          shots += 3 / 36;
        }
      }
      shots = Math.min(0.95, shots);
      const lossWeight = 18 + (25 - np) * 0.75 + oppHomeMade * 6.5;
      score -= shots * lossWeight;
    }
  }

  // 5. Prime bonus (reward consecutive closed points trapping the opponent)
  if (bestPrime >= 3) score += (bestPrime - 2) * 14;
  if (bestPrime >= 5) score += 24;

  // 6. Reward escaping lone back checkers when safe
  if (hasContact && myCount[24] === 0 && myCount[23] === 0) {
    score += 10;
  }

  // 7. Extra incentive for closing home points when opponent is on bar
  if (bg.bar[opp] > 0) {
    score += myHomeMade * 8;
  }

  return score;
}

function posKey(bg: BackgammonState): string {
  return `${bg.points.join(',')}|${bg.bar.white}:${bg.bar.black}|${bg.borneOff.white}:${bg.borneOff.black}|${bg.remainingDice.join('')}`;
}

export function chooseBestMoveSequence(
  bg: BackgammonState,
  color: BgColor,
  difficulty: AiDifficulty = 'hard'
): BgMove[] {
  const initialMoves = computeValidBgMovesLocal(bg, color);
  if (initialMoves.length === 0) return [];

  const isDoubles = bg.remainingDice.length > 2;
  const maxStatesPerDepth = isDoubles ? 65 : 180;
  const candidates: Array<{ state: BackgammonState; seq: BgMove[]; score: number }> = [];
  const seen = new Set<string>();

  const dfs = (cur: BackgammonState, seq: BgMove[], depth: number) => {
    const moves = computeValidBgMovesLocal(cur, color);
    if (moves.length === 0 || cur.remainingDice.length === 0) {
      const k = posKey(cur);
      if (seen.has(k)) return;
      seen.add(k);
      candidates.push({ state: cur, seq, score: evaluateBoard(cur, color) });
      return;
    }

    // Deduplicate identical origin+destination pairs with same die value
    const uniq = new Map<string, BgMove>();
    for (const mv of moves) {
      uniq.set(`${mv.from}->${mv.to}:${mv.die}`, mv);
    }

    const nextEntries: Array<{ next: BackgammonState; mv: BgMove; rough: number }> = [];
    for (const mv of uniq.values()) {
      const { next } = applyBgMoveLocal(cur, color, mv);
      nextEntries.push({ next, mv, rough: evaluateBoard(next, color) });
    }

    nextEntries.sort((a, b) => b.rough - a.rough);
    const beamWidth =
      depth === 0 ? Math.min(nextEntries.length, isDoubles ? 10 : 18) : Math.min(nextEntries.length, isDoubles ? 6 : 14);

    for (let i = 0; i < beamWidth && candidates.length < maxStatesPerDepth; i++) {
      const item = nextEntries[i];
      dfs(item.next, [...seq, item.mv], depth + 1);
    }
  };

  dfs(bg, [], 0);
  if (candidates.length === 0) return [initialMoves[0]];

  // Standard Backgammon rule: prefer sequences that use the MOST dice, then highest score
  const maxLen = Math.max(...candidates.map((c) => c.seq.length));
  const bestLen = candidates.filter((c) => c.seq.length === maxLen);
  bestLen.sort((a, b) => b.score - a.score);

  if (difficulty === 'easy' && bestLen.length > 2) {
    const pick = Math.floor(Math.random() * Math.min(bestLen.length, 5));
    return bestLen[pick].seq;
  }
  if (difficulty === 'medium' && bestLen.length > 1) {
    return Math.random() < 0.72 ? bestLen[0].seq : bestLen[1].seq;
  }
  return bestLen[0].seq;
}

export function getSmartMoveHint(bg: BackgammonState, color: BgColor): SmartHint | null {
  if (bg.needsRoll || bg.validMoves.length === 0) return null;
  const seq = chooseBestMoveSequence(bg, color, 'hard');
  if (seq.length === 0) return null;
  const first = seq[0];
  const sign = color === 'white' ? 1 : -1;

  // Describe WHY this move is smart in natural, crisp Arabic
  let reason = 'أفضل نقلة للتقدم بأمان';
  if (first.to === 'off') {
    reason = 'إخراج حجر للتقدم نحو الفوز';
  } else if (first.from === 'bar') {
    reason = 'إعادة دخول آمنة من المنتصف';
  } else {
    const targetVal = bg.points[first.to];
    const oppBlot = targetVal === -sign;
    const makesPoint = targetVal === sign;
    const myNorm = normPoint(first.to, color);
    const leavesOrigin = Math.abs(bg.points[first.from]) === 2;

    if (oppBlot) {
      reason = 'أكل حجر الخصم وإرجاعه للمنتصف';
    } else if (makesPoint && myNorm === 5) {
      reason = 'إغلاق النقطة الذهبية (5)';
    } else if (makesPoint && myNorm <= 7) {
      reason = 'إغلاق خانة قوية وتحصين الحجر';
    } else if (makesPoint) {
      reason = 'تأمين حجرين معاً وتجنّب الأكل';
    } else if (leavesOrigin && normPoint(first.from, color) >= 19) {
      reason = 'تحرير الحجر المتأخر للتقدم';
    }
  }

  return {
    from: first.from,
    to: first.to,
    die: first.die,
    reason,
    sequence: seq,
  };
}
