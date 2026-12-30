import { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  Calendar,
  Clock,
  Lock,
  Receipt,
  Search,
  Trash2,
  Trophy,
  X,
} from 'lucide-react';
import type { MatchBet, MatchItem, MatchMarketKey, SettledTicket } from '../types';
import { fmtIQD, getWallet, idbPut, recordTx, setWalletBalance, sfx } from '../lib/db';
import { adjustCloudBalanceAtomic, createCloudMatchBet } from '../lib/cloudSync';
import {
  evaluateMatchState,
  formatMatchDate,
  formatMatchTime,
  getDayTag,
  type MatchLockState,
} from '../lib/matches';

interface MatchesViewProps {
  phone: string;
  userName: string;
  matches: MatchItem[];
  matchBets: MatchBet[];
  savedTickets: SettledTicket[];
  onBack: () => void;
  onUpdated: () => Promise<void>;
  onToast: (msg: string, type?: 'info' | 'success' | 'error') => void;
}

type PickMarket = MatchMarketKey;
type LeagueFilter = 'all' | 'open' | 'locked' | 'iraq' | 'euro' | 'ucl';

interface BetPick {
  matchId: string;
  teams: string;
  league: string;
  market: PickMarket;
  marketLabel: string;
  odd: number;
  kickoffAt: number;
}

const MARKET_LABELS: Record<PickMarket, (m: MatchItem) => string> = {
  home: (m) => `فوز ${m.home} (1)`,
  draw: () => 'تعادل (X)',
  away: (m) => `فوز ${m.away} (2)`,
  over2: () => 'أكثر من 2 هدف',
  under2: () => 'أقل من 2 هدف',
};

const QUICK_STAKES = [250, 1000, 2000, 5000, 10000];

export function MatchesView({
  phone,
  userName,
  matches,
  matchBets,
  savedTickets,
  onBack,
  onUpdated,
  onToast,
}: MatchesViewProps) {
  const [now, setNow] = useState<number>(() => Date.now());
  const [viewMode, setViewMode] = useState<'markets' | 'tickets'>('markets');
  const [league, setLeague] = useState<LeagueFilter>('all');
  const [search, setSearch] = useState('');
  const [slip, setSlip] = useState<BetPick[]>([]);
  const [stake, setStake] = useState(5000);
  const [busy, setBusy] = useState(false);
  const [mobileSlipOpen, setMobileSlipOpen] = useState(false);
  const [autoLockNotice, setAutoLockNotice] = useState<string | null>(null);

  useEffect(() => {
    const timer = window.setInterval(() => {
      setNow(Date.now());
    }, 1000);
    return () => window.clearInterval(timer);
  }, []);

  // Automatically purge any selection from the slip the instant its match starts or is locked by admin
  useEffect(() => {
    if (slip.length === 0) return;
    const lockedPicks = slip.filter((pick) => {
      const m = matches.find((item) => item.id === pick.matchId);
      return !m || evaluateMatchState(m, now).locked;
    });
    if (lockedPicks.length === 0) return;

    const lockedIds = new Set(lockedPicks.map((p) => p.matchId));
    setSlip((prev) => prev.filter((p) => !lockedIds.has(p.matchId)));
    const names = lockedPicks.map((p) => p.teams).join('، ');
    const message = `تم إقفال الرهان تلقائياً وإزالة (${names}) من القسيمة لبدء المباراة أو إغلاقها.`;
    setAutoLockNotice(message);
    sfx.lose();
    onToast(message, 'error');
  }, [now, slip, matches, onToast]);

  const matchStates = useMemo(() => {
    const map = new Map<string, MatchLockState>();
    for (const m of matches) {
      map.set(m.id, evaluateMatchState(m, now));
    }
    return map;
  }, [matches, now]);

  const openCount = useMemo(
    () => matches.filter((m) => !matchStates.get(m.id)?.locked).length,
    [matches, matchStates],
  );
  const lockedCount = matches.length - openCount;

  const visible = matches.filter((m) => {
    const state = matchStates.get(m.id);
    if (league === 'open' && state?.locked) return false;
    if (league === 'locked' && !state?.locked) return false;
    if (
      league !== 'all' &&
      league !== 'open' &&
      league !== 'locked' &&
      m.group !== league
    ) {
      return false;
    }
    const q = search.trim().toLowerCase();
    if (!q) return true;
    return m.teams.toLowerCase().includes(q) || m.league.toLowerCase().includes(q);
  });

  const togglePick = (match: MatchItem, market: PickMarket) => {
    const liveCheck = evaluateMatchState(match, Date.now());
    if (liveCheck.locked) {
      sfx.lose();
      onToast(`الرهان مغلق على ${match.teams} لأن المباراة بدأت أو أُغلقت إدارياً.`, 'error');
      return;
    }

    sfx.click();
    const existing = slip.find((p) => p.matchId === match.id);
    if (existing && existing.market === market) {
      setSlip((prev) => prev.filter((p) => p.matchId !== match.id));
      return;
    }
    const nextPick: BetPick = {
      matchId: match.id,
      teams: match.teams,
      league: match.league,
      market,
      marketLabel: MARKET_LABELS[market](match),
      odd: match.odds[market],
      kickoffAt: match.kickoffAt,
    };
    setSlip((prev) => [...prev.filter((p) => p.matchId !== match.id), nextPick]);
  };

  const isSelected = (matchId: string, market: PickMarket) =>
    slip.some((p) => p.matchId === matchId && p.market === market);

  // Balanced combined multiplier calculation (capped cleanly for sustainability)
  const rawTotalOdd = slip.length > 0 ? slip.reduce((acc, p) => acc * p.odd, 1) : 0;
  const totalOdd = slip.length > 0 ? +Math.min(25, rawTotalOdd).toFixed(2) : 0;
  const parsedStake = Math.floor(Number(stake) || 0);
  const effectiveStake = Math.max(250, parsedStake);
  const potentialReturn = Math.floor(effectiveStake * totalOdd);
  const netProfit = Math.max(0, potentialReturn - effectiveStake);

  const submitSlip = async () => {
    if (busy || slip.length === 0) return;

    if (parsedStake < 250) {
      onToast('أقل مبلغ للرهان 250 دينار', 'error');
      return;
    }

    const checkNow = Date.now();
    const newlyLocked = slip.filter((pick) => {
      const m = matches.find((item) => item.id === pick.matchId);
      return !m || evaluateMatchState(m, checkNow).locked;
    });

    if (newlyLocked.length > 0) {
      const lockedIds = new Set(newlyLocked.map((p) => p.matchId));
      setSlip((prev) => prev.filter((p) => !lockedIds.has(p.matchId)));
      const msg = `تعذّر تأكيد الرهان: تم إغلاق (${newlyLocked
        .map((p) => p.teams)
        .join('، ')}) لبدء المباراة.`;
      setAutoLockNotice(msg);
      sfx.lose();
      onToast(msg, 'error');
      return;
    }

    sfx.click();
    setBusy(true);
    try {
      const dedRes = await adjustCloudBalanceAtomic(phone, -parsedStake, {
        requireSufficient: true,
      });
      if (!dedRes.ok) {
        if (dedRes.reason === 'insufficient_funds') {
          await idbPut('wallets', { id: phone, balance: dedRes.balance });
          onToast('الرصيد غير كافٍ لتأكيد طلب الرهان', 'error');
        } else {
          onToast('تعذر الاتصال بالخادم لتسجيل الرهان، حاول مجدداً', 'error');
        }
        return;
      }

      await idbPut('wallets', { id: phone, balance: dedRes.balance });

      const nowMs = Date.now();
      const betId = `BET-${nowMs}-${Math.floor(100 + Math.random() * 899)}`;
      const picksSummary = slip
        .map((p) => `${p.teams} (${p.marketLabel} · ${p.odd.toFixed(2)}x)`)
        .join(' | ')
        .slice(0, 500);

      const newBet: MatchBet = {
        id: betId,
        phone,
        userName: userName || 'لاعب',
        stake: parsedStake,
        totalOdd,
        potentialPayout: potentialReturn,
        payout: 0,
        status: 'pending',
        picks: slip.map((p) => ({ ...p, result: 'pending' as const })),
        matchIds: Array.from(new Set(slip.map((p) => p.matchId))),
        picksSummary,
        time: formatMatchTime(nowMs),
        createdAt: nowMs,
        settledAt: 0,
      };

      const saved = await createCloudMatchBet(newBet);
      if (!saved) {
        // Refund immediately so user never loses funds if ticket creation fails
        const refundRes = await adjustCloudBalanceAtomic(phone, parsedStake);
        if (refundRes.ok) {
          await idbPut('wallets', { id: phone, balance: refundRes.balance });
        } else {
          const w = await getWallet(phone);
          await setWalletBalance(phone, w.balance + parsedStake);
        }
        onToast('تعذر تسجيل طلب الرهان، تم إرجاع المبلغ لحسابك', 'error');
        return;
      }

      const label =
        slip.length === 1
          ? `طلب رهان رياضي: ${slip[0].teams} — ${slip[0].marketLabel} (${totalOdd}x)`
          : `طلب رهان مجمع (${slip.length} مباريات · ${totalOdd}x)`;

      await recordTx(phone, 'loss', -parsedStake, `${label} (بانتظار النتيجة)`);
      await onUpdated();

      setSlip([]);
      setMobileSlipOpen(false);
      setAutoLockNotice(null);
      setViewMode('tickets');

      sfx.click();
      onToast(
        `تم تسجيل طلب الرهان (${fmtIQD(parsedStake)}) بانتظار نتيجة المباراة من الإدارة`,
        'success'
      );
    } finally {
      setBusy(false);
    }
  };

  const renderSlipContent = () => (
    <div className="space-y-4">
      <div className="flex items-center justify-between border-b border-white/10 pb-3">
        <div className="flex items-center gap-2">
          <Receipt className="w-4 h-4 text-amber-300" />
          <h3 className="font-black text-sm text-white">قسيمة الرهان</h3>
          {slip.length > 0 && (
            <span className="font-mono text-[11px] font-black bg-sky-400 text-navy-950 px-1.5 py-0.5 rounded">
              {slip.length}
            </span>
          )}
        </div>
        {slip.length > 0 && (
          <button
            type="button"
            onClick={() => setSlip([])}
            className="text-[11px] text-rose-300 hover:text-rose-200 font-bold inline-flex items-center gap-1"
          >
            <Trash2 className="w-3.5 h-3.5" />
            <span>مسح الكل</span>
          </button>
        )}
      </div>

      {slip.length === 0 ? (
        <div className="py-10 text-center text-xs text-slate-400 space-y-1.5">
          <Trophy className="w-7 h-7 mx-auto text-slate-600" />
          <p className="font-bold text-slate-300">القسيمة فارغة</p>
          <p>اختر من المباريات المفتوحة (1 / X / 2 أو أكثر/أقل من 2 هدف) قبل انطلاق المباراة.</p>
        </div>
      ) : (
        <>
          <div className="text-[11px] font-bold text-sky-300">
            {slip.length === 1 ? 'نوع الرهان: مفرد' : `نوع الرهان: مجمع (${slip.length} اختيارات)`}
          </div>

          <div className="space-y-2 max-h-60 overflow-y-auto pl-0.5">
            {slip.map((pick) => {
              const match = matches.find((m) => m.id === pick.matchId);
              const state = match ? matchStates.get(match.id) : undefined;
              return (
                <div
                  key={pick.matchId}
                  className={`bg-navy-950/95 rounded-xl p-3 border space-y-1 text-xs ${
                    state?.closingSoon ? 'border-amber-400/50' : 'border-white/10'
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <span className="font-bold text-white leading-snug">{pick.teams}</span>
                    <button
                      type="button"
                      onClick={() => setSlip((prev) => prev.filter((p) => p.matchId !== pick.matchId))}
                      className="text-slate-400 hover:text-rose-400 shrink-0"
                      aria-label="حذف"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  </div>
                  <div className="flex items-center justify-between text-[11px]">
                    <span className="text-slate-300">{pick.marketLabel}</span>
                    <span dir="ltr" className="font-mono font-black text-amber-300">
                      {pick.odd.toFixed(2)}x
                    </span>
                  </div>
                  {state && !state.locked && (
                    <div
                      className={`flex items-center justify-between text-[10px] pt-1 border-t border-white/5 ${
                        state.closingSoon ? 'text-amber-300 font-bold' : 'text-slate-400'
                      }`}
                    >
                      <span>{state.closingSoon ? 'يُغلق تلقائياً بعد' : 'موعد الإغلاق'}</span>
                      <span dir="ltr" className="font-mono tabular-nums">
                        {state.countdownText}
                      </span>
                    </div>
                  )}
                </div>
              );
            })}
          </div>

          <div className="space-y-2 pt-2 border-t border-white/10">
            <label className="text-xs text-slate-300 font-bold block">مبلغ الرهان (IQD · أقل مبلغ 250)</label>
            <input
              type="number"
              min={250}
              step={250}
              value={stake}
              onChange={(e) => setStake(Number(e.target.value))}
              className="w-full bg-navy-950 border border-white/15 rounded-xl px-3.5 py-2.5 text-sm text-white font-mono tabular-nums outline-none focus:border-sky-400"
            />
            <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar text-[11px]">
              {QUICK_STAKES.map((q) => (
                <button
                  key={q}
                  type="button"
                  onClick={() => setStake(q)}
                  className={`shrink-0 px-2.5 py-1.5 rounded-lg border whitespace-nowrap transition-colors ${
                    stake === q
                      ? 'bg-sky-400 text-navy-950 border-sky-300 font-bold'
                      : 'bg-navy-950 text-slate-300 border-white/10 hover:border-sky-400/40'
                  }`}
                >
                  {q.toLocaleString('en-US')} د.ع
                </button>
              ))}
            </div>
          </div>

          <div className="bg-navy-950/90 rounded-xl p-3 space-y-1.5 text-xs border border-white/10">
            <div className="flex justify-between">
              <span className="text-slate-400">مجموع المعاملات (سقف 25x)</span>
              <span dir="ltr" className="font-mono font-black text-amber-300 tabular-nums">
                {totalOdd.toFixed(2)}x
              </span>
            </div>
            <div className="flex justify-between">
              <span className="text-slate-400">الربح الصافي المتوقع</span>
              <span className="font-mono font-bold text-emerald-400 tabular-nums">
                {fmtIQD(netProfit)}
              </span>
            </div>
            <div className="flex justify-between pt-1.5 border-t border-white/10">
              <span className="text-white font-bold">العائد الإجمالي عند الفوز</span>
              <span className="font-mono font-black text-white tabular-nums">
                {fmtIQD(potentialReturn)}
              </span>
            </div>
          </div>

          <p className="text-[11px] text-amber-200/90 text-center bg-amber-500/10 border border-amber-400/20 rounded-xl py-2 px-2.5">
            يُسجّل الرهان كطلب، وبعد انتهاء المباراة تحدد الإدارة الفريق الفائز وتتم تسوية الرصيد تلقائياً.
          </p>

          <button
            type="button"
            disabled={busy}
            onClick={() => void submitSlip()}
            className="w-full crash-orange-btn text-white font-black text-sm py-3 rounded-xl disabled:opacity-60"
          >
            {busy ? 'جارٍ إرسال طلب الرهان...' : `إرسال طلب الرهان · ${fmtIQD(effectiveStake)}`}
          </button>
        </>
      )}
    </div>
  );

  return (
    <section className="space-y-4 pb-16 lg:pb-0">
      {/* Header Bar */}
      <div className="studio-frame rounded-2xl p-4 sm:p-5 flex items-center justify-between flex-wrap gap-3">
        <div>
          <h2 className="font-black text-lg text-white">المراهنات الرياضية الاحترافية</h2>
          <p className="text-xs text-slate-300 mt-0.5 flex items-center gap-1.5 flex-wrap">
            <span>أسواق 1X2 وأكثر/أقل من 2 هدف بنسب موزونة مع</span>
            <span className="text-amber-300 font-bold inline-flex items-center gap-1">
              <Lock className="w-3 h-3" />
              إقفال تلقائي بعد بدء المباراة
            </span>
          </p>
        </div>

        <div className="flex items-center gap-2">
          <div className="bg-navy-950 p-1 rounded-xl border border-white/10 flex text-xs font-bold">
            <button
              type="button"
              onClick={() => setViewMode('markets')}
              className={`px-3 py-1.5 rounded-lg whitespace-nowrap ${
                viewMode === 'markets' ? 'bg-sky-400 text-navy-950' : 'text-slate-300'
              }`}
            >
              المباريات
            </button>
            <button
              type="button"
              onClick={() => setViewMode('tickets')}
              className={`px-3 py-1.5 rounded-lg whitespace-nowrap ${
                viewMode === 'tickets' ? 'bg-sky-400 text-navy-950' : 'text-slate-300'
              }`}
            >
              تذاكري ({matchBets.length + savedTickets.length})
            </button>
          </div>
          <button
            type="button"
            onClick={onBack}
            className="bg-navy-950 hover:bg-navy-800 border border-sky-400/30 text-sky-300 text-xs font-bold px-3 py-2 rounded-xl inline-flex items-center gap-1.5"
          >
            <ArrowRight className="w-3.5 h-3.5" />
            <span>رجوع</span>
          </button>
        </div>
      </div>

      {/* Live Auto-Lock Alert Banner */}
      {autoLockNotice && (
        <div
          role="alert"
          className="bg-rose-500/15 border border-rose-400/40 rounded-2xl px-4 py-3 text-xs text-rose-200 flex items-center justify-between gap-3"
        >
          <div className="flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 text-rose-300 shrink-0" />
            <span>{autoLockNotice}</span>
          </div>
          <button
            type="button"
            onClick={() => setAutoLockNotice(null)}
            className="text-rose-200 hover:text-white shrink-0"
            aria-label="إغلاق التنبيه"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {viewMode === 'tickets' ? (
        <div className="space-y-3">
          {matchBets.length === 0 && savedTickets.length === 0 ? (
            <div className="surface-panel rounded-2xl p-8 text-center text-xs text-slate-400">
              لم تقم بإرسال أي طلبات رهان رياضية بعد.
            </div>
          ) : (
            <>
              {matchBets.map((b) => {
                const borderClass =
                  b.status === 'won'
                    ? 'border-emerald-400/40'
                    : b.status === 'lost'
                      ? 'border-rose-400/30'
                      : b.status === 'refunded'
                        ? 'border-sky-400/35'
                        : 'border-amber-400/40';
                const statusLabel =
                  b.status === 'won'
                    ? `رابحة · +${fmtIQD(b.payout)}`
                    : b.status === 'lost'
                      ? `خاسرة · -${fmtIQD(b.stake)}`
                      : b.status === 'refunded'
                        ? `مُرجعة · +${fmtIQD(b.payout)}`
                        : `قيد الانتظار · متوقع ${fmtIQD(b.potentialPayout)}`;
                const statusColor =
                  b.status === 'won'
                    ? 'text-emerald-400'
                    : b.status === 'lost'
                      ? 'text-rose-400'
                      : b.status === 'refunded'
                        ? 'text-sky-300'
                        : 'text-amber-300';
                return (
                  <div
                    key={b.id}
                    className={`surface-panel rounded-2xl p-4 space-y-2.5 border ${borderClass}`}
                  >
                    <div className="flex items-center justify-between flex-wrap gap-2 text-xs">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="font-mono font-bold text-slate-200">{b.id}</span>
                        <span aria-hidden="true" className="text-slate-600">·</span>
                        <span className="text-slate-400 tabular-nums">{b.time}</span>
                        <span aria-hidden="true" className="text-slate-600">·</span>
                        <span className="text-slate-300 font-mono tabular-nums">
                          الرهان: {fmtIQD(b.stake)}
                        </span>
                        <span aria-hidden="true" className="text-slate-600">·</span>
                        <span dir="ltr" className="font-mono text-amber-300 font-bold">
                          {b.totalOdd.toFixed(2)}x
                        </span>
                      </div>
                      <span className={`font-black ${statusColor}`}>{statusLabel}</span>
                    </div>
                    <div className="divide-y divide-white/5 text-xs">
                      {b.picks.map((p) => {
                        const pickResultLabel =
                          p.result === 'won'
                            ? 'صائب'
                            : p.result === 'lost'
                              ? 'خاطئ'
                              : p.result === 'void'
                                ? 'ملغي'
                                : 'بانتظار النتيجة';
                        const pickResultColor =
                          p.result === 'won'
                            ? 'text-emerald-400'
                            : p.result === 'lost'
                              ? 'text-rose-400'
                              : p.result === 'void'
                                ? 'text-sky-300'
                                : 'text-amber-300/90';
                        return (
                          <div
                            key={`${b.id}_${p.matchId}`}
                            className="py-1.5 flex items-center justify-between gap-2 flex-wrap"
                          >
                            <div>
                              <span className="font-bold text-white">{p.teams}</span>
                              <span className="text-slate-400 mr-2">({p.marketLabel})</span>
                            </div>
                            <div className="flex items-center gap-2.5 text-[11px]">
                              <span className={`font-bold ${pickResultColor}`}>
                                {pickResultLabel}
                              </span>
                              <span dir="ltr" className="font-mono text-amber-200">
                                {p.odd.toFixed(2)}x
                              </span>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                );
              })}

              {savedTickets.map((t) => (
                <div
                  key={t.id}
                  className={`surface-panel rounded-2xl p-4 space-y-2.5 border opacity-85 ${
                    t.won ? 'border-emerald-400/25' : 'border-rose-400/20'
                  }`}
                >
                  <div className="flex items-center justify-between flex-wrap gap-2 text-xs">
                    <div className="flex items-center gap-2">
                      <span className="font-mono font-bold text-slate-300">{t.id}</span>
                      <span aria-hidden="true" className="text-slate-600">·</span>
                      <span className="text-slate-400 tabular-nums">{t.time}</span>
                      <span aria-hidden="true" className="text-slate-600">·</span>
                      <span dir="ltr" className="font-mono text-amber-300 font-bold">
                        {t.totalOdd.toFixed(2)}x
                      </span>
                    </div>
                    <span className={`font-black ${t.won ? 'text-emerald-400' : 'text-rose-400'}`}>
                      {t.won ? `رابحة · +${fmtIQD(t.payout)}` : `خاسرة · -${fmtIQD(t.stake)}`}
                    </span>
                  </div>
                  <div className="divide-y divide-white/5 text-xs">
                    {t.picks.map((p) => (
                      <div key={p.matchId} className="py-1.5 flex items-center justify-between gap-2">
                        <div>
                          <span className="font-bold text-white">{p.teams}</span>
                          {p.marketLabel && (
                            <span className="text-slate-400 mr-2">({p.marketLabel})</span>
                          )}
                        </div>
                        <span dir="ltr" className="font-mono text-amber-200">
                          {p.odd.toFixed(2)}x
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              ))}
            </>
          )}
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
          {/* Matches Column */}
          <div className="lg:col-span-8 space-y-3">
            {/* Search + League/Status Filters */}
            <div className="flex flex-col sm:flex-row gap-2.5">
              <div className="relative flex-1">
                <Search className="w-4 h-4 text-slate-400 absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="ابحث عن فريق أو بطولة..."
                  className="w-full bg-navy-950 border border-white/15 rounded-xl pr-9 pl-3 py-2 text-xs text-white outline-none focus:border-sky-400"
                />
              </div>
              <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar text-xs">
                {(
                  [
                    { id: 'all', label: `الكل (${matches.length})` },
                    { id: 'open', label: `مفتوح (${openCount})` },
                    { id: 'locked', label: `مغلق (${lockedCount})` },
                    { id: 'iraq', label: 'العراق' },
                    { id: 'euro', label: 'أوروبا' },
                    { id: 'ucl', label: 'الأبطال' },
                  ] as const
                ).map((tab) => (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => {
                      sfx.click();
                      setLeague(tab.id);
                    }}
                    className={`px-3 py-2 rounded-xl font-bold shrink-0 whitespace-nowrap transition-colors ${
                      league === tab.id
                        ? 'bg-sky-400 text-navy-950'
                        : 'bg-navy-900 text-slate-200 border border-white/10 hover:border-sky-400/40'
                    }`}
                  >
                    {tab.label}
                  </button>
                ))}
              </div>
            </div>

            {/* Live Reference Clock Strip */}
            <div className="bg-navy-950/75 border border-white/10 rounded-xl px-3.5 py-2 flex items-center justify-between flex-wrap gap-2 text-[11px] text-slate-300">
              <div className="flex items-center gap-1.5">
                <Calendar className="w-3.5 h-3.5 text-sky-300" />
                <span>{formatMatchDate(now)}</span>
              </div>
              <div className="flex items-center gap-1.5 font-mono tabular-nums text-amber-300 font-bold">
                <Clock className="w-3.5 h-3.5" />
                <span dir="ltr">{new Date(now).toLocaleTimeString('en-GB')}</span>
              </div>
            </div>

            {/* Match Cards */}
            <div className="space-y-3">
              {visible.length === 0 ? (
                <div className="surface-panel rounded-2xl p-8 text-center text-xs text-slate-400">
                  لا توجد مباريات مطابقة للبحث أو الفلتر المحدد.
                </div>
              ) : (
                visible.map((m) => {
                  const state = matchStates.get(m.id) ?? evaluateMatchState(m, now);
                  const dayTag = getDayTag(m.kickoffAt, now);
                  const dateText = formatMatchDate(m.kickoffAt);
                  const timeText = formatMatchTime(m.kickoffAt);

                  return (
                    <div
                      key={m.id}
                      className={`surface-panel rounded-2xl p-4 space-y-3 border transition-colors ${
                        state.locked
                          ? 'border-rose-400/25 opacity-90'
                          : state.closingSoon
                            ? 'border-amber-400/45'
                            : 'border-white/5'
                      }`}
                    >
                      {/* Top match meta: league + lock status */}
                      <div className="flex items-center justify-between gap-2 flex-wrap text-[11px]">
                        <span className="font-bold text-sky-300">{m.league}</span>

                        <div className="flex items-center gap-2">
                          {state.locked ? (
                            <span className="inline-flex items-center gap-1 font-bold text-rose-300 bg-rose-500/15 border border-rose-400/30 px-2 py-0.5 rounded-md">
                              <Lock className="w-3 h-3" />
                              <span>{state.statusText}</span>
                              <span dir="ltr" className="font-mono tabular-nums text-rose-200 mr-1">
                                {state.countdownText}
                              </span>
                            </span>
                          ) : (
                            <span
                              className={`inline-flex items-center gap-1.5 font-bold px-2 py-0.5 rounded-md border ${
                                state.closingSoon
                                  ? 'text-amber-200 bg-amber-500/15 border-amber-400/40'
                                  : 'text-emerald-300 bg-emerald-500/10 border-emerald-400/30'
                              }`}
                            >
                              <span>{state.statusText}</span>
                              <span dir="ltr" className="font-mono tabular-nums">
                                {state.countdownText}
                              </span>
                            </span>
                          )}

                          {(state.status !== 'upcoming' || (m.score && m.score !== '- : -')) && (
                            <span
                              dir="ltr"
                              className="font-mono font-black text-white text-xs bg-navy-950 px-2 py-0.5 rounded-md border border-white/10"
                            >
                              {m.score}
                            </span>
                          )}
                        </div>
                      </div>

                      {/* Scheduled Date & Kickoff Time Row */}
                      <div className="flex items-center justify-between flex-wrap gap-2 bg-navy-950/70 rounded-xl px-3 py-1.5 border border-white/5 text-[11px]">
                        <div className="flex items-center gap-1.5 text-slate-300">
                          <Calendar className="w-3.5 h-3.5 text-sky-400/80 shrink-0" />
                          {dayTag && (
                            <span className="font-black text-sky-300">{dayTag} ·</span>
                          )}
                          <span>{dateText}</span>
                        </div>
                        <div className="flex items-center gap-1.5 text-amber-300 font-bold">
                          <Clock className="w-3.5 h-3.5 shrink-0" />
                          <span>{timeText}</span>
                        </div>
                      </div>

                      {/* Teams */}
                      <div className="flex items-center justify-between gap-2 text-sm sm:text-base font-black text-white">
                        <span className="truncate">{m.home}</span>
                        <span className="text-xs text-slate-500 font-mono shrink-0">VS</span>
                        <span className="truncate">{m.away}</span>
                      </div>

                      {/* Lock / Settled Banner when started, settled, or manually locked */}
                      {state.locked && (
                        <div
                          className={`flex items-center justify-center gap-1.5 text-[11px] font-bold py-1.5 px-3 rounded-xl border ${
                            m.resultWinner === 'cancelled'
                              ? 'bg-sky-500/10 border-sky-400/25 text-sky-200'
                              : m.resultWinner
                                ? 'bg-emerald-500/10 border-emerald-400/25 text-emerald-200'
                                : 'bg-rose-500/10 border-rose-400/25 text-rose-200'
                          }`}
                        >
                          <Lock className="w-3.5 h-3.5 shrink-0" />
                          <span>
                            {m.resultWinner === 'home'
                              ? `انتهت المباراة — النتيجة الرسمية: فوز ${m.home}`
                              : m.resultWinner === 'away'
                                ? `انتهت المباراة — النتيجة الرسمية: فوز ${m.away}`
                                : m.resultWinner === 'draw'
                                  ? 'انتهت المباراة — النتيجة الرسمية: تعادل'
                                  : m.resultWinner === 'cancelled'
                                    ? 'أُلغيت المباراة وتم إرجاع مبالغ الرهان'
                                    : state.isManualLock
                                      ? 'تم إقفال الرهان على هذه المباراة من قبل الإدارة'
                                      : state.status === 'finished'
                                        ? 'انتهت المباراة — بانتظار إعلان الفائز من الإدارة'
                                        : 'تم إقفال الرهان تلقائياً بعد بدء المباراة'}
                          </span>
                        </div>
                      )}

                      {/* 1X2 Odds */}
                      <div className="grid grid-cols-3 gap-2 text-xs">
                        {(
                          [
                            { market: 'home', label: '1', odd: m.odds.home },
                            { market: 'draw', label: 'X', odd: m.odds.draw },
                            { market: 'away', label: '2', odd: m.odds.away },
                          ] as { market: PickMarket; label: string; odd: number }[]
                        ).map((opt) => {
                          const active = isSelected(m.id, opt.market) && !state.locked;
                          return (
                            <button
                              key={opt.market}
                              type="button"
                              disabled={state.locked}
                              onClick={() => togglePick(m, opt.market)}
                              className={`py-2 px-2.5 rounded-xl border flex items-center justify-between font-mono transition-colors ${
                                state.locked
                                  ? 'bg-navy-950/40 text-slate-500 border-white/5 cursor-not-allowed'
                                  : active
                                    ? 'bg-amber-400 text-navy-950 border-amber-300 font-black'
                                    : 'bg-navy-950 text-slate-200 border-white/10 hover:border-sky-400/50'
                              }`}
                            >
                              <span
                                className={
                                  state.locked
                                    ? 'text-slate-600'
                                    : active
                                      ? 'text-navy-950'
                                      : 'text-slate-400'
                                }
                              >
                                {opt.label}
                              </span>
                              <span dir="ltr" className="font-bold tabular-nums inline-flex items-center gap-1">
                                {state.locked && <Lock className="w-3 h-3 text-rose-400/70" />}
                                {opt.odd.toFixed(2)}
                              </span>
                            </button>
                          );
                        })}
                      </div>

                      {/* Over / Under 2 Goals */}
                      <div className="grid grid-cols-2 gap-2 text-[11px]">
                        {(
                          [
                            { market: 'over2', label: 'أكثر من 2 هدف', odd: m.odds.over2 },
                            { market: 'under2', label: 'أقل من 2 هدف', odd: m.odds.under2 },
                          ] as { market: PickMarket; label: string; odd: number }[]
                        ).map((opt) => {
                          const active = isSelected(m.id, opt.market) && !state.locked;
                          return (
                            <button
                              key={opt.market}
                              type="button"
                              disabled={state.locked}
                              onClick={() => togglePick(m, opt.market)}
                              className={`py-1.5 px-3 rounded-lg border flex items-center justify-between transition-colors ${
                                state.locked
                                  ? 'bg-navy-950/35 text-slate-500 border-white/5 cursor-not-allowed'
                                  : active
                                    ? 'bg-sky-400 text-navy-950 border-sky-300 font-black'
                                    : 'bg-navy-950/60 text-slate-300 border-white/10 hover:border-sky-400/40'
                              }`}
                            >
                              <span>{opt.label}</span>
                              <span dir="ltr" className="font-mono font-bold tabular-nums inline-flex items-center gap-1">
                                {state.locked && <Lock className="w-3 h-3 text-rose-400/70" />}
                                {opt.odd.toFixed(2)}
                              </span>
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          </div>

          {/* Desktop Sticky Bet Slip */}
          <aside className="hidden lg:block lg:col-span-4 sticky top-20 studio-frame rounded-2xl p-4">
            {renderSlipContent()}
          </aside>
        </div>
      )}

      {/* Mobile Floating Bet Slip Bar */}
      {slip.length > 0 && viewMode === 'markets' && (
        <div className="lg:hidden fixed bottom-16 inset-x-3 z-30">
          <button
            type="button"
            onClick={() => setMobileSlipOpen(true)}
            className="w-full crash-orange-btn text-white font-black text-xs px-4 py-3 rounded-2xl shadow-2xl flex items-center justify-between"
          >
            <span className="inline-flex items-center gap-2">
              <Receipt className="w-4 h-4" />
              <span>قسيمة الرهان ({slip.length})</span>
            </span>
            <span dir="ltr" className="font-mono tabular-nums">
              {totalOdd.toFixed(2)}x · {fmtIQD(potentialReturn)}
            </span>
          </button>
        </div>
      )}

      {/* Mobile Bet Slip Drawer Modal */}
      {mobileSlipOpen && (
        <div
          className="lg:hidden fixed inset-0 z-50 bg-black/75 flex items-end justify-center"
          role="dialog"
          aria-modal="true"
          onClick={() => setMobileSlipOpen(false)}
        >
          <div
            className="surface-panel w-full rounded-t-3xl p-5 max-h-[85vh] overflow-y-auto"
            onClick={(e) => e.stopPropagation()}
          >
            {renderSlipContent()}
          </div>
        </div>
      )}
    </section>
  );
}
