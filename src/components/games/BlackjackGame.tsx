import { useEffect, useRef, useState } from 'react';
import { Layers, RotateCcw } from 'lucide-react';
import type { PlayingCard } from '../../types';
import { calcBlackjackTotal, createShuffledDeck } from '../../lib/cards';
import { fmtIQD, sfx } from '../../lib/db';
import {
  pickDemoDealerCardIndex,
  recordDemoOutcome,
  shouldDemoWin,
} from '../../lib/demoAi';
import { Blackjack3DStage, type BlackjackOutcome } from './Blackjack3DStage';

interface BlackjackGameProps {
  balance: number;
  demoMode?: boolean;
  onDeduct: (amount: number) => Promise<boolean>;
  onSettleWin: (payout: number, netDelta: number, note: string) => Promise<void>;
  onRecordLoss: (bet: number, note: string) => Promise<void>;
  onToast: (msg: string, type?: 'info' | 'success' | 'error') => void;
}

type Stage = 'betting' | 'playing' | 'revealing' | 'done';

const QUICK_CHIPS = [250, 1000, 2000, 5000, 10000];

export function BlackjackGame({
  balance,
  demoMode = false,
  onDeduct,
  onSettleWin,
  onRecordLoss,
  onToast,
}: BlackjackGameProps) {
  const [stage, setStage] = useState<Stage>('betting');
  const [roundId, setRoundId] = useState(0);
  const [bet, setBet] = useState(1000);
  const [activeBet, setActiveBet] = useState(0);
  const [deck, setDeck] = useState<PlayingCard[]>([]);
  const [playerHand, setPlayerHand] = useState<PlayingCard[]>([]);
  const [dealerHand, setDealerHand] = useState<PlayingCard[]>([]);
  const [revealHole, setRevealHole] = useState(false);
  const [outcome, setOutcome] = useState<BlackjackOutcome>('none');
  const [message, setMessage] = useState('اختر مبلغ الرهان واضغط توزيع الأوراق');

  const timerIdsRef = useRef<number[]>([]);
  const mountedRef = useRef(true);
  const demoWantWinRef = useRef(true);
  const placingRef = useRef(false);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      timerIdsRef.current.forEach((id) => window.clearTimeout(id));
      timerIdsRef.current = [];
    };
  }, []);

  const scheduleStep = (fn: () => void, ms: number) => {
    const id = window.setTimeout(() => {
      if (mountedRef.current) fn();
    }, ms);
    timerIdsRef.current.push(id);
  };

  const clearScheduled = () => {
    timerIdsRef.current.forEach((id) => window.clearTimeout(id));
    timerIdsRef.current = [];
  };

  const settle = async (
    finalPlayer: PlayingCard[],
    finalDealer: PlayingCard[],
    wager: number,
    natural = false
  ) => {
    const pTotal = calcBlackjackTotal(finalPlayer);
    const dTotal = calcBlackjackTotal(finalDealer);
    setRevealHole(true);
    setStage('done');

    if (pTotal > 21) {
      if (demoMode) recordDemoOutcome('blackjack', false);
      setOutcome('lose');
      sfx.lose();
      setMessage(`تجاوزت 21 (${pTotal}) · خسرت الجولة`);
      await onRecordLoss(wager, `ورق 21 — تجاوز (${pTotal})`);
      return;
    }
    if (natural && dTotal !== 21) {
      if (demoMode) recordDemoOutcome('blackjack', true);
      const payout = Math.floor(wager * 2.5);
      setOutcome('blackjack');
      sfx.win();
      setMessage(`بلاك جاك طبيعي! ربحت ${fmtIQD(payout)}`);
      await onSettleWin(payout, payout - wager, 'ورق 21 — بلاك جاك 3:2');
      onToast(`بلاك جاك! +${fmtIQD(payout)}`, 'success');
      return;
    }
    if (dTotal > 21 || pTotal > dTotal) {
      if (demoMode) recordDemoOutcome('blackjack', true);
      const payout = wager * 2;
      setOutcome('win');
      sfx.win();
      setMessage(`فزت (${pTotal} مقابل ${dTotal}) · ربحت ${fmtIQD(payout)}`);
      await onSettleWin(payout, payout - wager, `ورق 21 — فوز (${pTotal} ضد ${dTotal})`);
      onToast(`ربحت ${fmtIQD(payout)}`, 'success');
      return;
    }
    if (pTotal === dTotal) {
      setOutcome('push');
      sfx.click();
      setMessage(`تعادل (${pTotal} - ${dTotal}) · تم إرجاع الرهان`);
      await onSettleWin(wager, 0, `ورق 21 — تعادل (${pTotal})`);
      return;
    }
    if (demoMode) recordDemoOutcome('blackjack', false);
    setOutcome('lose');
    sfx.lose();
    setMessage(`فاز الموزع (${dTotal} مقابل ${pTotal})`);
    await onRecordLoss(wager, `ورق 21 — خسارة (${pTotal} ضد ${dTotal})`);
  };

  const deal = async () => {
    if (placingRef.current || stage === 'playing' || stage === 'revealing') return;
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
      clearScheduled();
      sfx.card();
    } finally {
      placingRef.current = false;
    }
    let d = createShuffledDeck();
    let pHand = [d.pop()!, d.pop()!];
    let dHand = [d.pop()!, d.pop()!];

    if (demoMode) {
      const wantWin = shouldDemoWin('blackjack');
      demoWantWinRef.current = wantWin;
      for (let attempt = 0; attempt < 10; attempt++) {
        const pt = calcBlackjackTotal(pHand);
        const dt = calcBlackjackTotal(dHand);
        if (wantWin && pt >= 16 && pt <= 21 && dt < 20) break;
        if (!wantWin && pt <= 16 && dt >= 14) break;
        d = createShuffledDeck();
        pHand = [d.pop()!, d.pop()!];
        dHand = [d.pop()!, d.pop()!];
      }
    }

    setDeck(d);
    setPlayerHand(pHand);
    setDealerHand(dHand);
    setActiveBet(amt);
    setRevealHole(false);
    setOutcome('none');
    setRoundId((r) => r + 1);
    setStage('playing');
    setMessage('دورك: اسحب ورقة أو توقف');

    if (calcBlackjackTotal(pHand) === 21) {
      setStage('revealing');
      setMessage('بلاك جاك! جارٍ كشف ورقة الموزع...');
      scheduleStep(() => {
        setRevealHole(true);
        sfx.card();
      }, 650);
      scheduleStep(() => {
        void settle(pHand, dHand, amt, true);
      }, 1250);
    }
  };

  const runDealerTurn = (
    finalPlayer: PlayingCard[],
    startDealer: PlayingCard[],
    curDeck: PlayingCard[],
    wager: number
  ) => {
    setStage('revealing');
    setRevealHole(true);
    sfx.card();
    setMessage('جارٍ كشف أوراق الموزع...');

    const nextDeck = [...curDeck];
    const workingDealer = [...startDealer];

    const drawNext = () => {
      if (calcBlackjackTotal(workingDealer) < 17 && nextDeck.length > 0) {
        let nextCard: PlayingCard;
        if (demoMode) {
          const pVal = calcBlackjackTotal(finalPlayer);
          const pickIdx = pickDemoDealerCardIndex(
            nextDeck,
            workingDealer,
            pVal,
            demoWantWinRef.current,
            calcBlackjackTotal
          );
          nextCard = pickIdx >= 0 ? nextDeck.splice(pickIdx, 1)[0] : nextDeck.pop()!;
        } else {
          nextCard = nextDeck.pop()!;
        }
        workingDealer.push(nextCard);
        setDeck([...nextDeck]);
        setDealerHand([...workingDealer]);
        sfx.card();
        scheduleStep(drawNext, 620);
      } else {
        scheduleStep(() => {
          void settle(finalPlayer, workingDealer, wager);
        }, 420);
      }
    };

    scheduleStep(drawNext, 620);
  };

  const hit = async () => {
    if (stage !== 'playing') return;
    sfx.card();
    const nextDeck = [...deck];
    const nextPlayer = [...playerHand, nextDeck.pop()!];
    setDeck(nextDeck);
    setPlayerHand(nextPlayer);

    const total = calcBlackjackTotal(nextPlayer);
    if (total > 21) {
      await settle(nextPlayer, dealerHand, activeBet);
    } else if (total === 21) {
      runDealerTurn(nextPlayer, dealerHand, nextDeck, activeBet);
    }
  };

  const doubleDown = async () => {
    if (placingRef.current || stage !== 'playing' || playerHand.length !== 2) return;
    if (activeBet > balance) {
      onToast('الرصيد غير كافٍ للمضاعفة', 'error');
      return;
    }
    placingRef.current = true;
    try {
      const ok = await onDeduct(activeBet);
      if (!ok) return;
      sfx.card();
      setStage('revealing');
    } finally {
      placingRef.current = false;
    }
    const nextDeck = [...deck];
    const nextPlayer = [...playerHand, nextDeck.pop()!];
    const doubled = activeBet * 2;
    setDeck(nextDeck);
    setPlayerHand(nextPlayer);
    setActiveBet(doubled);

    if (calcBlackjackTotal(nextPlayer) > 21) {
      scheduleStep(() => {
        void settle(nextPlayer, dealerHand, doubled);
      }, 480);
    } else {
      scheduleStep(() => {
        runDealerTurn(nextPlayer, dealerHand, nextDeck, doubled);
      }, 520);
    }
  };

  const stand = () => {
    if (stage !== 'playing') return;
    runDealerTurn(playerHand, dealerHand, deck, activeBet);
  };

  const pTotal = calcBlackjackTotal(playerHand);
  const dTotal =
    !revealHole && dealerHand.length > 0
      ? dealerHand[0].rank === 'A'
        ? 11
        : dealerHand[0].value
      : calcBlackjackTotal(dealerHand);

  return (
    <div className="studio-frame rounded-2xl p-3.5 sm:p-5 space-y-3.5">
      {/* 3D Realistic Casino Table */}
      <div className="rounded-2xl overflow-hidden border border-amber-400/20 bg-[#050c16] shadow-2xl">
        {/* Compact score strip above canvas */}
        <div className="px-4 py-2 bg-navy-950 border-b border-white/10 flex items-center justify-between text-xs font-bold">
          <div className="flex items-center gap-2">
            <span className="text-slate-400">الموزع:</span>
            <span className="font-mono tabular-nums px-2 py-0.5 rounded-md bg-navy-900 text-amber-300 border border-white/10">
              {dealerHand.length > 0 ? (revealHole ? dTotal : `${dTotal} + ?`) : '—'}
            </span>
          </div>

          <div className="flex items-center gap-1.5 text-slate-400 text-[11px] hidden sm:flex">
            <Layers className="w-3.5 h-3.5 text-amber-300" />
            <span>طاولة بلاك جاك 21</span>
          </div>

          <div className="flex items-center gap-2">
            <span className="text-slate-400">أوراقك:</span>
            <span
              className={`font-mono tabular-nums px-2 py-0.5 rounded-md border ${
                playerHand.length === 0
                  ? 'bg-navy-900 text-slate-400 border-white/10'
                  : pTotal > 21
                    ? 'bg-rose-500/20 text-rose-300 border-rose-400/30'
                    : pTotal === 21
                      ? 'bg-amber-400/20 text-amber-300 border-amber-400/30'
                      : 'bg-emerald-500/20 text-emerald-300 border-emerald-400/30'
              }`}
            >
              {playerHand.length > 0 ? pTotal : '—'}
            </span>
          </div>
        </div>

        {/* Unobstructed WebGL 3D Canvas */}
        <div className="relative w-full h-72 sm:h-96">
          <Blackjack3DStage
            roundId={roundId}
            dealerHand={dealerHand}
            playerHand={playerHand}
            revealDealerHole={revealHole}
            activeBet={activeBet}
            outcome={outcome}
          />
        </div>

        {/* Prominent Hand Totals Bar right below 3D table */}
        <div className="px-3.5 py-2.5 bg-navy-950 border-t border-white/10 space-y-2">
          <div className="grid grid-cols-2 gap-2.5">
            <div className="rounded-xl bg-navy-900/90 border border-white/10 px-3 py-2 flex items-center justify-between">
              <div>
                <div className="text-[11px] text-slate-400 font-bold">مجموع أوراقك</div>
                <div className="text-[10px] text-slate-500">
                  {playerHand.length > 0 ? `${playerHand.length} أوراق` : 'لم يتم التوزيع'}
                  {playerHand.length > 0 && pTotal === 21 ? ' • 21!' : ''}
                  {pTotal > 21 ? ' • تجاوزت' : ''}
                </div>
              </div>
              <div
                dir="ltr"
                className={`font-mono font-black text-2xl tabular-nums leading-none ${
                  playerHand.length === 0
                    ? 'text-slate-500'
                    : pTotal > 21
                      ? 'text-rose-400'
                      : pTotal === 21
                        ? 'text-amber-300'
                        : 'text-emerald-400'
                }`}
              >
                {playerHand.length > 0 ? pTotal : '—'}
              </div>
            </div>

            <div className="rounded-xl bg-navy-900/90 border border-white/10 px-3 py-2 flex items-center justify-between">
              <div>
                <div className="text-[11px] text-slate-400 font-bold">مجموع الموزع</div>
                <div className="text-[10px] text-slate-500">
                  {dealerHand.length > 0
                    ? revealHole
                      ? `${dealerHand.length} أوراق`
                      : 'ورقة واحدة مخفية'
                    : 'لم يتم التوزيع'}
                </div>
              </div>
              <div
                dir="ltr"
                className={`font-mono font-black text-2xl tabular-nums leading-none ${
                  dealerHand.length === 0
                    ? 'text-slate-500'
                    : revealHole && dTotal > 21
                      ? 'text-emerald-400'
                      : 'text-amber-300'
                }`}
              >
                {dealerHand.length > 0 ? (revealHole ? dTotal : `${dTotal}+?`) : '—'}
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 text-xs pt-0.5">
            <span
              className={`font-black ${
                outcome === 'win' || outcome === 'blackjack'
                  ? 'text-emerald-400'
                  : outcome === 'lose'
                    ? 'text-rose-400'
                    : outcome === 'push'
                      ? 'text-sky-300'
                      : 'text-amber-200'
              }`}
            >
              {message}
            </span>
            {activeBet > 0 && (
              <span className="font-mono font-bold text-slate-300 tabular-nums">
                الرهان الحالي: {fmtIQD(activeBet)}
              </span>
            )}
          </div>
        </div>
      </div>

      {/* Controls immediately below the 3D table */}
      {stage === 'playing' || stage === 'revealing' ? (
        <div className="grid grid-cols-3 gap-2.5">
          <button
            type="button"
            disabled={stage !== 'playing'}
            onClick={() => void hit()}
            className="crash-cash-btn disabled:opacity-50 text-white font-black text-sm py-3.5 rounded-xl shadow-lg"
          >
            سحب ورقة
          </button>
          <button
            type="button"
            disabled={stage !== 'playing'}
            onClick={stand}
            className="crash-orange-btn disabled:opacity-50 text-white font-black text-sm py-3.5 rounded-xl shadow-lg"
          >
            توقف
          </button>
          <button
            type="button"
            disabled={stage !== 'playing' || playerHand.length !== 2}
            onClick={() => void doubleDown()}
            className="bg-sky-500 hover:bg-sky-400 disabled:opacity-45 text-navy-950 font-black text-sm py-3.5 rounded-xl shadow-lg"
          >
            مضاعفة
          </button>
        </div>
      ) : (
        <div className="rounded-2xl bg-navy-950/75 border border-white/10 p-3 space-y-2.5">
          <button
            type="button"
            onClick={() => void deal()}
            className="w-full crash-orange-btn text-white font-black text-base py-3.5 rounded-xl flex items-center justify-center gap-2 shadow-lg"
          >
            {stage === 'done' ? <RotateCcw className="w-5 h-5" /> : <Layers className="w-5 h-5" />}
            <span>{stage === 'done' ? 'جولة جديدة' : 'توزيع الأوراق'}</span>
          </button>

          <div className="grid grid-cols-1 sm:grid-cols-12 gap-2.5 items-center">
            <div className="sm:col-span-6 flex items-center gap-2">
              <label className="text-xs text-slate-300 font-bold shrink-0">الرهان:</label>
              <input
                type="number"
                min={250}
                step={250}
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
                  onClick={() => {
                    sfx.click();
                    setBet(chip);
                  }}
                  className={`shrink-0 px-2.5 py-2 rounded-xl text-[11px] font-bold border whitespace-nowrap transition ${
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
      )}
    </div>
  );
}
