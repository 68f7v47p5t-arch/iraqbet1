import { useRef, useState } from 'react';
import { Bomb, Gem } from 'lucide-react';
import { fmtIQD, sfx } from '../../lib/db';
import { demoMinesShouldProtect, recordDemoOutcome } from '../../lib/demoAi';

interface MinesGameProps {
  balance: number;
  demoMode?: boolean;
  onDeduct: (amount: number) => Promise<boolean>;
  onSettleWin: (payout: number, netDelta: number, note: string) => Promise<void>;
  onRecordLoss: (bet: number, note: string) => Promise<void>;
  onToast: (msg: string, type?: 'info' | 'success' | 'error') => void;
}

const TOTAL_CELLS = 25;
const MINE_OPTIONS = [3, 5, 10] as const;
const QUICK_BETS = [250, 1000, 2500, 5000] as const;

function calcMultiplier(revealedSafe: number, mineCount: number): number {
  const maxSafe = TOTAL_CELLS - mineCount;
  const clamped = Math.min(Math.max(0, revealedSafe), maxSafe);
  if (clamped === 0) return 1.0;
  let prob = 1.0;
  for (let i = 0; i < clamped; i++) {
    prob *= (TOTAL_CELLS - mineCount - i) / (TOTAL_CELLS - i);
  }
  if (prob <= 0) return 1.0;
  return Math.max(1.02, +(0.96 / prob).toFixed(2));
}

export function MinesGame({
  balance,
  demoMode = false,
  onDeduct,
  onSettleWin,
  onRecordLoss,
  onToast,
}: MinesGameProps) {
  const [bet, setBet] = useState(1000);
  const [mineCount, setMineCount] = useState<number>(3);
  const [active, setActive] = useState(false);
  const [activeBet, setActiveBet] = useState(0);
  const [mines, setMines] = useState<Set<number>>(new Set());
  const [revealed, setRevealed] = useState<Set<number>>(new Set());
  const [explodedAt, setExplodedAt] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  const [status, setStatus] = useState('اختر عدد الألغام (3 أو 5 أو 10) ومبلغ الرهان ثم ابدأ');

  const safeMineCount = MINE_OPTIONS.includes(mineCount as (typeof MINE_OPTIONS)[number])
    ? mineCount
    : 3;
  const maxSafeCells = TOTAL_CELLS - safeMineCount;
  const safeFound = Array.from(revealed).filter((idx) => !mines.has(idx)).length;
  const currentMult = calcMultiplier(safeFound, safeMineCount);
  const hasNextStep = safeFound < maxSafeCells;
  const nextMult = hasNextStep ? calcMultiplier(safeFound + 1, safeMineCount) : currentMult;
  const currentPayout = Math.floor(activeBet * currentMult);
  const nextStepLossTotal =
    active && safeFound > 0 ? Math.floor(activeBet * nextMult) : activeBet;

  const startGame = async () => {
    if (busyRef.current || active) return;
    const amt = Math.max(250, Math.floor(Number(bet) || 0));
    if (amt > balance) {
      onToast('الرصيد غير كافٍ', 'error');
      return;
    }
    busyRef.current = true;
    setBusy(true);
    try {
      const ok = await onDeduct(amt);
      if (!ok) {
        onToast('الرصيد غير كافٍ', 'error');
        return;
      }
      sfx.click();
      const set = new Set<number>();
      while (set.size < safeMineCount) {
        set.add(Math.floor(Math.random() * TOTAL_CELLS));
      }
      setMines(set);
      setRevealed(new Set());
      setExplodedAt(null);
      setActiveBet(amt);
      setActive(true);
      setStatus('اكشف أول جوهرة ثم اسحب ربحك أو خاطر بالمضاعف القادم');
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  };

  const pickCell = async (idx: number) => {
    if (!active || revealed.has(idx) || busyRef.current) return;
    busyRef.current = true;
    setBusy(true);

    try {
      const priorSafe = Array.from(revealed).filter((i) => !mines.has(i)).length;
      const stepMultAtRisk = calcMultiplier(priorSafe + 1, safeMineCount);

      const nextRevealed = new Set(revealed);
      nextRevealed.add(idx);
      setRevealed(nextRevealed);

      let activeMines = mines;
      if (demoMode && activeMines.has(idx)) {
        if (demoMinesShouldProtect(priorSafe, safeMineCount)) {
          const candidates: number[] = [];
          for (let i = 0; i < TOTAL_CELLS; i++) {
            if (i !== idx && !nextRevealed.has(i) && !activeMines.has(i)) {
              candidates.push(i);
            }
          }
          if (candidates.length > 0) {
            const swapTo = candidates[Math.floor(Math.random() * candidates.length)];
            const relocated = new Set(activeMines);
            relocated.delete(idx);
            relocated.add(swapTo);
            activeMines = relocated;
            setMines(relocated);
          }
        }
      }

      if (activeMines.has(idx)) {
        if (demoMode) recordDemoOutcome('mines', false);
        sfx.lose();
        setExplodedAt(idx);
        setActive(false);

        let actualExtraDeducted = 0;
        let totalLoss = activeBet;

        if (priorSafe > 0) {
          // After winning a step, continuing and hitting a bomb loses the value of the NEXT multiplier.
          const targetPenaltyTotal = Math.floor(activeBet * stepMultAtRisk);
          const extraPenalty = Math.max(0, targetPenaltyTotal - activeBet);
          const cappedExtra = Math.min(extraPenalty, Math.max(0, Math.floor(balance)));
          if (cappedExtra > 0) {
            const deducted = await onDeduct(cappedExtra);
            if (deducted) {
              actualExtraDeducted = cappedExtra;
            }
          }
          totalLoss = activeBet + actualExtraDeducted;
          const partialNote =
            actualExtraDeducted < extraPenalty
              ? ` (خُصم كامل الرصيد المتاح)`
              : '';
          setStatus(
            `انفجر لغم في الخطوة التالية! خسرت ${fmtIQD(totalLoss)} بقيمة المضاعف ${stepMultAtRisk.toFixed(2)}x${partialNote}`
          );
          await onRecordLoss(
            totalLoss,
            `الألغام (${safeMineCount} ألغام) — انفجار بالخطوة التالية (${stepMultAtRisk.toFixed(2)}x)`
          );
          onToast(`خسرت ${fmtIQD(totalLoss)} (${stepMultAtRisk.toFixed(2)}x)`, 'error');
        } else {
          setStatus(`انفجر لغم! خسرت الجولة (${fmtIQD(activeBet)})`);
          await onRecordLoss(activeBet, `الألغام (${safeMineCount} ألغام) — انفجار`);
          onToast(`انفجر لغم! خسرت ${fmtIQD(activeBet)}`, 'error');
        }
        return;
      }

      sfx.tick();
      const found = Array.from(nextRevealed).filter((i) => !activeMines.has(i)).length;
      if (found === maxSafeCells) {
        if (demoMode) recordDemoOutcome('mines', true);
        const m = calcMultiplier(found, safeMineCount);
        const payout = Math.floor(activeBet * m);
        setActive(false);
        sfx.win();
        setStatus(`كشفت جميع الجواهر! ربحت ${fmtIQD(payout)}`);
        await onSettleWin(payout, payout - activeBet, `الألغام — فوز كامل (${m}x)`);
        onToast(`ربحت ${fmtIQD(payout)}`, 'success');
      } else {
        const m = calcMultiplier(found, safeMineCount);
        const upcomingM = calcMultiplier(found + 1, safeMineCount);
        const upcomingLoss = Math.floor(activeBet * upcomingM);
        setStatus(
          `رائع! ${found} جواهر (${m.toFixed(2)}x) · يمكنك السحب الآن أو المخاطرة بخسارة ${fmtIQD(upcomingLoss)} في الخطوة التالية`
        );
      }
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  };

  const cashout = async () => {
    if (!active || safeFound === 0 || busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    try {
      if (demoMode) recordDemoOutcome('mines', true);
      setActive(false);
      sfx.win();
      const payout = currentPayout;
      setStatus(`تم السحب عند ${currentMult.toFixed(2)}x · ربحت ${fmtIQD(payout)}`);
      await onSettleWin(payout, payout - activeBet, `الألغام — سحب (${currentMult.toFixed(2)}x)`);
      onToast(`ربحت ${fmtIQD(payout)}`, 'success');
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  };

  return (
    <div className="studio-frame rounded-2xl p-4 sm:p-6">
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Controls */}
        <div className="lg:col-span-4 space-y-4 order-2 lg:order-1">
          <div className="space-y-1.5">
            <label className="text-xs text-slate-300 font-bold block">مبلغ الرهان (د.ع)</label>
            <input
              type="number"
              min={250}
              step={250}
              disabled={active}
              value={bet}
              onChange={(e) => setBet(Math.max(250, Number(e.target.value)))}
              className="w-full bg-navy-950 border border-white/15 rounded-xl px-3.5 py-2.5 text-sm text-white font-mono tabular-nums outline-none focus:border-sky-400 disabled:opacity-60"
            />
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5 pt-0.5">
              {QUICK_BETS.map((amt) => (
                <button
                  key={amt}
                  type="button"
                  disabled={active}
                  onClick={() => setBet(amt)}
                  className={`py-1.5 rounded-lg text-[11px] font-bold border transition-colors ${
                    bet === amt
                      ? 'bg-sky-400 text-navy-950 border-sky-300'
                      : 'bg-navy-950 text-slate-200 border-white/10 hover:border-sky-400/50'
                  } disabled:opacity-50`}
                >
                  {amt.toLocaleString('en-US')} د.ع
                </button>
              ))}
            </div>
          </div>

          <div className="space-y-1.5">
            <label className="text-xs text-slate-300 font-bold block">عدد الألغام</label>
            <div className="grid grid-cols-3 gap-2 text-xs font-mono">
              {MINE_OPTIONS.map((count) => (
                <button
                  key={count}
                  type="button"
                  disabled={active}
                  onClick={() => setMineCount(count)}
                  className={`py-2 rounded-xl font-bold border transition-colors ${
                    safeMineCount === count
                      ? 'bg-amber-400 text-navy-950 border-amber-300'
                      : 'bg-navy-950 text-slate-200 border-white/10 hover:border-sky-400/50'
                  } disabled:opacity-50`}
                >
                  {count}
                </button>
              ))}
            </div>
          </div>

          <div className="bg-navy-950/90 rounded-xl p-3.5 space-y-2 text-xs border border-white/10">
            <div className="flex justify-between">
              <span className="text-slate-400">المضاعف الحالي</span>
              <span className="font-mono font-bold text-emerald-400" dir="ltr">
                {currentMult.toFixed(2)}x
              </span>
            </div>
            <div className="flex justify-between">
              <span className="text-slate-400">المضاعف القادم</span>
              <span className="font-mono font-bold text-sky-300" dir="ltr">
                {nextMult.toFixed(2)}x
              </span>
            </div>
            {active && safeFound > 0 && hasNextStep && (
              <div className="flex justify-between pt-1.5 border-t border-rose-500/20">
                <span className="text-rose-300 font-bold">خسارة الخطوة القادمة</span>
                <span className="font-mono font-black text-rose-400" dir="ltr">
                  {fmtIQD(nextStepLossTotal)}
                </span>
              </div>
            )}
            <div className="pt-1.5 border-t border-white/10 text-amber-200 font-bold leading-relaxed">
              {status}
            </div>
          </div>

          {active ? (
            <button
              type="button"
              disabled={safeFound === 0 || busy}
              onClick={() => void cashout()}
              className="w-full crash-cash-btn disabled:opacity-50 text-white font-black text-sm py-3 rounded-xl tabular-nums"
            >
              {safeFound > 0 ? `سحب ${fmtIQD(currentPayout)}` : 'اكشف مربعاً أولاً'}
            </button>
          ) : (
            <button
              type="button"
              disabled={busy}
              onClick={() => void startGame()}
              className="w-full crash-orange-btn disabled:opacity-60 text-white font-black text-sm py-3 rounded-xl"
            >
              بدء الجولة
            </button>
          )}
        </div>

        {/* 5x5 Grid */}
        <div className="lg:col-span-8 order-1 lg:order-2 flex justify-center">
          <div className="grid grid-cols-5 gap-2 sm:gap-2.5 w-full max-w-md">
            {Array.from({ length: TOTAL_CELLS }, (_, idx) => {
              const isRevealed = revealed.has(idx);
              const isMine = mines.has(idx);
              const showMine = isMine && (!active || isRevealed);
              const showGem = !isMine && isRevealed;
              const isExploded = explodedAt === idx;
              return (
                <button
                  key={idx}
                  type="button"
                  disabled={!active || isRevealed || busy}
                  onClick={() => void pickCell(idx)}
                  className={`aspect-square rounded-xl flex items-center justify-center border transition-transform active:scale-95 ${
                    isExploded
                      ? 'bg-rose-600/90 border-rose-300'
                      : showMine
                        ? 'bg-rose-950/70 border-rose-500/40'
                        : showGem
                          ? 'bg-emerald-500/20 border-emerald-400/60'
                          : 'bg-navy-800 hover:bg-navy-700 border-sky-300/20'
                  } disabled:cursor-default`}
                  aria-label={`مربع ${idx + 1}`}
                >
                  {showMine ? (
                    <Bomb className={`w-6 h-6 ${isExploded ? 'text-white' : 'text-rose-400/80'}`} />
                  ) : showGem ? (
                    <Gem className="w-6 h-6 text-cyan-300" />
                  ) : (
                    <span className="w-2.5 h-2.5 rounded-sm bg-sky-300/15" />
                  )}
                </button>
              );
            })}
          </div>
        </div>
      </div>
    </div>
  );
}
