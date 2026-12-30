import { useRef, useState } from 'react';
import type { PlayingCard } from '../../types';
import { calcBaccaratTotal, createShuffledDeck } from '../../lib/cards';
import { fmtIQD, sfx } from '../../lib/db';
import { recordDemoOutcome, shouldDemoWin } from '../../lib/demoAi';
import { PlayingCardView } from '../PlayingCardView';

interface BaccaratGameProps {
  balance: number;
  demoMode?: boolean;
  onDeduct: (amount: number) => Promise<boolean>;
  onSettleWin: (payout: number, netDelta: number, note: string) => Promise<void>;
  onRecordLoss: (bet: number, note: string) => Promise<void>;
  onToast: (msg: string, type?: 'info' | 'success' | 'error') => void;
}

type Side = 'player' | 'banker' | 'tie';

export function BaccaratGame({
  balance,
  demoMode = false,
  onDeduct,
  onSettleWin,
  onRecordLoss,
  onToast,
}: BaccaratGameProps) {
  const [bet, setBet] = useState(2000);
  const [side, setSide] = useState<Side>('player');
  const [playerHand, setPlayerHand] = useState<PlayingCard[]>([]);
  const [bankerHand, setBankerHand] = useState<PlayingCard[]>([]);
  const [result, setResult] = useState('اختر الرهان: اللاعب أو المصرف أو التعادل');
  const placingRef = useRef(false);

  const deal = async () => {
    if (placingRef.current) return;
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
      const rollRound = () => {
        const d = createShuffledDeck();
        const p: PlayingCard[] = [d.pop()!, d.pop()!];
        const b: PlayingCard[] = [d.pop()!, d.pop()!];
        let ps = calcBaccaratTotal(p);
        let bs = calcBaccaratTotal(b);
        if (ps < 8 && bs < 8) {
          if (ps <= 5) {
            p.push(d.pop()!);
            ps = calcBaccaratTotal(p);
          }
          if (bs <= 5) {
            b.push(d.pop()!);
            bs = calcBaccaratTotal(b);
          }
        }
        const w: Side = ps > bs ? 'player' : bs > ps ? 'banker' : 'tie';
        return { p, b, ps, bs, w };
      };

      let dealt = rollRound();
      if (demoMode) {
        const wantWin = shouldDemoWin('baccarat');
        const maxAttempts = side === 'tie' && wantWin ? 140 : 28;
        for (let i = 0; i < maxAttempts; i++) {
          const matches = wantWin ? dealt.w === side : dealt.w !== side && dealt.w !== 'tie';
          if (matches) break;
          dealt = rollRound();
        }
      }

      const { p: pHand, b: bHand, ps: pScore, bs: bScore, w: winner } = dealt;
      setPlayerHand(pHand);
      setBankerHand(bHand);

      const winnerLabel =
        winner === 'player' ? 'اللاعب' : winner === 'banker' ? 'المصرف' : 'التعادل';

      if (side === winner) {
        if (demoMode) recordDemoOutcome('baccarat', true);
        const mult = winner === 'tie' ? 8 : winner === 'banker' ? 1.95 : 2;
        const payout = Math.floor(amt * mult);
        sfx.win();
        setResult(`فاز ${winnerLabel} (${pScore} - ${bScore}) · ربحت ${fmtIQD(payout)}`);
        await onSettleWin(payout, payout - amt, `الباكارات — فوز ${winnerLabel} (${mult}x)`);
        onToast(`ربحت ${fmtIQD(payout)}`, 'success');
      } else if (winner === 'tie' && side !== 'tie') {
        sfx.click();
        setResult(`تعادل (${pScore} - ${bScore}) · تم إرجاع رهانك`);
        await onSettleWin(amt, 0, 'الباكارات — تعادل (إرجاع الرهان)');
      } else {
        if (demoMode) recordDemoOutcome('baccarat', false);
        sfx.lose();
        setResult(`فاز ${winnerLabel} (${pScore} - ${bScore}) · خسرت الجولة`);
        await onRecordLoss(amt, `الباكارات — خسارة أمام ${winnerLabel}`);
      }
    } finally {
      placingRef.current = false;
    }
  };

  return (
    <div className="studio-frame rounded-2xl p-4 sm:p-6 space-y-5">
      <div className="felt-table rounded-2xl p-5 sm:p-7 space-y-6">
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-6">
          {/* Player */}
          <div className="flex flex-col items-center gap-2.5">
            <div className="text-xs font-black text-sky-300 flex items-center gap-2">
              <span>اللاعب</span>
              {playerHand.length > 0 && (
                <span className="font-mono text-white text-sm">
                  ({calcBaccaratTotal(playerHand)})
                </span>
              )}
            </div>
            <div className="flex items-center justify-center gap-2 min-h-[86px]">
              {playerHand.length === 0 ? (
                <PlayingCardView hidden />
              ) : (
                playerHand.map((c, i) => <PlayingCardView key={i} card={c} />)
              )}
            </div>
          </div>

          {/* Banker */}
          <div className="flex flex-col items-center gap-2.5">
            <div className="text-xs font-black text-amber-300 flex items-center gap-2">
              <span>المصرف</span>
              {bankerHand.length > 0 && (
                <span className="font-mono text-white text-sm">
                  ({calcBaccaratTotal(bankerHand)})
                </span>
              )}
            </div>
            <div className="flex items-center justify-center gap-2 min-h-[86px]">
              {bankerHand.length === 0 ? (
                <PlayingCardView hidden />
              ) : (
                bankerHand.map((c, i) => <PlayingCardView key={i} card={c} />)
              )}
            </div>
          </div>
        </div>

        <div className="text-center">
          <span className="inline-block px-4 py-1.5 rounded-xl bg-navy-950/75 border border-white/10 text-xs sm:text-sm font-black text-amber-200">
            {result}
          </span>
        </div>
      </div>

      {/* Bet controls */}
      <div className="grid grid-cols-3 gap-2 max-w-md mx-auto text-xs font-black">
        {(
          [
            { id: 'player', label: 'اللاعب', mult: '2x' },
            { id: 'tie', label: 'تعادل', mult: '8x' },
            { id: 'banker', label: 'المصرف', mult: '1.95x' },
          ] as { id: Side; label: string; mult: string }[]
        ).map((opt) => (
          <button
            key={opt.id}
            type="button"
            onClick={() => setSide(opt.id)}
            className={`py-3 rounded-xl border transition-colors flex flex-col items-center gap-0.5 ${
              side === opt.id
                ? 'bg-amber-400 text-navy-950 border-amber-300'
                : 'bg-navy-950 text-slate-200 border-white/10 hover:border-sky-400/40'
            }`}
          >
            <span>{opt.label}</span>
            <span className="font-mono text-[11px] opacity-90" dir="ltr">
              {opt.mult}
            </span>
          </button>
        ))}
      </div>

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
          onClick={() => void deal()}
          className="crash-orange-btn text-white font-black text-sm px-8 py-3 rounded-xl whitespace-nowrap"
        >
          توزيع الأوراق
        </button>
      </div>
    </div>
  );
}
