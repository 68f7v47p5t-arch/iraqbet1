import { useCallback, useEffect, useRef, useState } from 'react';
import { Dices, Info, ShieldCheck } from 'lucide-react';
import { fmtIQD, sfx } from '../../lib/db';
import {
  TwoDiceBetType,
  checkTwoDiceWin,
  recordDemoOutcome,
  rollDemoTwoDice,
} from '../../lib/demoAi';
import { Dice3DStage } from './Dice3DStage';

interface DiceGameProps {
  balance: number;
  demoMode?: boolean;
  onDeduct: (amount: number) => Promise<boolean>;
  onSettleWin: (payout: number, netDelta: number, note: string) => Promise<void>;
  onRecordLoss: (bet: number, note: string) => Promise<void>;
  onToast: (msg: string, type?: 'info' | 'success' | 'error') => void;
}

interface PrimaryOption {
  id: Exclude<TwoDiceBetType, 'exact'>;
  label: string;
  range: string;
  multiplier: number;
}

const PRIMARY_OPTIONS: PrimaryOption[] = [
  { id: 'low', label: 'منخفض', range: '2 – 6', multiplier: 1.85 },
  { id: 'seven', label: 'سبعة ذهبية', range: '7', multiplier: 4.2 },
  { id: 'high', label: 'مرتفع', range: '8 – 12', multiplier: 1.85 },
  { id: 'even', label: 'زوجي', range: '2,4,6,8,10,12', multiplier: 1.65 },
  { id: 'odd', label: 'فردي', range: '3,5,7,9,11', multiplier: 1.65 },
  { id: 'doubles', label: 'دبل متطابق', range: '1-1 ... 6-6', multiplier: 4.2 },
];

const EXACT_MULTIPLIERS: Record<number, number> = {
  2: 18,
  3: 10,
  4: 7.5,
  5: 6,
  6: 4.8,
  7: 4.2,
  8: 4.8,
  9: 6,
  10: 7.5,
  11: 10,
  12: 18,
};

const QUICK_CHIPS = [250, 1000, 2000, 5000, 10000];
const EXACT_SUMS = [2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12];

interface RollHistoryItem {
  d1: number;
  d2: number;
  sum: number;
  won: boolean;
  isDouble: boolean;
}

interface PendingRound {
  amount: number;
  d1: number;
  d2: number;
  sum: number;
  betType: TwoDiceBetType;
  exactSum: number;
  multiplier: number;
  won: boolean;
  label: string;
}

function getBetLabel(betType: TwoDiceBetType, exactSum: number): string {
  if (betType === 'exact') return `مجموع محدد ${exactSum}`;
  const found = PRIMARY_OPTIONS.find((o) => o.id === betType);
  return found ? `${found.label} (${found.range})` : '';
}

function getBetMultiplier(betType: TwoDiceBetType, exactSum: number): number {
  if (betType === 'exact') return EXACT_MULTIPLIERS[exactSum] ?? 4.2;
  const found = PRIMARY_OPTIONS.find((o) => o.id === betType);
  return found ? found.multiplier : 1.65;
}

function getRealWinTarget(betType: TwoDiceBetType, exactSum: number): number {
  switch (betType) {
    case 'even':
    case 'odd':
      return 0.3;
    case 'low':
    case 'high':
      return 0.28;
    case 'seven':
    case 'doubles':
      return 0.1;
    case 'exact': {
      if (exactSum === 2 || exactSum === 12) return 0.015;
      if (exactSum === 3 || exactSum === 11) return 0.028;
      if (exactSum === 4 || exactSum === 10) return 0.04;
      if (exactSum === 5 || exactSum === 9) return 0.055;
      if (exactSum === 6 || exactSum === 8) return 0.07;
      return 0.095;
    }
  }
}

function rollWeightedHouseTwoDice(
  betType: TwoDiceBetType,
  exactSum: number
): [number, number] {
  const wantWin = Math.random() < getRealWinTarget(betType, exactSum);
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

export function DiceGame({
  balance,
  demoMode = false,
  onDeduct,
  onSettleWin,
  onRecordLoss,
  onToast,
}: DiceGameProps) {
  const [bet, setBet] = useState(1000);
  const [betType, setBetType] = useState<TwoDiceBetType>('high');
  const [exactSum, setExactSum] = useState(7);
  const [showRules, setShowRules] = useState(false);

  const [diceValues, setDiceValues] = useState<[number, number]>([4, 3]);
  const [rollTrigger, setRollTrigger] = useState(0);
  const [lastResult, setLastResult] = useState<[number, number] | null>(null);
  const [lastWon, setLastWon] = useState<boolean | null>(null);
  const [rolling, setRolling] = useState(false);
  const [history, setHistory] = useState<RollHistoryItem[]>([]);

  const demoStreakRef = useRef(0);
  const pendingRoundRef = useRef<PendingRound | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const lastBounceAtRef = useRef(0);
  const placingRef = useRef(false);

  const playBounceClack = useCallback((intensity: number) => {
    const nowMs = performance.now();
    if (nowMs - lastBounceAtRef.current < 58) return;
    lastBounceAtRef.current = nowMs;

    try {
      if (!audioCtxRef.current) {
        const AudioCtx =
          window.AudioContext ||
          (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
        if (!AudioCtx) return;
        audioCtxRef.current = new AudioCtx();
      }
      const ctx = audioCtxRef.current;
      if (ctx.state === 'suspended') {
        void ctx.resume().catch(() => {});
      }
      const t = ctx.currentTime;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      const vol = Math.min(0.11, 0.025 + intensity * 0.08);
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(420 + Math.random() * 240, t);
      osc.frequency.exponentialRampToValueAtTime(140 + Math.random() * 60, t + 0.045);
      gain.gain.setValueAtTime(vol, t);
      gain.gain.exponentialRampToValueAtTime(0.001, t + 0.052);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(t);
      osc.stop(t + 0.055);
    } catch {
      // Ignore if audio is restricted
    }
  }, []);

  useEffect(() => {
    return () => {
      if (audioCtxRef.current) {
        void audioCtxRef.current.close().catch(() => {});
        audioCtxRef.current = null;
      }
    };
  }, []);

  const multiplier = getBetMultiplier(betType, exactSum);
  const safeBet = Math.max(250, Math.floor(Number(bet) || 0));
  const potentialPayout = Math.floor(safeBet * multiplier);

  const handleSettled = useCallback(async () => {
    const round = pendingRoundRef.current;
    pendingRoundRef.current = null;
    if (!round) {
      setRolling(false);
      return;
    }

    if (demoMode) {
      demoStreakRef.current = round.won ? demoStreakRef.current + 1 : 0;
      recordDemoOutcome('dice', round.won);
    }

    setLastResult([round.d1, round.d2]);
    setLastWon(round.won);
    setHistory((prev) =>
      [
        {
          d1: round.d1,
          d2: round.d2,
          sum: round.sum,
          won: round.won,
          isDouble: round.d1 === round.d2,
        },
        ...prev,
      ].slice(0, 10)
    );
    setRolling(false);

    if (round.won) {
      const payout = Math.floor(round.amount * round.multiplier);
      sfx.win();
      await onSettleWin(
        payout,
        payout - round.amount,
        `النرد — ${round.d1}+${round.d2}=${round.sum} (${round.label})`
      );
      onToast(`مبروك! مجموع ${round.sum} — ربحت ${fmtIQD(payout)}`, 'success');
    } else {
      sfx.lose();
      await onRecordLoss(
        round.amount,
        `النرد — ${round.d1}+${round.d2}=${round.sum} (${round.label})`
      );
    }
  }, [demoMode, onRecordLoss, onSettleWin, onToast]);

  const roll = async () => {
    if (placingRef.current || rolling) return;
    const amt = Math.max(250, Math.floor(Number(bet) || 0));
    if (amt > balance) {
      onToast('الرصيد غير كافٍ', 'error');
      return;
    }
    placingRef.current = true;
    try {
      const ok = await onDeduct(amt);
      if (!ok) {
        onToast('الرصيد غير كافٍ', 'error');
        return;
      }

      sfx.click();
      setLastWon(null);
      setRolling(true);

      const [d1, d2]: [number, number] = demoMode
        ? rollDemoTwoDice(betType, exactSum, demoStreakRef.current)
        : rollWeightedHouseTwoDice(betType, exactSum);
      const sum = d1 + d2;
      const won = checkTwoDiceWin(d1, d2, betType, exactSum);

      pendingRoundRef.current = {
        amount: amt,
        d1,
        d2,
        sum,
        betType,
        exactSum,
        multiplier,
        won,
        label: getBetLabel(betType, exactSum),
      };

      setDiceValues([d1, d2]);
      setRollTrigger((t) => t + 1);
    } finally {
      placingRef.current = false;
    }
  };

  const resultSum = lastResult ? lastResult[0] + lastResult[1] : null;
  const resultIsDouble = lastResult ? lastResult[0] === lastResult[1] : false;

  return (
    <div className="studio-frame rounded-2xl p-3.5 sm:p-5 space-y-3.5">
      {/* Top strip: history + rules toggle */}
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar text-xs font-mono tabular-nums min-h-[28px] flex-1">
          <span className="text-slate-400 font-cairo shrink-0 ml-1">السجل:</span>
          {history.length === 0 ? (
            <span className="text-slate-500 font-cairo">ارمِ النردين لبدء الجولة</span>
          ) : (
            history.map((h, i) => (
              <span
                key={i}
                dir="ltr"
                title={`${h.d1} + ${h.d2} = ${h.sum}`}
                className={`px-2 py-0.5 rounded-md font-bold shrink-0 border ${
                  h.won
                    ? 'bg-emerald-500/20 text-emerald-300 border-emerald-400/30'
                    : 'bg-rose-500/15 text-rose-300 border-rose-400/25'
                }`}
              >
                {h.sum}
                {h.isDouble ? '★' : ''}
              </span>
            ))
          )}
        </div>

        <button
          type="button"
          onClick={() => setShowRules((v) => !v)}
          className="shrink-0 flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-navy-900 border border-white/10 text-[11px] font-bold text-slate-300 hover:text-amber-300 hover:border-amber-400/30 transition"
        >
          <Info className="w-3.5 h-3.5" />
          <span>القواعد</span>
        </button>
      </div>

      {/* Collapsible Rules Box */}
      {showRules && (
        <div className="rounded-xl bg-navy-950 border border-amber-400/25 p-3.5 text-xs text-slate-300 space-y-1.5 leading-relaxed">
          <div className="flex items-center gap-1.5 text-amber-300 font-black">
            <Dices className="w-4 h-4" />
            <span>قواعد لعبة النردين</span>
          </div>
          <p>
            تُرمى <span className="text-white font-bold">نردتان</span> على طاولة كازينو، ويُحتسب <span className="text-amber-200 font-bold">مجموع الوجهين (2 إلى 12)</span>:
          </p>
          <ul className="list-disc pr-4 space-y-0.5 text-slate-300">
            <li><span className="text-white font-bold">منخفض (2–6) أو مرتفع (8–12):</span> ربح 1.85x</li>
            <li><span className="text-white font-bold">زوجي أو فردي:</span> ربح 1.65x</li>
            <li><span className="text-white font-bold">سبعة ذهبية (7):</span> ربح 4.20x</li>
            <li><span className="text-white font-bold">دبل متطابق (1-1 إلى 6-6):</span> ربح 4.20x</li>
            <li><span className="text-white font-bold">مجموع محدد (2 إلى 12):</span> مضاعفات حتى 18x للرقمين 2 و 12</li>
          </ul>
        </div>
      )}

      {/* 3D WebGL Arena — unobstructed, no backdrop-blur overlays */}
      <div className="rounded-2xl overflow-hidden border border-amber-400/20 bg-[#060d18] shadow-2xl">
        <div className="relative w-full h-60 sm:h-72">
          <Dice3DStage
            rollTrigger={rollTrigger}
            targetValues={diceValues}
            wonState={lastWon}
            onBounce={playBounceClack}
            onSettled={() => void handleSettled()}
          />
        </div>

        {/* Crisp result readout bar below canvas */}
        <div className="px-4 py-2 bg-navy-950 border-t border-white/10 flex flex-wrap items-center justify-between gap-2 text-xs">
          <div className="flex items-center gap-2.5">
            {rolling ? (
              <span className="font-bold text-amber-300">جارٍ رمي النردين على الطاولة...</span>
            ) : lastResult ? (
              <>
                <span className="inline-flex items-center gap-1.5 font-mono font-black text-sm" dir="ltr">
                  <span className="w-6 h-6 rounded-md bg-[#f7f1e3] text-slate-900 flex items-center justify-center shadow">
                    {lastResult[0]}
                  </span>
                  <span className="text-slate-400">+</span>
                  <span className="w-6 h-6 rounded-md bg-[#9b122b] text-[#faf0d7] flex items-center justify-center shadow">
                    {lastResult[1]}
                  </span>
                  <span className="text-slate-400">=</span>
                  <span
                    className={`px-2 py-0.5 rounded-md ${
                      lastWon ? 'bg-emerald-500/20 text-emerald-300' : 'bg-rose-500/20 text-rose-300'
                    }`}
                  >
                    {resultSum}
                  </span>
                </span>
                <span className={`font-black ${lastWon ? 'text-emerald-400' : 'text-rose-400'}`}>
                  {lastWon ? 'فوز!' : 'خسارة'}
                  {resultIsDouble ? ' • دبل متطابق' : ''}
                </span>
              </>
            ) : (
              <span className="text-slate-400 font-bold flex items-center gap-1.5">
                <Dices className="w-4 h-4 text-amber-300" />
                اضغط رمي النردين مباشرة أسفل الطاولة
              </span>
            )}
          </div>

          <div className="flex items-center gap-2.5 text-xs">
            <span className="text-slate-300 font-bold hidden sm:inline">
              {getBetLabel(betType, exactSum)}
            </span>
            <span className="text-amber-300 font-mono font-black" dir="ltr">
              {multiplier.toFixed(2)}x
            </span>
          </div>
        </div>
      </div>

      {/* Roll button + bet bar placed directly underneath the 3D dice so player watches both dice while rolling */}
      <div className="space-y-2.5 rounded-2xl bg-navy-950/75 border border-white/10 p-3">
        <button
          type="button"
          disabled={rolling}
          onClick={() => void roll()}
          className="w-full crash-orange-btn text-white font-black text-base py-3.5 rounded-xl flex items-center justify-center gap-2 disabled:opacity-60 shadow-lg"
        >
          <Dices className="w-5 h-5" />
          <span>
            {rolling ? 'جارٍ رمي النردين...' : `رمي النردين • الربح المتوقع ${fmtIQD(potentialPayout)}`}
          </span>
        </button>

        <div className="grid grid-cols-1 sm:grid-cols-12 gap-2.5 items-center">
          <div className="sm:col-span-6 flex items-center gap-2">
            <label className="text-xs text-slate-300 font-bold shrink-0">الرهان:</label>
            <input
              type="number"
              min={250}
              step={250}
              disabled={rolling}
              value={bet}
              onChange={(e) => setBet(Math.max(250, Number(e.target.value)))}
              className="w-full bg-navy-900 border border-white/15 rounded-xl px-3 py-2 text-sm text-white font-mono tabular-nums outline-none focus:border-amber-400"
            />
          </div>

          <div className="sm:col-span-6 flex items-center gap-1.5 overflow-x-auto no-scrollbar">
            {QUICK_CHIPS.map((chip) => (
              <button
                key={chip}
                type="button"
                disabled={rolling}
                onClick={() => {
                  sfx.click();
                  setBet(chip);
                }}
                className={`shrink-0 px-2.5 py-2 rounded-xl text-[11px] font-bold border whitespace-nowrap transition disabled:opacity-60 ${
                  bet === chip
                    ? 'bg-sky-400 text-navy-950 border-sky-300'
                    : 'bg-navy-900 text-slate-300 border-white/10 hover:border-white/25'
                }`}
              >
                {chip.toLocaleString('en-US')} د.ع
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* Primary betting markets */}
      <div className="space-y-2.5">
        <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
          {PRIMARY_OPTIONS.map((opt) => {
            const active = betType === opt.id;
            return (
              <button
                key={opt.id}
                type="button"
                disabled={rolling}
                onClick={() => {
                  sfx.click();
                  setBetType(opt.id);
                }}
                className={`rounded-xl px-3 py-2.5 border text-right transition disabled:opacity-60 ${
                  active
                    ? 'bg-gradient-to-l from-amber-500/25 to-amber-400/10 border-amber-400 text-white shadow-lg shadow-amber-500/10'
                    : 'bg-navy-950/90 border-white/10 text-slate-200 hover:border-white/25'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="font-black text-xs sm:text-sm truncate">{opt.label}</span>
                  <span
                    dir="ltr"
                    className={`font-mono font-black text-xs ${
                      active ? 'text-amber-300' : 'text-emerald-300'
                    }`}
                  >
                    {opt.multiplier.toFixed(2)}x
                  </span>
                </div>
                <div className="text-[10px] text-slate-400 mt-0.5 font-mono" dir="ltr">
                  {opt.range}
                </div>
              </button>
            );
          })}
        </div>

        {/* Exact Sum Selector (2..12) */}
        <div className="rounded-xl bg-navy-950/80 border border-white/10 p-2.5 space-y-2">
          <div className="flex items-center justify-between text-[11px]">
            <span className="font-black text-slate-300">أو اختر مجموعاً محدداً (2 – 12)</span>
            {betType === 'exact' && (
              <span className="text-amber-300 font-bold">
                محدد: {exactSum} • {EXACT_MULTIPLIERS[exactSum]}x
              </span>
            )}
          </div>
          <div className="grid grid-cols-6 sm:grid-cols-11 gap-1.5" dir="ltr">
            {EXACT_SUMS.map((sum) => {
              const mult = EXACT_MULTIPLIERS[sum];
              const active = betType === 'exact' && exactSum === sum;
              return (
                <button
                  key={sum}
                  type="button"
                  disabled={rolling}
                  onClick={() => {
                    sfx.click();
                    setBetType('exact');
                    setExactSum(sum);
                  }}
                  className={`rounded-lg py-1.5 px-1 border text-center transition disabled:opacity-60 ${
                    active
                      ? 'bg-amber-400 text-navy-950 border-amber-300 shadow'
                      : 'bg-navy-900 text-slate-200 border-white/10 hover:border-amber-400/40'
                  }`}
                >
                  <div className="font-mono font-black text-xs leading-none">{sum}</div>
                  <div
                    className={`font-mono text-[10px] leading-tight mt-0.5 ${
                      active ? 'text-navy-950/80 font-bold' : 'text-amber-300/90'
                    }`}
                  >
                    {mult}x
                  </div>
                </button>
              );
            })}
          </div>
        </div>
      </div>

      {/* Subtle footer line */}
      <div className="flex items-center justify-center gap-1.5 text-[11px] text-slate-500">
        <ShieldCheck className="w-3.5 h-3.5 text-emerald-500/70" />
        <span>
          رهانك الحالي:{' '}
          <span className="text-slate-300 font-bold">{getBetLabel(betType, exactSum)}</span> (أقل رهان 250 د.ع)
        </span>
      </div>
    </div>
  );
}
