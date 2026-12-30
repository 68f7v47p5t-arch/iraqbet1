import { useCallback, useEffect, useRef, useState } from 'react';
import {
  ArrowDownRight,
  ArrowUpRight,
  RefreshCw,
  TrendingDown,
  TrendingUp,
} from 'lucide-react';
import { fmtIQD, sfx } from '../lib/db';

interface MarketTicker {
  symbol: string;
  label: string;
  base: string;
  nameAr: string;
  decimals: number;
  price: number;
  changePct: number;
  high24h: number;
  low24h: number;
  volume: number;
}

interface Candle {
  time: number;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
}

type TradeSide = 'long' | 'short';
type Timeframe = '1m' | '5m' | '15m' | '1h';

interface OpenPosition {
  id: string;
  symbol: string;
  label: string;
  decimals: number;
  side: TradeSide;
  margin: number;
  leverage: number;
  entryPrice: number;
  openedAt: number;
}

interface ClosedPosition {
  id: string;
  symbol: string;
  label: string;
  decimals: number;
  side: TradeSide;
  margin: number;
  leverage: number;
  entryPrice: number;
  exitPrice: number;
  pnl: number;
  liquidated?: boolean;
  closedAt: number;
}

interface StoredTrades {
  open: OpenPosition[];
  closed: ClosedPosition[];
}

interface TradingViewProps {
  phone: string;
  balance: number;
  onDeduct: (amount: number) => Promise<boolean>;
  onSettleWin: (payout: number, netDelta: number, note: string) => Promise<void>;
  onRecordLoss: (bet: number, note: string) => Promise<void>;
  onToast: (msg: string, type?: 'info' | 'success' | 'error') => void;
}

const LEVERAGES = [1, 5, 10, 20];
const PRESET_MARGINS = [1000, 5000, 10000, 25000, 50000];
const TIMEFRAMES: { id: Timeframe; label: string }[] = [
  { id: '1m', label: '1د' },
  { id: '5m', label: '5د' },
  { id: '15m', label: '15د' },
  { id: '1h', label: '1س' },
];

const storageKeyFor = (phone: string) => `IraqBet_Trades_${phone}`;

function loadTrades(phone: string): StoredTrades {
  try {
    const raw = localStorage.getItem(storageKeyFor(phone));
    if (!raw) return { open: [], closed: [] };
    const parsed = JSON.parse(raw) as Partial<StoredTrades>;
    return {
      open: Array.isArray(parsed.open) ? parsed.open : [],
      closed: Array.isArray(parsed.closed) ? parsed.closed : [],
    };
  } catch {
    return { open: [], closed: [] };
  }
}

function saveTrades(phone: string, data: StoredTrades): void {
  try {
    localStorage.setItem(storageKeyFor(phone), JSON.stringify(data));
  } catch {
    // Ignore storage quota errors
  }
}

function calcPnl(pos: OpenPosition, currentPrice: number): { pnl: number; roePct: number; liquidated: boolean } {
  if (!currentPrice || !pos.entryPrice) return { pnl: 0, roePct: 0, liquidated: false };
  const dir = pos.side === 'long' ? 1 : -1;
  const movePct = ((currentPrice - pos.entryPrice) / pos.entryPrice) * dir;
  const rawPnl = Math.round(pos.margin * pos.leverage * movePct);
  if (rawPnl <= -pos.margin) {
    return { pnl: -pos.margin, roePct: -100, liquidated: true };
  }
  return {
    pnl: rawPnl,
    roePct: movePct * pos.leverage * 100,
    liquidated: false,
  };
}

function fmtPrice(price: number, decimals = 2): string {
  if (!Number.isFinite(price) || price <= 0) return '--';
  return price.toLocaleString('en-US', {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  });
}

function fmtVolume(vol: number): string {
  if (vol >= 1_000_000_000) return `${(vol / 1_000_000_000).toFixed(2)}B`;
  if (vol >= 1_000_000) return `${(vol / 1_000_000).toFixed(1)}M`;
  if (vol >= 1_000) return `${(vol / 1_000).toFixed(1)}K`;
  return String(Math.floor(vol));
}

export function TradingView({
  phone,
  balance,
  onDeduct,
  onSettleWin,
  onRecordLoss,
  onToast,
}: TradingViewProps) {
  const [markets, setMarkets] = useState<MarketTicker[]>([]);
  const [selectedSymbol, setSelectedSymbol] = useState('BTCUSDT');
  const [timeframe, setTimeframe] = useState<Timeframe>('1m');
  const [candles, setCandles] = useState<Candle[]>([]);
  const [loadingMarkets, setLoadingMarkets] = useState(true);
  const [loadingChart, setLoadingChart] = useState(true);
  const [feedError, setFeedError] = useState('');

  // Order ticket state
  const [side, setSide] = useState<TradeSide>('long');
  const [marginInput, setMarginInput] = useState(5000);
  const [leverage, setLeverage] = useState(5);
  const [submitting, setSubmitting] = useState(false);

  // Positions & history
  const [tradesTab, setTradesTab] = useState<'open' | 'closed'>('open');
  const [openPositions, setOpenPositions] = useState<OpenPosition[]>(() => loadTrades(phone).open);
  const [closedPositions, setClosedPositions] = useState<ClosedPosition[]>(() => loadTrades(phone).closed);

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const closingIdsRef = useRef<Set<string>>(new Set());

  const persistTrades = useCallback(
    (nextOpen: OpenPosition[], nextClosed: ClosedPosition[]) => {
      setOpenPositions(nextOpen);
      setClosedPositions(nextClosed);
      saveTrades(phone, { open: nextOpen, closed: nextClosed.slice(0, 40) });
    },
    [phone]
  );

  // Load saved trades if phone changes
  useEffect(() => {
    const stored = loadTrades(phone);
    setOpenPositions(stored.open);
    setClosedPositions(stored.closed);
  }, [phone]);

  const fetchMarkets = useCallback(async () => {
    try {
      const res = await fetch('/api/trading/markets');
      if (!res.ok) throw new Error('feed_down');
      const data = (await res.json()) as { ok?: boolean; markets?: MarketTicker[] };
      if (!data.ok || !Array.isArray(data.markets) || data.markets.length === 0) {
        throw new Error('empty_feed');
      }
      setMarkets(data.markets);
      setFeedError('');
    } catch {
      setFeedError('تعذر جلب الأسعار المباشرة مؤقتاً');
    } finally {
      setLoadingMarkets(false);
    }
  }, []);

  const fetchKlines = useCallback(async (sym: string, tf: Timeframe) => {
    try {
      const res = await fetch(`/api/trading/klines?symbol=${sym}&interval=${tf}`);
      if (!res.ok) throw new Error('klines_down');
      const data = (await res.json()) as { ok?: boolean; candles?: Candle[] };
      if (data.ok && Array.isArray(data.candles)) {
        setCandles(data.candles);
      }
    } catch {
      // Keep last rendered candles silently
    } finally {
      setLoadingChart(false);
    }
  }, []);

  // Poll live prices every 4s
  useEffect(() => {
    void fetchMarkets();
    const id = window.setInterval(() => {
      void fetchMarkets();
    }, 4000);
    return () => window.clearInterval(id);
  }, [fetchMarkets]);

  // Fetch candlesticks on symbol/timeframe change and refresh every 6s
  useEffect(() => {
    setLoadingChart(true);
    void fetchKlines(selectedSymbol, timeframe);
    const id = window.setInterval(() => {
      void fetchKlines(selectedSymbol, timeframe);
    }, 6000);
    return () => window.clearInterval(id);
  }, [fetchKlines, selectedSymbol, timeframe]);

  const activeTicker = markets.find((m) => m.symbol === selectedSymbol) || null;
  const marketMap = new Map(markets.map((m) => [m.symbol, m]));

  // Keep last candle synced visually with latest ticker price
  const liveCandles = candles.length > 0 && activeTicker
    ? candles.map((c, idx) => {
        if (idx !== candles.length - 1) return c;
        return {
          ...c,
          close: activeTicker.price,
          high: Math.max(c.high, activeTicker.price),
          low: Math.min(c.low, activeTicker.price),
        };
      })
    : candles;

  const closePosition = useCallback(
    async (pos: OpenPosition, exitPrice: number, liquidated = false) => {
      if (closingIdsRef.current.has(pos.id)) return;
      closingIdsRef.current.add(pos.id);
      try {
        const result = calcPnl(pos, exitPrice);
        const finalPnl = liquidated ? -pos.margin : result.pnl;
        const payout = Math.max(0, pos.margin + finalPnl);
        const sideLabel = pos.side === 'long' ? 'شراء' : 'بيع';

        const closed: ClosedPosition = {
          ...pos,
          exitPrice,
          pnl: finalPnl,
          liquidated: liquidated || result.liquidated,
          closedAt: Date.now(),
        };

        const currentStored = loadTrades(phone);
        const nextOpen = currentStored.open.filter((p) => p.id !== pos.id);
        const nextClosed = [closed, ...currentStored.closed].slice(0, 40);
        persistTrades(nextOpen, nextClosed);

        if (payout > 0) {
          await onSettleWin(
            payout,
            finalPnl,
            `تداول ${pos.label} (${sideLabel} ${pos.leverage}x) — ${finalPnl >= 0 ? 'ربح' : 'خسارة'}`
          );
        } else {
          await onRecordLoss(pos.margin, `تداول ${pos.label} (${sideLabel} ${pos.leverage}x) — تصفية`);
        }

        if (finalPnl > 0) {
          sfx.win();
          onToast(`تم إغلاق ${pos.label} بربح +${fmtIQD(finalPnl)}`, 'success');
        } else if (finalPnl === 0) {
          onToast(`تم إغلاق ${pos.label} بدون ربح أو خسارة`, 'info');
        } else {
          sfx.lose();
          onToast(
            liquidated || result.liquidated
              ? `تمت تصفية صفقة ${pos.label} (${fmtIQD(finalPnl)})`
              : `تم إغلاق ${pos.label} بخسارة ${fmtIQD(finalPnl)}`,
            'error'
          );
        }
      } finally {
        closingIdsRef.current.delete(pos.id);
      }
    },
    [onRecordLoss, onSettleWin, onToast, persistTrades, phone]
  );

  // Automatic liquidation guard if live loss reaches -100% of margin
  useEffect(() => {
    if (markets.length === 0 || openPositions.length === 0) return;
    for (const pos of openPositions) {
      const ticker = markets.find((m) => m.symbol === pos.symbol);
      if (!ticker) continue;
      const { liquidated } = calcPnl(pos, ticker.price);
      if (liquidated && !closingIdsRef.current.has(pos.id)) {
        void closePosition(pos, ticker.price, true);
      }
    }
  }, [closePosition, markets, openPositions]);

  // Draw crisp HiDPI Japanese Candlestick Chart
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const dpr = window.devicePixelRatio || 1;
    const w = canvas.clientWidth || 640;
    const h = canvas.clientHeight || 300;
    if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
      canvas.width = Math.round(w * dpr);
      canvas.height = Math.round(h * dpr);
    }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);

    if (liveCandles.length === 0) return;

    const padLeft = 10;
    const padRight = 72;
    const padTop = 20;
    const padBottom = 26;
    const chartW = w - padLeft - padRight;
    const chartH = h - padTop - padBottom;

    let minP = Math.min(...liveCandles.map((c) => c.low));
    let maxP = Math.max(...liveCandles.map((c) => c.high));

    // Include open position entry lines for this pair inside price bounds if close
    const pairPositions = openPositions.filter((p) => p.symbol === selectedSymbol);
    for (const pos of pairPositions) {
      if (pos.entryPrice > minP * 0.9 && pos.entryPrice < maxP * 1.1) {
        minP = Math.min(minP, pos.entryPrice);
        maxP = Math.max(maxP, pos.entryPrice);
      }
    }

    const range = Math.max((maxP - minP) * 1.12, maxP * 0.0008, 0.0001);
    const mid = (maxP + minP) / 2;
    const pMin = mid - range / 2;
    const pMax = mid + range / 2;
    const yFor = (p: number) => padTop + ((pMax - p) / (pMax - pMin)) * chartH;
    const decimals = activeTicker?.decimals ?? 2;

    // Horizontal grid + right price axis labels
    ctx.font = '600 10px "IBM Plex Mono", monospace';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    const gridRows = 4;
    for (let i = 0; i <= gridRows; i++) {
      const p = pMax - ((pMax - pMin) * i) / gridRows;
      const y = yFor(p);
      ctx.strokeStyle = 'rgba(148, 197, 255, 0.09)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(padLeft, y);
      ctx.lineTo(w - padRight + 4, y);
      ctx.stroke();
      ctx.fillStyle = 'rgba(148, 197, 255, 0.62)';
      ctx.fillText(fmtPrice(p, decimals), w - padRight + 8, y);
    }

    // Draw candles
    const stepX = chartW / liveCandles.length;
    const bodyW = Math.max(3, Math.min(11, stepX * 0.64));

    liveCandles.forEach((c, i) => {
      const cx = padLeft + i * stepX + stepX / 2;
      const up = c.close >= c.open;
      const color = up ? '#10b981' : '#f43f5e';
      const yHigh = yFor(c.high);
      const yLow = yFor(c.low);
      const yOpen = yFor(c.open);
      const yClose = yFor(c.close);

      // Wick
      ctx.strokeStyle = color;
      ctx.lineWidth = 1.25;
      ctx.beginPath();
      ctx.moveTo(cx, yHigh);
      ctx.lineTo(cx, yLow);
      ctx.stroke();

      // Body
      const top = Math.min(yOpen, yClose);
      const bh = Math.max(1.5, Math.abs(yClose - yOpen));
      ctx.fillStyle = color;
      ctx.fillRect(cx - bodyW / 2, top, bodyW, bh);
    });

    // Draw entry lines for open positions on this symbol
    pairPositions.forEach((pos) => {
      if (pos.entryPrice < pMin || pos.entryPrice > pMax) return;
      const ey = yFor(pos.entryPrice);
      const lineCol = pos.side === 'long' ? '#38bdf8' : '#fbbf24';
      ctx.save();
      ctx.setLineDash([4, 4]);
      ctx.strokeStyle = lineCol;
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      ctx.moveTo(padLeft, ey);
      ctx.lineTo(w - padRight, ey);
      ctx.stroke();
      ctx.restore();

      const tag = `${pos.side === 'long' ? 'شراء' : 'بيع'} ${pos.leverage}x`;
      ctx.fillStyle = lineCol;
      ctx.fillRect(padLeft + 4, ey - 9, 54, 17);
      ctx.fillStyle = '#071324';
      ctx.font = '700 10px "Cairo", sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText(tag, padLeft + 31, ey);
      ctx.textAlign = 'left';
    });

    // Live price horizontal dashed line + pill badge on axis
    const lastPrice = liveCandles[liveCandles.length - 1].close;
    const lastY = yFor(lastPrice);
    const isBull = liveCandles[liveCandles.length - 1].close >= liveCandles[liveCandles.length - 1].open;
    const badgeColor = isBull ? '#10b981' : '#f43f5e';

    ctx.save();
    ctx.setLineDash([3, 3]);
    ctx.strokeStyle = badgeColor;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(padLeft, lastY);
    ctx.lineTo(w - padRight + 4, lastY);
    ctx.stroke();
    ctx.restore();

    ctx.fillStyle = badgeColor;
    ctx.fillRect(w - padRight + 4, lastY - 10, padRight - 6, 20);
    ctx.fillStyle = '#061120';
    ctx.font = '700 10px "IBM Plex Mono", monospace';
    ctx.textAlign = 'left';
    ctx.fillText(fmtPrice(lastPrice, decimals), w - padRight + 8, lastY);

    // Bottom time markers
    ctx.fillStyle = 'rgba(148, 197, 255, 0.5)';
    ctx.font = '500 10px "IBM Plex Mono", monospace';
    ctx.textAlign = 'center';
    const timeMarks = [0, Math.floor(liveCandles.length / 2), liveCandles.length - 1];
    timeMarks.forEach((idx) => {
      const c = liveCandles[idx];
      if (!c) return;
      const d = new Date(c.time);
      const label = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
      const tx = Math.min(w - padRight - 16, Math.max(padLeft + 18, padLeft + idx * stepX + stepX / 2));
      ctx.fillText(label, tx, h - 10);
    });
  }, [activeTicker?.decimals, liveCandles, openPositions, selectedSymbol]);

  const handleOpenTrade = async () => {
    if (submitting) return;
    if (!activeTicker || activeTicker.price <= 0) {
      onToast('انتظر تحميل السعر المباشر أولاً', 'error');
      return;
    }
    const margin = Math.floor(Number(marginInput) || 0);
    if (margin < 250) {
      onToast('أقل مبلغ للصفقة 250 IQD', 'error');
      return;
    }
    if (margin > balance) {
      onToast('الرصيد غير كافٍ لفتح الصفقة', 'error');
      return;
    }

    setSubmitting(true);
    try {
      const ok = await onDeduct(margin);
      if (!ok) {
        onToast('الرصيد غير كافٍ', 'error');
        return;
      }
      sfx.click();
      const pos: OpenPosition = {
        id: `trd_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        symbol: activeTicker.symbol,
        label: activeTicker.label,
        decimals: activeTicker.decimals,
        side,
        margin,
        leverage,
        entryPrice: activeTicker.price,
        openedAt: Date.now(),
      };
      const currentStored = loadTrades(phone);
      persistTrades([pos, ...currentStored.open], currentStored.closed);
      setTradesTab('open');
      onToast(
        `تم فتح صفقة ${side === 'long' ? 'شراء' : 'بيع'} على ${activeTicker.label} (${leverage}x)`,
        'success'
      );
    } finally {
      setSubmitting(false);
    }
  };

  const totalOpenPnl = openPositions.reduce((sum, pos) => {
    const t = marketMap.get(pos.symbol);
    if (!t) return sum;
    return sum + calcPnl(pos, t.price).pnl;
  }, 0);

  return (
    <section className="space-y-4">
      {/* Header & Market Pair Strip */}
      <div className="studio-frame rounded-2xl p-4 space-y-3">
        <div className="flex items-center justify-between gap-3 flex-wrap">
          <div>
            <h1 className="text-lg sm:text-xl font-black text-white flex items-center gap-2">
              <TrendingUp className="w-5 h-5 text-emerald-400" />
              <span>تداول العملات المباشر</span>
            </h1>
            <p className="text-[11px] text-slate-400 mt-0.5">
              أسعار سوق حقيقية محدثة لحظياً مع شموع يابانية ورافعة مالية حتى 20x
            </p>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => {
                sfx.click();
                void fetchMarkets();
                void fetchKlines(selectedSymbol, timeframe);
              }}
              className="px-3 py-2 rounded-xl bg-navy-950 hover:bg-navy-800 border border-white/15 text-xs font-bold text-sky-300 inline-flex items-center gap-1.5"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              <span>تحديث</span>
            </button>
          </div>
        </div>

        {/* 6 Live Market Tickers */}
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2">
          {loadingMarkets && markets.length === 0 ? (
            <div className="col-span-full py-4 text-center text-xs text-slate-400">
              جاري جلب أسعار السوق المباشرة...
            </div>
          ) : markets.length === 0 ? (
            <div className="col-span-full py-4 text-center text-xs text-rose-300">
              {feedError || 'الأسعار غير متوفرة حالياً، يرجى المحاولة بعد لحظات.'}
            </div>
          ) : (
            markets.map((m) => {
              const active = m.symbol === selectedSymbol;
              const up = m.changePct >= 0;
              return (
                <button
                  key={m.symbol}
                  type="button"
                  onClick={() => {
                    sfx.click();
                    setSelectedSymbol(m.symbol);
                  }}
                  className={`rounded-xl p-2.5 border text-right transition-colors ${
                    active
                      ? 'bg-[#173a66] border-sky-400/70'
                      : 'bg-navy-950/90 border-white/10 hover:border-white/25'
                  }`}
                >
                  <div className="flex items-center justify-between gap-1">
                    <span dir="ltr" className="text-xs font-black text-white font-mono">
                      {m.base}
                    </span>
                    <span
                      dir="ltr"
                      className={`text-[10px] font-bold font-mono tabular-nums ${
                        up ? 'text-emerald-400' : 'text-rose-400'
                      }`}
                    >
                      {up ? '+' : ''}
                      {m.changePct.toFixed(2)}%
                    </span>
                  </div>
                  <div className="text-[10px] text-slate-400 truncate mt-0.5">{m.nameAr}</div>
                  <div
                    dir="ltr"
                    className="text-xs font-black font-mono tabular-nums text-amber-200 mt-1 text-left"
                  >
                    ${fmtPrice(m.price, m.decimals)}
                  </div>
                </button>
              );
            })
          )}
        </div>
      </div>

      {/* Main Chart + Order Ticket Grid */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
        {/* Live Candlestick Chart Panel */}
        <div className="lg:col-span-8 studio-frame rounded-2xl overflow-hidden">
          <div className="px-4 py-3 bg-navy-950/80 border-b border-white/10 flex items-center justify-between gap-3 flex-wrap">
            <div className="flex items-center gap-3 flex-wrap">
              <div>
                <div className="flex items-center gap-2">
                  <strong dir="ltr" className="text-sm sm:text-base font-black text-white font-mono">
                    {activeTicker?.label || selectedSymbol}
                  </strong>
                  <span className="text-xs text-slate-400">{activeTicker?.nameAr}</span>
                </div>
                {activeTicker && (
                  <div className="flex items-center gap-2 mt-0.5 text-xs font-mono tabular-nums" dir="ltr">
                    <strong
                      className={`text-base font-black ${
                        activeTicker.changePct >= 0 ? 'text-emerald-400' : 'text-rose-400'
                      }`}
                    >
                      ${fmtPrice(activeTicker.price, activeTicker.decimals)}
                    </strong>
                    <span
                      className={activeTicker.changePct >= 0 ? 'text-emerald-400' : 'text-rose-400'}
                    >
                      {activeTicker.changePct >= 0 ? '+' : ''}
                      {activeTicker.changePct.toFixed(2)}%
                    </span>
                  </div>
                )}
              </div>

              {activeTicker && (
                <div className="hidden sm:flex items-center gap-4 text-[11px] text-slate-400 pr-2 border-r border-white/10">
                  <div>
                    <div>أعلى 24س</div>
                    <div dir="ltr" className="font-mono text-slate-200 font-bold">
                      ${fmtPrice(activeTicker.high24h, activeTicker.decimals)}
                    </div>
                  </div>
                  <div>
                    <div>أدنى 24س</div>
                    <div dir="ltr" className="font-mono text-slate-200 font-bold">
                      ${fmtPrice(activeTicker.low24h, activeTicker.decimals)}
                    </div>
                  </div>
                  <div>
                    <div>الحجم 24س</div>
                    <div dir="ltr" className="font-mono text-slate-200 font-bold">
                      ${fmtVolume(activeTicker.volume)}
                    </div>
                  </div>
                </div>
              )}
            </div>

            {/* Timeframe Selector */}
            <div className="flex items-center gap-1 bg-navy-900 p-1 rounded-xl border border-white/10 text-xs font-bold">
              {TIMEFRAMES.map((tf) => (
                <button
                  key={tf.id}
                  type="button"
                  onClick={() => {
                    sfx.click();
                    setTimeframe(tf.id);
                  }}
                  className={`px-2.5 py-1 rounded-lg transition-colors ${
                    timeframe === tf.id
                      ? 'bg-sky-400 text-navy-950 font-black'
                      : 'text-slate-300 hover:text-white'
                  }`}
                >
                  {tf.label}
                </button>
              ))}
            </div>
          </div>

          <div className="relative h-72 sm:h-80 bg-[#08172b]">
            {loadingChart && liveCandles.length === 0 ? (
              <div className="absolute inset-0 flex items-center justify-center text-xs text-slate-400">
                جاري تحميل مخطط الشموع المباشر...
              </div>
            ) : liveCandles.length === 0 ? (
              <div className="absolute inset-0 flex items-center justify-center text-xs text-slate-400">
                لا توجد بيانات متاحة لهذا الزوج حالياً.
              </div>
            ) : (
              <canvas ref={canvasRef} className="w-full h-full block" />
            )}
          </div>
        </div>

        {/* Order Execution Ticket */}
        <div className="lg:col-span-4 studio-frame rounded-2xl p-4 sm:p-5 space-y-4">
          <div className="flex items-center justify-between text-xs">
            <span className="font-black text-white text-sm">فتح صفقة جديدة</span>
            <span dir="ltr" className="font-mono text-emerald-400 font-bold tabular-nums">
              {fmtIQD(balance)}
            </span>
          </div>

          {/* Side Switch */}
          <div className="grid grid-cols-2 gap-2 text-xs font-black">
            <button
              type="button"
              onClick={() => {
                sfx.click();
                setSide('long');
              }}
              className={`py-2.5 rounded-xl border inline-flex items-center justify-center gap-1.5 transition-colors ${
                side === 'long'
                  ? 'bg-emerald-500 text-navy-950 border-emerald-400'
                  : 'bg-navy-950 text-slate-300 border-white/10 hover:text-white'
              }`}
            >
              <ArrowUpRight className="w-4 h-4" />
              <span>شراء (صعود)</span>
            </button>
            <button
              type="button"
              onClick={() => {
                sfx.click();
                setSide('short');
              }}
              className={`py-2.5 rounded-xl border inline-flex items-center justify-center gap-1.5 transition-colors ${
                side === 'short'
                  ? 'bg-rose-500 text-white border-rose-400'
                  : 'bg-navy-950 text-slate-300 border-white/10 hover:text-white'
              }`}
            >
              <ArrowDownRight className="w-4 h-4" />
              <span>بيع (هبوط)</span>
            </button>
          </div>

          {/* Margin Input */}
          <div className="space-y-1.5">
            <label className="text-xs text-slate-300 font-bold block">مبلغ الدخول (IQD)</label>
            <input
              type="number"
              min={250}
              step={250}
              value={marginInput}
              onChange={(e) => setMarginInput(Math.max(250, Math.floor(Number(e.target.value) || 0)))}
              className="w-full bg-navy-950 border border-white/15 rounded-xl px-3.5 py-2.5 text-sm text-white font-mono tabular-nums outline-none focus:border-sky-400"
            />
            <div className="flex items-center gap-1.5 flex-wrap">
              {PRESET_MARGINS.map((p) => (
                <button
                  key={p}
                  type="button"
                  onClick={() => setMarginInput(p)}
                  className="px-2.5 py-1 rounded-lg text-[11px] font-mono tabular-nums bg-navy-800 hover:bg-navy-700 border border-white/10 text-slate-200"
                >
                  {p.toLocaleString('en-US')}
                </button>
              ))}
            </div>
          </div>

          {/* Leverage Selector */}
          <div className="space-y-1.5">
            <div className="flex items-center justify-between text-xs">
              <span className="text-slate-300 font-bold">الرافعة المالية</span>
              <span className="font-mono text-amber-300 font-bold" dir="ltr">
                {leverage}x
              </span>
            </div>
            <div className="grid grid-cols-4 gap-1.5 text-xs font-mono font-bold">
              {LEVERAGES.map((lv) => (
                <button
                  key={lv}
                  type="button"
                  onClick={() => {
                    sfx.click();
                    setLeverage(lv);
                  }}
                  className={`py-2 rounded-xl border transition-colors ${
                    leverage === lv
                      ? 'bg-amber-400 text-navy-950 border-amber-300'
                      : 'bg-navy-950 text-slate-200 border-white/10'
                  }`}
                >
                  {lv}x
                </button>
              ))}
            </div>
          </div>

          {/* Trade Summary */}
          <div className="bg-navy-950/90 rounded-xl p-3 border border-white/5 space-y-1.5 text-xs">
            <div className="flex items-center justify-between text-slate-400">
              <span>حجم الصفقة الفعلي</span>
              <span dir="ltr" className="font-mono font-bold text-white tabular-nums">
                {fmtIQD(marginInput * leverage)}
              </span>
            </div>
            <div className="flex items-center justify-between text-slate-400">
              <span>سعر الدخول المتوقع</span>
              <span dir="ltr" className="font-mono font-bold text-sky-300 tabular-nums">
                {activeTicker ? `$${fmtPrice(activeTicker.price, activeTicker.decimals)}` : '--'}
              </span>
            </div>
            <div className="flex items-center justify-between text-slate-400">
              <span>سعر التصفية التقريبي</span>
              <span dir="ltr" className="font-mono font-bold text-rose-300 tabular-nums">
                {activeTicker
                  ? `$${fmtPrice(
                      activeTicker.price *
                        (side === 'long' ? 1 - 1 / leverage : 1 + 1 / leverage),
                      activeTicker.decimals
                    )}`
                  : '--'}
              </span>
            </div>
          </div>

          <button
            type="button"
            disabled={submitting || !activeTicker}
            onClick={() => void handleOpenTrade()}
            className={`w-full py-3 rounded-xl font-black text-sm transition-transform active:scale-[0.99] disabled:opacity-60 ${
              side === 'long'
                ? 'bg-emerald-500 hover:bg-emerald-400 text-navy-950'
                : 'bg-rose-500 hover:bg-rose-400 text-white'
            }`}
          >
            {submitting
              ? 'جارٍ التنفيذ...'
              : side === 'long'
                ? `تنفيذ شراء · ${activeTicker?.base || ''}`
                : `تنفيذ بيع · ${activeTicker?.base || ''}`}
          </button>
        </div>
      </div>

      {/* Open Positions & History */}
      <div className="surface-panel rounded-2xl p-4 space-y-3">
        <div className="flex items-center justify-between gap-3 flex-wrap">
          <div className="flex items-center gap-1.5 text-xs font-bold">
            <button
              type="button"
              onClick={() => setTradesTab('open')}
              className={`px-3.5 py-2 rounded-xl transition-colors ${
                tradesTab === 'open'
                  ? 'bg-sky-400 text-navy-950 font-black'
                  : 'bg-navy-950 text-slate-300 border border-white/10'
              }`}
            >
              الصفقات المفتوحة ({openPositions.length})
            </button>
            <button
              type="button"
              onClick={() => setTradesTab('closed')}
              className={`px-3.5 py-2 rounded-xl transition-colors ${
                tradesTab === 'closed'
                  ? 'bg-sky-400 text-navy-950 font-black'
                  : 'bg-navy-950 text-slate-300 border border-white/10'
              }`}
            >
              الصفقات المغلقة ({closedPositions.length})
            </button>
          </div>

          {openPositions.length > 0 && (
            <div className="text-xs font-bold flex items-center gap-1.5">
              <span className="text-slate-400">صافي الربح/الخسارة:</span>
              <span
                dir="ltr"
                className={`font-mono font-black tabular-nums ${
                  totalOpenPnl >= 0 ? 'text-emerald-400' : 'text-rose-400'
                }`}
              >
                {totalOpenPnl >= 0 ? '+' : ''}
                {fmtIQD(totalOpenPnl)}
              </span>
            </div>
          )}
        </div>

        {tradesTab === 'open' ? (
          openPositions.length === 0 ? (
            <div className="py-8 text-center text-xs text-slate-400">
              لا توجد صفقات مفتوحة حالياً. اختر عملة ونفّذ أول صفقة.
            </div>
          ) : (
            <div className="space-y-2.5">
              {openPositions.map((pos) => {
                const ticker = marketMap.get(pos.symbol);
                const livePrice = ticker?.price ?? pos.entryPrice;
                const { pnl, roePct } = calcPnl(pos, livePrice);
                const up = pnl >= 0;
                return (
                  <div
                    key={pos.id}
                    className="bg-navy-950/90 rounded-xl p-3.5 border border-white/10 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                  >
                    <div className="space-y-1 text-xs min-w-0">
                      <div className="flex items-center gap-2 flex-wrap">
                        <strong dir="ltr" className="font-mono text-white font-black">
                          {pos.label}
                        </strong>
                        <span
                          className={`font-black inline-flex items-center gap-0.5 ${
                            pos.side === 'long' ? 'text-emerald-400' : 'text-rose-400'
                          }`}
                        >
                          {pos.side === 'long' ? (
                            <TrendingUp className="w-3.5 h-3.5" />
                          ) : (
                            <TrendingDown className="w-3.5 h-3.5" />
                          )}
                          <span>{pos.side === 'long' ? 'شراء' : 'بيع'}</span>
                        </span>
                        <span dir="ltr" className="font-mono text-amber-300 font-bold">
                          {pos.leverage}x
                        </span>
                        <span className="text-slate-400">· هامش {fmtIQD(pos.margin)}</span>
                      </div>
                      <div className="text-[11px] text-slate-400 flex items-center gap-2 flex-wrap font-mono" dir="ltr">
                        <span>Entry: ${fmtPrice(pos.entryPrice, pos.decimals)}</span>
                        <span>→</span>
                        <span className="text-sky-300">Now: ${fmtPrice(livePrice, pos.decimals)}</span>
                      </div>
                    </div>

                    <div className="flex items-center justify-between sm:justify-end gap-3 shrink-0">
                      <div className="text-left" dir="ltr">
                        <div
                          className={`text-sm font-black font-mono tabular-nums ${
                            up ? 'text-emerald-400' : 'text-rose-400'
                          }`}
                        >
                          {up ? '+' : ''}
                          {fmtIQD(pnl)}
                        </div>
                        <div
                          className={`text-[10px] font-mono tabular-nums ${
                            up ? 'text-emerald-300' : 'text-rose-300'
                          }`}
                        >
                          {up ? '+' : ''}
                          {roePct.toFixed(2)}%
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => void closePosition(pos, livePrice)}
                        className="px-3.5 py-2 rounded-xl bg-amber-400 hover:bg-amber-300 text-navy-950 font-black text-xs shrink-0"
                      >
                        إغلاق الصفقة
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )
        ) : closedPositions.length === 0 ? (
          <div className="py-8 text-center text-xs text-slate-400">
            لا توجد صفقات مغلقة بعد.
          </div>
        ) : (
          <div className="divide-y divide-white/5 text-xs max-h-72 overflow-y-auto">
            {closedPositions.map((c) => {
              const up = c.pnl >= 0;
              return (
                <div
                  key={c.id}
                  className="py-2.5 flex items-center justify-between gap-3 flex-wrap"
                >
                  <div className="space-y-0.5">
                    <div className="flex items-center gap-2">
                      <strong dir="ltr" className="font-mono text-white">
                        {c.label}
                      </strong>
                      <span
                        className={`font-bold ${
                          c.side === 'long' ? 'text-emerald-400' : 'text-rose-400'
                        }`}
                      >
                        {c.side === 'long' ? 'شراء' : 'بيع'}
                      </span>
                      <span dir="ltr" className="font-mono text-amber-300">
                        {c.leverage}x
                      </span>
                      {c.liquidated && (
                        <span className="text-[10px] font-black text-rose-400">تصفية</span>
                      )}
                    </div>
                    <div className="text-[11px] text-slate-400 font-mono" dir="ltr">
                      ${fmtPrice(c.entryPrice, c.decimals)} → ${fmtPrice(c.exitPrice, c.decimals)}
                    </div>
                  </div>
                  <div className="text-left" dir="ltr">
                    <div
                      className={`font-mono font-black tabular-nums ${
                        up ? 'text-emerald-400' : 'text-rose-400'
                      }`}
                    >
                      {up ? '+' : ''}
                      {fmtIQD(c.pnl)}
                    </div>
                    <div className="text-[10px] text-slate-500">
                      {new Date(c.closedAt).toLocaleTimeString('ar-IQ', {
                        hour: '2-digit',
                        minute: '2-digit',
                      })}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </section>
  );
}
