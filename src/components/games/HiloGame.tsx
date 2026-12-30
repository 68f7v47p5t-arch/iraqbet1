import { useRef, useState } from 'react';
import { ArrowDown, ArrowUp } from 'lucide-react';
import type { PlayingCard } from '../../types';
import { drawRandomCard } from '../../lib/cards';
import { fmtIQD, sfx } from '../../lib/db';
import { drawDemoHiloCard, recordDemoOutcome } from '../../lib/demoAi';
import { PlayingCardView } from '../PlayingCardView';

interface HiloGameProps {
  balance: number;
  demoMode?: boolean;
  onDeduct: (amount: number) => Promise<boolean>;
  onSettleWin: (payout: number, netDelta: number, note: string) => Promise<void>;
  onRecordLoss: (bet: number, note: string) => Promise<void>;
  onToast: (msg: string, type?: 'info' | 'success' | 'error') => void;
}

function calcStepMultiplier(currentNumeric: number, guess: 'high' | 'low'): number {
  // numeric ranges from 2 to 14 (13 ranks)
  const winningRanks = guess === 'high' ? 14 - currentNumeric : currentNumeric - 2;
  const effective = Math.max(1, winningRanks);
  const prob = effective / 13;
  return Math.max(1.12, +(0.96 / prob).toFixed(2));
}

export function HiloGame({
  balance,
  demoMode = false,
  onDeduct,
  onSettleWin,
  onRecordLoss,
  onToast,
}: HiloGameProps) {
  const [bet, setBet] = useState(1000);
  const [active, setActive] = useState(false);
  const [activeBet, setActiveBet] = useState(0);
  const [currentCard, setCurrentCard] = useState<PlayingCard>(() => drawRandomCard());
  const [history, setHistory] = useState<PlayingCard[]>([]);
  const [mult, setMult] = useState(1.0);
  const [status, setStatus] = useState('اضغط بدء الجولة لتوقع الورقة التالية');
  const demoStreakRef = useRef(0);
  const placingRef = useRef(false);

  const highMult = calcStepMultiplier(currentCard.numeric, 'high');
  const lowMult = calcStepMultiplier(currentCard.numeric, 'low');

  const startRound = async () => {
    if (placingRef.current || active) return;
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
      sfx.card();
      demoStreakRef.current = 0;
      const first = drawRandomCard();
      setCurrentCard(first);
      setHistory([first]);
      setActiveBet(amt);
      setMult(1.0);
      setActive(true);
      setStatus('هل الورقة القادمة أعلى أم أدنى؟');
    } finally {
      placingRef.current = false;
    }
  };

  const guess = async (choice: 'high' | 'low') => {
    if (!active) return;
    sfx.card();
    const nextCard = demoMode
      ? drawDemoHiloCard(currentCard.numeric, choice, demoStreakRef.current, drawRandomCard)
      : drawRandomCard();
    const stepMult = calcStepMultiplier(currentCard.numeric, choice);

    const won =
      choice === 'high'
        ? nextCard.numeric > currentCard.numeric
        : nextCard.numeric < currentCard.numeric;
    const isTie = nextCard.numeric === currentCard.numeric;

    setCurrentCard(nextCard);
    setHistory((prev) => [nextCard, ...prev].slice(0, 6));

    if (isTie) {
      setStatus(`تعادل (${nextCard.rank}${nextCard.suit}) · استمر بدون خسارة`);
      return;
    }

    if (won) {
      if (demoMode) {
        demoStreakRef.current += 1;
        recordDemoOutcome('hilo', true);
      }
      const nextMult = +(mult * stepMult).toFixed(2);
      setMult(nextMult);
      sfx.win();
      setStatus(`توقع صحيح! المضاعف الآن ${nextMult}x`);
    } else {
      if (demoMode) {
        demoStreakRef.current = 0;
        recordDemoOutcome('hilo', false);
      }
      setActive(false);
      sfx.lose();
      setStatus(`ظهرت ${nextCard.rank}${nextCard.suit} · انتهت السلسلة`);
      await onRecordLoss(activeBet, `أعلى / أدنى — خسارة عند ${mult}x`);
    }
  };

  const cashout = async () => {
    if (!active || mult <= 1.0) return;
    setActive(false);
    const payout = Math.floor(activeBet * mult);
    sfx.win();
    setStatus(`تم السحب عند ${mult}x · ربحت ${fmtIQD(payout)}`);
    await onSettleWin(payout, payout - activeBet, `أعلى / أدنى — سحب (${mult}x)`);
    onToast(`ربحت ${fmtIQD(payout)}`, 'success');
  };

  return (
    <div className="studio-frame rounded-2xl p-4 sm:p-6 space-y-5">
      <div className="felt-table rounded-2xl p-5 sm:p-8 flex flex-col items-center gap-5">
        <div className="flex items-center gap-3 flex-wrap justify-center">
          <PlayingCardView card={currentCard} size="lg" />
          {history.length > 1 && (
            <div className="flex items-center gap-1.5 opacity-75">
              {history.slice(1, 5).map((c, idx) => (
                <PlayingCardView key={idx} card={c} size="sm" />
              ))}
            </div>
          )}
        </div>

        <div className="text-center space-y-1">
          <div className="font-mono text-3xl font-black text-amber-300 tabular-nums" dir="ltr">
            {mult.toFixed(2)}x
          </div>
          <div className="text-xs sm:text-sm font-bold text-slate-200">{status}</div>
        </div>
      </div>

      {active ? (
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 max-w-xl mx-auto">
          <button
            type="button"
            disabled={currentCard.numeric === 14}
            onClick={() => void guess('high')}
            className="bg-emerald-500 hover:bg-emerald-400 disabled:opacity-40 text-navy-950 font-black text-sm py-3 rounded-xl flex items-center justify-center gap-1.5"
          >
            <ArrowUp className="w-4 h-4" />
            <span>أعلى ({highMult}x)</span>
          </button>
          <button
            type="button"
            disabled={currentCard.numeric === 2}
            onClick={() => void guess('low')}
            className="bg-rose-500 hover:bg-rose-400 disabled:opacity-40 text-white font-black text-sm py-3 rounded-xl flex items-center justify-center gap-1.5"
          >
            <ArrowDown className="w-4 h-4" />
            <span>أدنى ({lowMult}x)</span>
          </button>
          <button
            type="button"
            disabled={mult <= 1.0}
            onClick={() => void cashout()}
            className="crash-orange-btn disabled:opacity-45 text-white font-black text-sm py-3 rounded-xl tabular-nums"
          >
            سحب {fmtIQD(Math.floor(activeBet * mult))}
          </button>
        </div>
      ) : (
        <div className="flex flex-col sm:flex-row items-stretch sm:items-end justify-center gap-3 max-w-lg mx-auto">
          <div className="flex-1 space-y-1.5">
            <label className="text-xs text-slate-300 font-bold block">مبلغ الرهان (IQD)</label>
            <input
              type="number"
              min={250}
              step={250}
              value={bet}
              onChange={(e) => setBet(Math.max(250, Number(e.target.value)))}
              className="w-full bg-navy-950 border border-white/15 rounded-xl px-3.5 py-2.5 text-sm text-white font-mono tabular-nums outline-none focus:border-sky-400"
            />
          </div>
          <button
            type="button"
            onClick={() => void startRound()}
            className="crash-orange-btn text-white font-black text-sm px-8 py-3 rounded-xl whitespace-nowrap"
          >
            بدء الجولة
          </button>
        </div>
      )}
    </div>
  );
}
