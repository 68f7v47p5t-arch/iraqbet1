import { useRef, useState } from 'react';
import { fmtIQD, sfx } from '../../lib/db';
import { pickDemoRouletteIndex, recordDemoOutcome } from '../../lib/demoAi';

interface RouletteGameProps {
  balance: number;
  demoMode?: boolean;
  onDeduct: (amount: number) => Promise<boolean>;
  onSettleWin: (payout: number, netDelta: number, note: string) => Promise<void>;
  onRecordLoss: (bet: number, note: string) => Promise<void>;
  onToast: (msg: string, type?: 'info' | 'success' | 'error') => void;
}

type BetType = 'red' | 'black' | 'even' | 'odd' | 'low' | 'high' | 'zero';

const RED_NUMBERS = new Set([1, 3, 5, 7, 9, 12, 14, 16, 18, 19, 21, 23, 25, 27, 30, 32, 34, 36]);
const WHEEL_ORDER = [
  0, 32, 15, 19, 4, 21, 2, 25, 17, 34, 6, 27, 13, 36, 11, 30, 8, 23, 10, 5, 24, 16, 33, 1, 20, 14,
  31, 9, 22, 18, 29, 7, 28, 12, 35, 3, 26,
];

const BET_OPTIONS: { id: BetType; label: string; mult: number; style: string }[] = [
  { id: 'red', label: 'أحمر', mult: 2, style: 'bg-rose-600/90 border-rose-400/40 text-white' },
  { id: 'black', label: 'أسود', mult: 2, style: 'bg-slate-900 border-slate-500/40 text-white' },
  { id: 'even', label: 'زوجي', mult: 2, style: 'bg-navy-800 border-sky-300/30 text-slate-100' },
  { id: 'odd', label: 'فردي', mult: 2, style: 'bg-navy-800 border-sky-300/30 text-slate-100' },
  { id: 'low', label: '1 - 18', mult: 2, style: 'bg-navy-800 border-sky-300/30 text-slate-100' },
  { id: 'high', label: '19 - 36', mult: 2, style: 'bg-navy-800 border-sky-300/30 text-slate-100' },
  { id: 'zero', label: 'صفر (0)', mult: 35, style: 'bg-emerald-600 border-emerald-300/40 text-white' },
];

function getColorClass(n: number): string {
  if (n === 0) return 'bg-emerald-600 text-white';
  return RED_NUMBERS.has(n) ? 'bg-rose-600 text-white' : 'bg-slate-900 text-slate-100';
}

function isWinningBet(type: BetType, n: number): boolean {
  if (type === 'zero') return n === 0;
  if (n === 0) return false;
  if (type === 'red') return RED_NUMBERS.has(n);
  if (type === 'black') return !RED_NUMBERS.has(n);
  if (type === 'even') return n % 2 === 0;
  if (type === 'odd') return n % 2 === 1;
  if (type === 'low') return n >= 1 && n <= 18;
  return n >= 19 && n <= 36;
}

export function RouletteGame({
  balance,
  demoMode = false,
  onDeduct,
  onSettleWin,
  onRecordLoss,
  onToast,
}: RouletteGameProps) {
  const [bet, setBet] = useState(1000);
  const [betType, setBetType] = useState<BetType>('red');
  const [spinning, setSpinning] = useState(false);
  const [rotation, setRotation] = useState(0);
  const [lastNumber, setLastNumber] = useState<number | null>(null);
  const [resultText, setResultText] = useState('اختر نوع الرهان واضغط تدوير');
  const [recent, setRecent] = useState<number[]>([7, 0, 22, 14, 31, 9]);
  const placingRef = useRef(false);

  const spin = async () => {
    if (placingRef.current || spinning) return;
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
      setSpinning(true);
      setResultText('العجلة تدور...');
    } finally {
      placingRef.current = false;
    }

    const winIndex = demoMode
      ? pickDemoRouletteIndex(betType, WHEEL_ORDER, isWinningBet)
      : Math.floor(Math.random() * WHEEL_ORDER.length);
    const winningNum = WHEEL_ORDER[winIndex];
    const sliceDeg = 360 / WHEEL_ORDER.length;
    const targetDeg = 360 - winIndex * sliceDeg;
    const nextRotation = rotation + 1440 + ((targetDeg - (rotation % 360) + 360) % 360);
    setRotation(nextRotation);

    window.setTimeout(async () => {
      setSpinning(false);
      setLastNumber(winningNum);
      setRecent((prev) => [winningNum, ...prev].slice(0, 8));
      const option = BET_OPTIONS.find((b) => b.id === betType)!;
      const won = isWinningBet(betType, winningNum);
      if (demoMode) {
        recordDemoOutcome('roulette', won);
      }
      const payout = won ? amt * option.mult : 0;
      const colorName = winningNum === 0 ? 'أخضر' : RED_NUMBERS.has(winningNum) ? 'أحمر' : 'أسود';

      if (won) {
        sfx.win();
        setResultText(`الرقم ${winningNum} (${colorName}) · ربحت ${fmtIQD(payout)}`);
        await onSettleWin(payout, payout - amt, `الروليت — ${winningNum} (${option.label})`);
        onToast(`ربحت ${fmtIQD(payout)}`, 'success');
      } else {
        sfx.lose();
        setResultText(`الرقم ${winningNum} (${colorName}) · لم يحالفك الحظ`);
        await onRecordLoss(amt, `الروليت — ${winningNum} (${option.label})`);
      }
    }, 2200);
  };

  return (
    <div className="studio-frame rounded-2xl p-4 sm:p-6 space-y-5">
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-center">
        {/* Wheel */}
        <div className="lg:col-span-5 flex flex-col items-center justify-center gap-3">
          <div className="relative w-60 h-60 sm:w-64 sm:h-64 flex items-center justify-center">
            {/* Pointer */}
            <div className="absolute -top-2 z-10 w-0 h-0 border-l-[10px] border-r-[10px] border-t-[16px] border-l-transparent border-r-transparent border-t-amber-300" />
            <div
              className="w-full h-full rounded-full border-4 border-amber-400/70 shadow-[0_12px_36px_rgba(0,0,0,0.55)] overflow-hidden"
              style={{
                transform: `rotate(${rotation}deg)`,
                transition: spinning ? 'transform 2.2s cubic-bezier(0.16, 1, 0.3, 1)' : 'none',
              }}
            >
              <svg viewBox="0 0 200 200" className="w-full h-full">
                {WHEEL_ORDER.map((num, idx) => {
                  const angle = (360 / WHEEL_ORDER.length) * idx - 90;
                  const nextAngle = (360 / WHEEL_ORDER.length) * (idx + 1) - 90;
                  const r = 98;
                  const rad1 = (angle * Math.PI) / 180;
                  const rad2 = (nextAngle * Math.PI) / 180;
                  const x1 = 100 + r * Math.cos(rad1);
                  const y1 = 100 + r * Math.sin(rad1);
                  const x2 = 100 + r * Math.cos(rad2);
                  const y2 = 100 + r * Math.sin(rad2);
                  const fill =
                    num === 0 ? '#059669' : RED_NUMBERS.has(num) ? '#dc2626' : '#0f172a';
                  const midRad = ((angle + nextAngle) / 2) * (Math.PI / 180);
                  const tx = 100 + 78 * Math.cos(midRad);
                  const ty = 100 + 78 * Math.sin(midRad);
                  return (
                    <g key={num}>
                      <path
                        d={`M100,100 L${x1},${y1} A${r},${r} 0 0,1 ${x2},${y2} Z`}
                        fill={fill}
                        stroke="#fbbf24"
                        strokeWidth="0.6"
                      />
                      <text
                        x={tx}
                        y={ty}
                        fill="#f8fafc"
                        fontSize="6.5"
                        fontWeight="800"
                        textAnchor="middle"
                        dominantBaseline="central"
                        transform={`rotate(${(angle + nextAngle) / 2 + 90}, ${tx}, ${ty})`}
                      >
                        {num}
                      </text>
                    </g>
                  );
                })}
                <circle cx="100" cy="100" r="30" fill="#102a4c" stroke="#fbbf24" strokeWidth="2.5" />
                <circle cx="100" cy="100" r="10" fill="#fbbf24" />
              </svg>
            </div>
            {lastNumber !== null && !spinning && (
              <div
                className={`absolute w-14 h-14 rounded-full flex items-center justify-center text-xl font-black font-mono border-2 border-amber-300 shadow-lg ${getColorClass(
                  lastNumber
                )}`}
              >
                {lastNumber}
              </div>
            )}
          </div>
          <div className="text-xs font-bold text-amber-200 text-center">{resultText}</div>
        </div>

        {/* Betting panel */}
        <div className="lg:col-span-7 space-y-4">
          <div className="flex items-center gap-2 flex-wrap text-xs">
            <span className="text-slate-400">آخر الأرقام:</span>
            {recent.map((n, i) => (
              <span
                key={`${n}-${i}`}
                className={`w-7 h-7 rounded-lg inline-flex items-center justify-center font-mono font-bold text-[11px] tabular-nums ${getColorClass(
                  n
                )}`}
              >
                {n}
              </span>
            ))}
          </div>

          <div className="space-y-2">
            <div className="text-xs text-slate-300 font-bold">اختر منطقة الرهان</div>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
              {BET_OPTIONS.map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  disabled={spinning}
                  onClick={() => {
                    sfx.click();
                    setBetType(opt.id);
                  }}
                  className={`py-2.5 px-3 rounded-xl border text-xs font-black transition-all flex items-center justify-between ${
                    opt.style
                  } ${
                    betType === opt.id
                      ? 'ring-2 ring-amber-300 ring-offset-2 ring-offset-navy-950 scale-[1.02]'
                      : 'opacity-80 hover:opacity-100'
                  }`}
                >
                  <span>{opt.label}</span>
                  <span className="font-mono text-amber-200" dir="ltr">
                    {opt.mult}x
                  </span>
                </button>
              ))}
            </div>
          </div>

          <div className="flex flex-col sm:flex-row gap-3 items-stretch sm:items-end">
            <div className="flex-1 space-y-1.5">
              <label className="text-xs text-slate-300 font-bold block">مبلغ الرهان (IQD)</label>
              <input
                type="number"
                min={250}
                step={250}
                disabled={spinning}
                value={bet}
                onChange={(e) => setBet(Math.max(250, Number(e.target.value)))}
                className="w-full bg-navy-950 border border-white/15 rounded-xl px-3.5 py-2.5 text-sm text-white font-mono tabular-nums outline-none focus:border-sky-400"
              />
            </div>
            <button
              type="button"
              disabled={spinning}
              onClick={() => void spin()}
              className="crash-orange-btn text-white font-black text-sm px-8 py-3 rounded-xl disabled:opacity-60 whitespace-nowrap"
            >
              {spinning ? 'جارٍ التدوير...' : 'تدوير العجلة'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
