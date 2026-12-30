import { useRef, useState } from 'react';
import { fmtIQD, sfx } from '../../lib/db';
import { pickDemoSlotReels, recordDemoOutcome } from '../../lib/demoAi';

interface SlotsGameProps {
  balance: number;
  demoMode?: boolean;
  onDeduct: (amount: number) => Promise<boolean>;
  onSettleWin: (payout: number, netDelta: number, note: string) => Promise<void>;
  onRecordLoss: (bet: number, note: string) => Promise<void>;
  onToast: (msg: string, type?: 'info' | 'success' | 'error') => void;
}

const SYMBOLS = ['🍒', '🪙', '🍀', '🔔', '💎', '7️⃣'];
const WEIGHTS = [28, 24, 19, 14, 10, 5];

function pickSymbol(): string {
  const total = WEIGHTS.reduce((a, b) => a + b, 0);
  let r = Math.random() * total;
  for (let i = 0; i < SYMBOLS.length; i++) {
    r -= WEIGHTS[i];
    if (r <= 0) return SYMBOLS[i];
  }
  return SYMBOLS[0];
}

const PAYTABLE: Record<string, number> = {
  '7️⃣': 25,
  '💎': 15,
  '🔔': 10,
  '🍀': 6,
  '🪙': 4,
  '🍒': 3,
};

export function SlotsGame({
  balance,
  demoMode = false,
  onDeduct,
  onSettleWin,
  onRecordLoss,
  onToast,
}: SlotsGameProps) {
  const [bet, setBet] = useState(1000);
  const [reels, setReels] = useState<string[]>(['7️⃣', '💎', '🍀']);
  const [spinning, setSpinning] = useState<boolean[]>([false, false, false]);
  const [message, setMessage] = useState('اضغط تدوير لبدء الجولة');
  const placingRef = useRef(false);

  const isAnySpinning = spinning.some(Boolean);

  const spin = async () => {
    if (placingRef.current || isAnySpinning) return;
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
      setMessage('البكرات تدور...');
      setSpinning([true, true, true]);
    } finally {
      placingRef.current = false;
    }
    const finalSymbols: [string, string, string] = demoMode
      ? pickDemoSlotReels(SYMBOLS, pickSymbol)
      : [pickSymbol(), pickSymbol(), pickSymbol()];

    window.setTimeout(() => {
      sfx.tick();
      setReels((prev) => [finalSymbols[0], prev[1], prev[2]]);
      setSpinning([false, true, true]);
    }, 550);

    window.setTimeout(() => {
      sfx.tick();
      setReels((prev) => [prev[0], finalSymbols[1], prev[2]]);
      setSpinning([false, false, true]);
    }, 950);

    window.setTimeout(async () => {
      setReels(finalSymbols);
      setSpinning([false, false, false]);

      const [a, b, c] = finalSymbols;
      if (a === b && b === c) {
        if (demoMode) recordDemoOutcome('slots', true);
        const mult = PAYTABLE[a] || 3;
        const payout = amt * mult;
        sfx.win();
        setMessage(`تطابق ثلاثي ${a}! ربحت ${fmtIQD(payout)} (${mult}x)`);
        await onSettleWin(payout, payout - amt, `السلوتس — 3×${a} (${mult}x)`);
        onToast(`ربحت ${fmtIQD(payout)}`, 'success');
      } else if (a === b || b === c || a === c) {
        if (demoMode) recordDemoOutcome('slots', true);
        const payout = Math.floor(amt * 1.5);
        sfx.win();
        setMessage(`تطابق ثنائي! ربحت ${fmtIQD(payout)} (1.5x)`);
        await onSettleWin(payout, payout - amt, `السلوتس — تطابق ثنائي`);
        onToast(`ربحت ${fmtIQD(payout)}`, 'success');
      } else {
        if (demoMode) recordDemoOutcome('slots', false);
        sfx.lose();
        setMessage('لا يوجد تطابق هذه المرة، جرّب مجدداً');
        await onRecordLoss(amt, `السلوتس — ${finalSymbols.join(' ')}`);
      }
    }, 1350);
  };

  return (
    <div className="studio-frame rounded-2xl p-4 sm:p-6 space-y-5">
      <div className="bg-navy-950/95 rounded-2xl p-6 sm:p-8 border border-amber-400/25 space-y-6">
        {/* Reels */}
        <div className="grid grid-cols-3 gap-3 sm:gap-5 max-w-md mx-auto">
          {reels.map((sym, idx) => (
            <div
              key={idx}
              className="aspect-square rounded-2xl bg-gradient-to-b from-[#173a66] via-[#102a4c] to-[#0b1e36] border-2 border-amber-400/50 flex items-center justify-center text-4xl sm:text-5xl overflow-hidden shadow-inner"
            >
              <span className={spinning[idx] ? 'animate-reel-spin select-none' : 'select-none'}>
                {spinning[idx] ? '🎰' : sym}
              </span>
            </div>
          ))}
        </div>

        <div className="text-center text-sm font-black text-amber-200">{message}</div>

        {/* Paytable */}
        <div className="flex items-center justify-center gap-4 flex-wrap text-xs font-mono text-slate-300 pt-3 border-t border-white/10">
          {Object.entries(PAYTABLE).map(([sym, mult]) => (
            <span key={sym} className="inline-flex items-center gap-1" dir="ltr">
              <span>{sym}</span>
              <span className="text-amber-300 font-bold">{mult}x</span>
            </span>
          ))}
        </div>
      </div>

      {/* Controls */}
      <div className="flex flex-col sm:flex-row items-stretch sm:items-end justify-center gap-3 max-w-lg mx-auto">
        <div className="flex-1 space-y-1.5">
          <label className="text-xs text-slate-300 font-bold block">مبلغ الرهان (IQD)</label>
          <input
            type="number"
            min={250}
            step={250}
            disabled={isAnySpinning}
            value={bet}
            onChange={(e) => setBet(Math.max(250, Number(e.target.value)))}
            className="w-full bg-navy-950 border border-white/15 rounded-xl px-3.5 py-2.5 text-sm text-white font-mono tabular-nums outline-none focus:border-sky-400"
          />
        </div>
        <button
          type="button"
          disabled={isAnySpinning}
          onClick={() => void spin()}
          className="crash-orange-btn text-white font-black text-sm px-10 py-3 rounded-xl disabled:opacity-60 whitespace-nowrap"
        >
          {isAnySpinning ? 'جارٍ التدوير...' : 'تدوير البكرات'}
        </button>
      </div>
    </div>
  );
}
