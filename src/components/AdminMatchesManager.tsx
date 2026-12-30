import { useState } from 'react';
import {
  Ban,
  Calendar,
  CheckCircle2,
  Lock,
  Pencil,
  Plus,
  RotateCcw,
  Save,
  Trash2,
  Trophy,
  Unlock,
  X,
} from 'lucide-react';
import type {
  MatchBet,
  MatchItem,
  MatchLockMode,
  MatchResultGoals,
  MatchResultWinner,
} from '../types';
import { fmtIQD, recordTx, sfx } from '../lib/db';
import { settleMatchBetForResultAtomic } from '../lib/cloudSync';
import {
  buildDefaultMatches,
  clampOdd,
  DEFAULT_MATCH_DURATION_MIN,
  formatMatchDate,
  formatMatchTime,
  toDatetimeLocalValue,
} from '../lib/matches';

interface AdminMatchesManagerProps {
  matches: MatchItem[];
  matchBets: MatchBet[];
  onSaveMatch: (match: MatchItem) => Promise<void>;
  onDeleteMatch: (matchId: string) => Promise<void>;
  onReplaceAllMatches: (next: MatchItem[]) => Promise<void>;
  onToast: (msg: string, type?: 'info' | 'success' | 'error') => void;
}

interface DraftForm {
  id: string | null;
  group: MatchItem['group'];
  home: string;
  away: string;
  league: string;
  score: string;
  datetime: string;
  durationMin: number;
  lockMode: MatchLockMode;
  oddHome: string;
  oddDraw: string;
  oddAway: string;
  oddOver2: string;
  oddUnder2: string;
}

const emptyDraft = (): DraftForm => ({
  id: null,
  group: 'iraq',
  home: '',
  away: '',
  league: 'دوري نجوم العراق',
  score: '- : -',
  datetime: toDatetimeLocalValue(Date.now() + 3 * 3600_000),
  durationMin: DEFAULT_MATCH_DURATION_MIN,
  lockMode: 'auto',
  oddHome: '1.60',
  oddDraw: '2.60',
  oddAway: '2.20',
  oddOver2: '1.55',
  oddUnder2: '1.65',
});

const draftFromMatch = (m: MatchItem): DraftForm => ({
  id: m.id,
  group: m.group,
  home: m.home,
  away: m.away,
  league: m.league,
  score: m.score || '- : -',
  datetime: toDatetimeLocalValue(m.kickoffAt),
  durationMin: m.durationMin ?? DEFAULT_MATCH_DURATION_MIN,
  lockMode: m.lockMode ?? 'auto',
  oddHome: String(m.odds.home),
  oddDraw: String(m.odds.draw),
  oddAway: String(m.odds.away),
  oddOver2: String(m.odds.over2),
  oddUnder2: String(m.odds.under2),
});

export function AdminMatchesManager({
  matches,
  matchBets,
  onSaveMatch,
  onDeleteMatch,
  onReplaceAllMatches,
  onToast,
}: AdminMatchesManagerProps) {
  const [form, setForm] = useState<DraftForm>(emptyDraft);
  const [saving, setSaving] = useState(false);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [settlingMatchId, setSettlingMatchId] = useState<string | null>(null);
  const [goalsByMatch, setGoalsByMatch] = useState<Record<string, MatchResultGoals>>({});
  const [betFilter, setBetFilter] = useState<'pending' | 'all'>('pending');

  const settleMatchResult = async (m: MatchItem, winner: MatchResultWinner) => {
    if (settlingMatchId) return;
    sfx.click();
    setSettlingMatchId(m.id);
    try {
      const goals: MatchResultGoals =
        winner === 'cancelled' ? 'none' : goalsByMatch[m.id] ?? 'none';

      // Save official result & lock match on the unified server
      await onSaveMatch({
        ...m,
        lockMode: 'locked',
        resultWinner: winner,
        resultGoals: goals,
        settledAt: Date.now(),
      });

      const affected = matchBets.filter(
        (b) =>
          b.status === 'pending' &&
          b.picks.some((p) => p.matchId === m.id && p.result === 'pending')
      );

      let wonCount = 0;
      let lostCount = 0;
      let refundedCount = 0;
      let partialCount = 0;

      for (const bet of affected) {
        const res = await settleMatchBetForResultAtomic(bet.id, m.id, winner, goals);
        if (!res.ok) continue;
        if (res.status === 'won') {
          wonCount += 1;
          if (res.phone && res.payout) {
            await recordTx(res.phone, 'win', res.payout, `فوز رهان مباراة: ${m.teams}`);
          }
        } else if (res.status === 'lost') {
          lostCount += 1;
        } else if (res.status === 'refunded') {
          refundedCount += 1;
          if (res.phone && res.payout) {
            await recordTx(res.phone, 'admin_adjust', res.payout, `إرجاع رهان مباراة ملغاة: ${m.teams}`);
          }
        } else if (res.status === 'pending') {
          partialCount += 1;
        }
      }

      sfx.win();
      const summaryParts = [
        wonCount > 0 ? `${wonCount} فائز` : null,
        lostCount > 0 ? `${lostCount} خاسر` : null,
        refundedCount > 0 ? `${refundedCount} مُرجع` : null,
        partialCount > 0 ? `${partialCount} بانتظار مباريات أخرى` : null,
      ].filter(Boolean);
      onToast(
        summaryParts.length > 0
          ? `تمت تسوية ${m.teams}: ${summaryParts.join(' · ')}`
          : `تم اعتماد نتيجة ${m.teams} (لا توجد رهانات معلّقة)`,
        'success'
      );
    } finally {
      setSettlingMatchId(null);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (saving) return;
    const home = form.home.trim();
    const away = form.away.trim();
    const league = form.league.trim();
    if (!home || !away || !league) {
      onToast('أدخل اسم الفريقين واسم البطولة', 'error');
      return;
    }
    const parsedTime = new Date(form.datetime).getTime();
    if (!Number.isFinite(parsedTime) || parsedTime <= 0) {
      onToast('تاريخ ووقت المباراة غير صالح', 'error');
      return;
    }
    sfx.click();
    setSaving(true);
    try {
      const id = form.id || `m_${Date.now()}`;
      const homeOdd = clampOdd(Number(form.oddHome), 1.6);
      const match: MatchItem = {
        id,
        group: form.group,
        home,
        away,
        teams: `${home} × ${away}`,
        league,
        score: form.score.trim() || '- : -',
        odd: homeOdd,
        live: '',
        isLive: parsedTime <= Date.now(),
        kickoffAt: parsedTime,
        durationMin: Math.min(180, Math.max(30, Math.floor(Number(form.durationMin) || 105))),
        lockMode: form.lockMode,
        ...(form.id
          ? (() => {
              const prev = matches.find((item) => item.id === form.id);
              return prev?.resultWinner
                ? {
                    resultWinner: prev.resultWinner,
                    resultGoals: prev.resultGoals,
                    settledAt: prev.settledAt,
                  }
                : {};
            })()
          : {}),
        odds: {
          home: homeOdd,
          draw: clampOdd(Number(form.oddDraw), 2.6),
          away: clampOdd(Number(form.oddAway), 2.2),
          over2: clampOdd(Number(form.oddOver2), 1.55),
          under2: clampOdd(Number(form.oddUnder2), 1.65),
        },
      };
      await onSaveMatch(match);
      sfx.win();
      onToast(form.id ? 'تم تحديث بيانات المباراة والمضاعفات' : 'تمت إضافة المباراة بنجاح', 'success');
      setForm(emptyDraft());
    } finally {
      setSaving(false);
    }
  };

  const quickSetLockMode = async (m: MatchItem, mode: MatchLockMode) => {
    sfx.click();
    await onSaveMatch({ ...m, lockMode: mode });
    const msg =
      mode === 'locked'
        ? `تم إغلاق الرهان على ${m.teams}`
        : mode === 'open'
          ? `تم فتح الرهان يدوياً على ${m.teams}`
          : `تم إعادة ${m.teams} للإغلاق التلقائي بالوقت`;
    onToast(msg, 'info');
  };

  const handleResetDefaults = async () => {
    sfx.click();
    await onReplaceAllMatches(buildDefaultMatches(Date.now()));
    setForm(emptyDraft());
    onToast('تمت استعادة جدول المباريات الموزونة الافتراضي', 'success');
  };

  return (
    <div className="space-y-4">
      {/* Add / Edit Match Form */}
      <form onSubmit={handleSubmit} className="studio-frame rounded-2xl p-4 sm:p-5 space-y-4">
        <div className="flex items-center justify-between flex-wrap gap-2">
          <h3 className="text-sm font-black text-white flex items-center gap-2">
            {form.id ? (
              <>
                <Pencil className="w-4 h-4 text-amber-300" />
                <span>تعديل المباراة: {form.home} × {form.away}</span>
              </>
            ) : (
              <>
                <Plus className="w-4 h-4 text-emerald-400" />
                <span>إضافة مباراة جديدة (أكثر/أقل من 2 هدف)</span>
              </>
            )}
          </h3>
          {form.id && (
            <button
              type="button"
              onClick={() => setForm(emptyDraft())}
              className="text-xs text-slate-300 hover:text-white inline-flex items-center gap-1"
            >
              <X className="w-3.5 h-3.5" />
              <span>إلغاء التعديل</span>
            </button>
          )}
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
          <div className="space-y-1">
            <label className="text-slate-300 font-bold block">الفريق الأول (1)</label>
            <input
              type="text"
              value={form.home}
              onChange={(e) => setForm({ ...form, home: e.target.value })}
              placeholder="مثال: الزوراء"
              className="w-full bg-navy-950 border border-white/15 rounded-xl px-3 py-2 text-white outline-none focus:border-sky-400"
            />
          </div>
          <div className="space-y-1">
            <label className="text-slate-300 font-bold block">الفريق الثاني (2)</label>
            <input
              type="text"
              value={form.away}
              onChange={(e) => setForm({ ...form, away: e.target.value })}
              placeholder="مثال: القوة الجوية"
              className="w-full bg-navy-950 border border-white/15 rounded-xl px-3 py-2 text-white outline-none focus:border-sky-400"
            />
          </div>
          <div className="space-y-1">
            <label className="text-slate-300 font-bold block">اسم البطولة</label>
            <input
              type="text"
              value={form.league}
              onChange={(e) => setForm({ ...form, league: e.target.value })}
              placeholder="دوري نجوم العراق"
              className="w-full bg-navy-950 border border-white/15 rounded-xl px-3 py-2 text-white outline-none focus:border-sky-400"
            />
          </div>
          <div className="space-y-1">
            <label className="text-slate-300 font-bold block">التصنيف</label>
            <select
              value={form.group}
              onChange={(e) => setForm({ ...form, group: e.target.value as MatchItem['group'] })}
              className="w-full bg-navy-950 border border-white/15 rounded-xl px-3 py-2 text-white outline-none focus:border-sky-400"
            >
              <option value="iraq">دوري العراق</option>
              <option value="euro">الدوريات الأوروبية</option>
              <option value="ucl">دوري الأبطال</option>
            </select>
          </div>

          <div className="space-y-1">
            <label className="text-slate-300 font-bold block">التاريخ ووقت البداية</label>
            <input
              type="datetime-local"
              dir="ltr"
              value={form.datetime}
              onChange={(e) => setForm({ ...form, datetime: e.target.value })}
              className="w-full bg-navy-950 border border-white/15 rounded-xl px-3 py-2 text-white font-mono outline-none focus:border-sky-400"
            />
          </div>
          <div className="space-y-1">
            <label className="text-slate-300 font-bold block">النتيجة الحالية</label>
            <input
              type="text"
              dir="ltr"
              value={form.score}
              onChange={(e) => setForm({ ...form, score: e.target.value })}
              placeholder="- : -"
              className="w-full bg-navy-950 border border-white/15 rounded-xl px-3 py-2 text-white font-mono text-center outline-none focus:border-sky-400"
            />
          </div>
          <div className="space-y-1">
            <label className="text-slate-300 font-bold block">مدة المباراة (دقيقة)</label>
            <input
              type="number"
              min={30}
              max={180}
              value={form.durationMin}
              onChange={(e) => setForm({ ...form, durationMin: Number(e.target.value) })}
              className="w-full bg-navy-950 border border-white/15 rounded-xl px-3 py-2 text-white font-mono outline-none focus:border-sky-400"
            />
          </div>
          <div className="space-y-1">
            <label className="text-slate-300 font-bold block">نظام الإقفال</label>
            <select
              value={form.lockMode}
              onChange={(e) => setForm({ ...form, lockMode: e.target.value as MatchLockMode })}
              className="w-full bg-navy-950 border border-white/15 rounded-xl px-3 py-2 text-white outline-none focus:border-sky-400"
            >
              <option value="auto">تلقائي عند بدء المباراة</option>
              <option value="locked">إغلاق فوري (يدوي)</option>
              <option value="open">فتح يدوياً</option>
            </select>
          </div>
        </div>

        {/* Balanced Odds Inputs */}
        <div className="grid grid-cols-2 sm:grid-cols-5 gap-2.5 text-xs pt-2 border-t border-white/10">
          <div className="space-y-1">
            <label className="text-slate-400 font-bold block">فوز 1 (x)</label>
            <input
              type="number"
              step="0.05"
              min="1.05"
              max="15"
              dir="ltr"
              value={form.oddHome}
              onChange={(e) => setForm({ ...form, oddHome: e.target.value })}
              className="w-full bg-navy-950 border border-white/15 rounded-xl px-3 py-2 text-amber-300 font-mono font-bold outline-none focus:border-sky-400"
            />
          </div>
          <div className="space-y-1">
            <label className="text-slate-400 font-bold block">تعادل X (x)</label>
            <input
              type="number"
              step="0.05"
              min="1.05"
              max="15"
              dir="ltr"
              value={form.oddDraw}
              onChange={(e) => setForm({ ...form, oddDraw: e.target.value })}
              className="w-full bg-navy-950 border border-white/15 rounded-xl px-3 py-2 text-amber-300 font-mono font-bold outline-none focus:border-sky-400"
            />
          </div>
          <div className="space-y-1">
            <label className="text-slate-400 font-bold block">فوز 2 (x)</label>
            <input
              type="number"
              step="0.05"
              min="1.05"
              max="15"
              dir="ltr"
              value={form.oddAway}
              onChange={(e) => setForm({ ...form, oddAway: e.target.value })}
              className="w-full bg-navy-950 border border-white/15 rounded-xl px-3 py-2 text-amber-300 font-mono font-bold outline-none focus:border-sky-400"
            />
          </div>
          <div className="space-y-1">
            <label className="text-sky-300 font-bold block">أكثر من 2 هدف</label>
            <input
              type="number"
              step="0.05"
              min="1.05"
              max="15"
              dir="ltr"
              value={form.oddOver2}
              onChange={(e) => setForm({ ...form, oddOver2: e.target.value })}
              className="w-full bg-navy-950 border border-sky-400/25 rounded-xl px-3 py-2 text-sky-300 font-mono font-bold outline-none focus:border-sky-400"
            />
          </div>
          <div className="space-y-1">
            <label className="text-sky-300 font-bold block">أقل من 2 هدف</label>
            <input
              type="number"
              step="0.05"
              min="1.05"
              max="15"
              dir="ltr"
              value={form.oddUnder2}
              onChange={(e) => setForm({ ...form, oddUnder2: e.target.value })}
              className="w-full bg-navy-950 border border-sky-400/25 rounded-xl px-3 py-2 text-sky-300 font-mono font-bold outline-none focus:border-sky-400"
            />
          </div>
        </div>

        <div className="flex items-center justify-between flex-wrap gap-2">
          <button
            type="submit"
            disabled={saving}
            className="crash-orange-btn text-white font-black text-xs px-5 py-2.5 rounded-xl inline-flex items-center gap-1.5 disabled:opacity-60"
          >
            <Save className="w-4 h-4" />
            <span>{form.id ? 'حفظ التعديلات' : 'إضافة المباراة للقائمة'}</span>
          </button>

          <button
            type="button"
            onClick={() => void handleResetDefaults()}
            className="bg-navy-950 hover:bg-navy-800 border border-white/15 text-slate-200 font-bold text-xs px-4 py-2.5 rounded-xl inline-flex items-center gap-1.5"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            <span>استعادة القائمة الافتراضية</span>
          </button>
        </div>
      </form>

      {/* Matches List */}
      <div className="surface-panel rounded-2xl p-4 space-y-3">
        <h3 className="text-sm font-black text-white">
          جدول المباريات الحالية ({matches.length})
        </h3>
        {matches.length === 0 ? (
          <div className="py-8 text-center text-xs text-slate-400">
            لا توجد مباريات مضافة حالياً.
          </div>
        ) : (
          <div className="space-y-2.5">
            {matches.map((m) => {
              const mode = m.lockMode ?? 'auto';
              const pendingForMatch = matchBets.filter(
                (b) =>
                  b.status === 'pending' &&
                  b.picks.some((p) => p.matchId === m.id && p.result === 'pending')
              );
              const pendingVolume = pendingForMatch.reduce((acc, b) => acc + b.stake, 0);
              const goalChoice = goalsByMatch[m.id] ?? 'none';
              const isSettling = settlingMatchId === m.id;
              return (
                <div
                  key={m.id}
                  className="bg-navy-950/90 rounded-xl p-3.5 border border-white/10 space-y-2.5 text-xs"
                >
                  <div className="flex items-center justify-between gap-2 flex-wrap">
                    <div className="space-y-0.5">
                      <div className="font-black text-sm text-white flex items-center gap-2 flex-wrap">
                        <span>{m.teams}</span>
                        <span className="text-[11px] font-bold text-sky-300">{m.league}</span>
                        <span dir="ltr" className="font-mono text-amber-300 text-xs">
                          {m.score}
                        </span>
                        {pendingForMatch.length > 0 && (
                          <span className="px-2 py-0.5 rounded-md bg-amber-500/20 border border-amber-400/40 text-amber-200 text-[10px] font-black">
                            {pendingForMatch.length} رهان معلّق · {fmtIQD(pendingVolume)}
                          </span>
                        )}
                        {m.resultWinner && (
                          <span
                            className={`px-2 py-0.5 rounded-md text-[10px] font-black inline-flex items-center gap-1 border ${
                              m.resultWinner === 'cancelled'
                                ? 'bg-sky-500/15 border-sky-400/35 text-sky-200'
                                : 'bg-emerald-500/15 border-emerald-400/35 text-emerald-300'
                            }`}
                          >
                            <CheckCircle2 className="w-3 h-3" />
                            {m.resultWinner === 'home'
                              ? `تمت التسوية: فوز ${m.home}`
                              : m.resultWinner === 'away'
                                ? `تمت التسوية: فوز ${m.away}`
                                : m.resultWinner === 'draw'
                                  ? 'تمت التسوية: تعادل'
                                  : 'ملغاة (تم الإرجاع)'}
                          </span>
                        )}
                      </div>
                      <div className="text-[11px] text-slate-400 flex items-center gap-2 flex-wrap">
                        <span className="inline-flex items-center gap-1">
                          <Calendar className="w-3 h-3" />
                          {formatMatchDate(m.kickoffAt)} · {formatMatchTime(m.kickoffAt)}
                        </span>
                      </div>
                    </div>

                    <div className="font-mono text-[11px] text-slate-300 flex items-center gap-2 flex-wrap" dir="ltr">
                      <span>1: <strong className="text-amber-300">{m.odds.home.toFixed(2)}</strong></span>
                      <span>X: <strong className="text-amber-300">{m.odds.draw.toFixed(2)}</strong></span>
                      <span>2: <strong className="text-amber-300">{m.odds.away.toFixed(2)}</strong></span>
                      <span>+2: <strong className="text-sky-300">{m.odds.over2.toFixed(2)}</strong></span>
                      <span>-2: <strong className="text-sky-300">{m.odds.under2.toFixed(2)}</strong></span>
                    </div>
                  </div>

                  {/* Admin Result Settlement Controls */}
                  <div className="bg-navy-900/90 border border-amber-400/20 rounded-xl p-2.5 space-y-2">
                    <div className="flex items-center justify-between flex-wrap gap-2 text-[11px]">
                      <span className="font-black text-amber-300 inline-flex items-center gap-1">
                        <Trophy className="w-3.5 h-3.5" />
                        <span>تحديد نتيجة المباراة وتسوية الرهانات</span>
                      </span>
                      <div className="flex items-center gap-1">
                        <span className="text-slate-400 ml-1">الأهداف:</span>
                        {(
                          [
                            { id: 'none', label: 'تجاوز' },
                            { id: 'over2', label: '+2 هدف' },
                            { id: 'under2', label: '-2 هدف' },
                          ] as { id: MatchResultGoals; label: string }[]
                        ).map((g) => (
                          <button
                            key={g.id}
                            type="button"
                            onClick={() =>
                              setGoalsByMatch((prev) => ({ ...prev, [m.id]: g.id }))
                            }
                            className={`px-2 py-0.5 rounded-md border text-[10px] font-bold ${
                              goalChoice === g.id
                                ? 'bg-sky-400 text-navy-950 border-sky-300'
                                : 'bg-navy-950 text-slate-300 border-white/10'
                            }`}
                          >
                            {g.label}
                          </button>
                        ))}
                      </div>
                    </div>

                    <div className="flex items-center gap-1.5 flex-wrap text-[11px] font-bold">
                      <button
                        type="button"
                        disabled={isSettling}
                        onClick={() => void settleMatchResult(m, 'home')}
                        className="px-3 py-1.5 rounded-lg bg-emerald-500/20 hover:bg-emerald-500/30 border border-emerald-400/40 text-emerald-200 disabled:opacity-50"
                      >
                        فوز {m.home}
                      </button>
                      <button
                        type="button"
                        disabled={isSettling}
                        onClick={() => void settleMatchResult(m, 'draw')}
                        className="px-3 py-1.5 rounded-lg bg-amber-500/20 hover:bg-amber-500/30 border border-amber-400/40 text-amber-200 disabled:opacity-50"
                      >
                        تعادل
                      </button>
                      <button
                        type="button"
                        disabled={isSettling}
                        onClick={() => void settleMatchResult(m, 'away')}
                        className="px-3 py-1.5 rounded-lg bg-emerald-500/20 hover:bg-emerald-500/30 border border-emerald-400/40 text-emerald-200 disabled:opacity-50"
                      >
                        فوز {m.away}
                      </button>
                      <button
                        type="button"
                        disabled={isSettling}
                        onClick={() => void settleMatchResult(m, 'cancelled')}
                        className="px-3 py-1.5 rounded-lg bg-sky-500/15 hover:bg-sky-500/25 border border-sky-400/35 text-sky-200 inline-flex items-center gap-1 disabled:opacity-50"
                      >
                        <Ban className="w-3 h-3" />
                        <span>إلغاء وإرجاع</span>
                      </button>
                    </div>
                  </div>

                  <div className="flex items-center gap-1.5 flex-wrap text-[11px] font-bold">
                    <button
                      type="button"
                      onClick={() => void quickSetLockMode(m, 'auto')}
                      className={`px-2.5 py-1.5 rounded-lg border ${
                        mode === 'auto'
                          ? 'bg-emerald-500/20 border-emerald-400/40 text-emerald-300'
                          : 'bg-navy-900 border-white/10 text-slate-300'
                      }`}
                    >
                      تلقائي
                    </button>
                    <button
                      type="button"
                      onClick={() => void quickSetLockMode(m, 'locked')}
                      className={`px-2.5 py-1.5 rounded-lg border inline-flex items-center gap-1 ${
                        mode === 'locked'
                          ? 'bg-rose-500/20 border-rose-400/40 text-rose-200'
                          : 'bg-navy-900 border-white/10 text-slate-300'
                      }`}
                    >
                      <Lock className="w-3 h-3" />
                      <span>قفل</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => void quickSetLockMode(m, 'open')}
                      className={`px-2.5 py-1.5 rounded-lg border inline-flex items-center gap-1 ${
                        mode === 'open'
                          ? 'bg-sky-500/20 border-sky-400/40 text-sky-200'
                          : 'bg-navy-900 border-white/10 text-slate-300'
                      }`}
                    >
                      <Unlock className="w-3 h-3" />
                      <span>فتح</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => setForm(draftFromMatch(m))}
                      className="px-2.5 py-1.5 rounded-lg bg-navy-800 hover:bg-navy-700 border border-white/10 text-amber-300 inline-flex items-center gap-1"
                    >
                      <Pencil className="w-3 h-3" />
                      <span>تعديل</span>
                    </button>

                    {confirmDeleteId === m.id ? (
                      <div className="inline-flex items-center gap-1">
                        <button
                          type="button"
                          onClick={async () => {
                            await onDeleteMatch(m.id);
                            setConfirmDeleteId(null);
                            onToast(`تم حذف مباراة ${m.teams}`, 'info');
                          }}
                          className="px-2.5 py-1.5 rounded-lg bg-rose-600 text-white"
                        >
                          تأكيد الحذف
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteId(null)}
                          className="px-2 py-1.5 rounded-lg bg-navy-800 text-slate-300"
                        >
                          إلغاء
                        </button>
                      </div>
                    ) : (
                      <button
                        type="button"
                        onClick={() => setConfirmDeleteId(m.id)}
                        className="px-2.5 py-1.5 rounded-lg bg-rose-500/10 hover:bg-rose-500/20 border border-rose-400/25 text-rose-300 inline-flex items-center gap-1"
                      >
                        <Trash2 className="w-3 h-3" />
                        <span>حذف</span>
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Unified Pending & Settled Match Bets Log */}
      <div className="surface-panel rounded-2xl p-4 space-y-3">
        <div className="flex items-center justify-between flex-wrap gap-2">
          <h3 className="text-sm font-black text-white">
            طلبات رهانات المباريات ({matchBets.filter((b) => b.status === 'pending').length} معلّق)
          </h3>
          <div className="bg-navy-950 p-1 rounded-xl border border-white/10 flex text-[11px] font-bold">
            <button
              type="button"
              onClick={() => setBetFilter('pending')}
              className={`px-3 py-1 rounded-lg ${
                betFilter === 'pending' ? 'bg-amber-400 text-navy-950' : 'text-slate-300'
              }`}
            >
              المعلّقة
            </button>
            <button
              type="button"
              onClick={() => setBetFilter('all')}
              className={`px-3 py-1 rounded-lg ${
                betFilter === 'all' ? 'bg-amber-400 text-navy-950' : 'text-slate-300'
              }`}
            >
              الكل ({matchBets.length})
            </button>
          </div>
        </div>

        {(() => {
          const rows =
            betFilter === 'pending'
              ? matchBets.filter((b) => b.status === 'pending')
              : matchBets;
          if (rows.length === 0) {
            return (
              <div className="py-6 text-center text-xs text-slate-400">
                لا توجد طلبات رهان {betFilter === 'pending' ? 'معلّقة' : ''} حالياً.
              </div>
            );
          }
          return (
            <div className="space-y-2">
              {rows.slice(0, 60).map((b) => (
                <div
                  key={b.id}
                  className="bg-navy-950/90 rounded-xl p-3 border border-white/10 text-xs space-y-1.5"
                >
                  <div className="flex items-center justify-between flex-wrap gap-2">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="font-black text-white">{b.userName}</span>
                      <span dir="ltr" className="font-mono text-slate-400 text-[11px]">
                        {b.phone}
                      </span>
                      <span className="font-mono text-amber-300 font-bold">
                        {fmtIQD(b.stake)}
                      </span>
                      <span dir="ltr" className="font-mono text-sky-300 text-[11px]">
                        {b.totalOdd.toFixed(2)}x
                      </span>
                    </div>
                    <span
                      className={`font-black text-[11px] ${
                        b.status === 'won'
                          ? 'text-emerald-400'
                          : b.status === 'lost'
                            ? 'text-rose-400'
                            : b.status === 'refunded'
                              ? 'text-sky-300'
                              : 'text-amber-300'
                      }`}
                    >
                      {b.status === 'won'
                        ? `فاز (+${fmtIQD(b.payout)})`
                        : b.status === 'lost'
                          ? 'خسر'
                          : b.status === 'refunded'
                            ? 'مُرجع'
                            : `معلّق (ربح متوقع ${fmtIQD(b.potentialPayout)})`}
                    </span>
                  </div>
                  <div className="text-[11px] text-slate-300 leading-relaxed">
                    {b.picksSummary}
                  </div>
                </div>
              ))}
            </div>
          );
        })()}
      </div>
    </div>
  );
}
