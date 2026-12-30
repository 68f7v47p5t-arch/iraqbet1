import { useState } from 'react';
import {
  Check,
  Clock,
  Copy,
  Dices,
  Loader2,
  Search,
  Swords,
  Trash2,
  UserCheck,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import { fmtIQD } from '../lib/db';
import type {
  FriendRelation,
  FriendUser,
  GameInviteItem,
  OnlineGameId,
  SocialSnapshot,
} from '../lib/onlineApi';
import { PlayerAvatar } from './PlayerAvatar';

const GAME_TITLES: Record<OnlineGameId, string> = {
  backgammon_3d: 'طاولة زهر',
  xo_duel: 'تحدي إكس أو',
};

interface FriendsSearchBarProps {
  myRefCode: string;
  social: SocialSnapshot | null;
  busy: boolean;
  onSearchCode: (code: string) => Promise<{
    found: boolean;
    player: (FriendUser & { relation: FriendRelation }) | null;
  }>;
  onSendRequest: (target: {
    toPhone?: string;
    toName?: string;
    toAvatar?: string;
    refCode?: string;
  }) => Promise<boolean>;
  onRespondRequest: (fromPhone: string, action: 'accept' | 'decline') => Promise<void>;
  onRemoveFriend: (targetPhone: string) => Promise<void>;
  onOpenInviteModal: (gameId: OnlineGameId) => void;
  onQuickInvite: (friendPhone: string, gameId: OnlineGameId) => Promise<void>;
  onCopyMyCode: () => void;
}

export function FriendsSearchBar({
  myRefCode,
  social,
  busy,
  onSearchCode,
  onSendRequest,
  onRespondRequest,
  onRemoveFriend,
  onOpenInviteModal,
  onQuickInvite,
  onCopyMyCode,
}: FriendsSearchBarProps) {
  const [codeInput, setCodeInput] = useState('');
  const [searching, setSearching] = useState(false);
  const [searched, setSearched] = useState(false);
  const [foundPlayer, setFoundPlayer] = useState<
    (FriendUser & { relation: FriendRelation }) | null
  >(null);
  const [friendsExpanded, setFriendsExpanded] = useState(false);

  const friends = social?.friends ?? [];
  const incomingRequests = social?.incomingRequests ?? [];
  const onlineFriendsCount = friends.filter((f) => f.online).length;

  const handleSubmitSearch = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = codeInput.trim().toUpperCase();
    if (cleaned.length < 3 || searching) return;
    setSearching(true);
    setSearched(false);
    try {
      const res = await onSearchCode(cleaned);
      setFoundPlayer(res.found ? res.player : null);
      setSearched(true);
    } finally {
      setSearching(false);
    }
  };

  // Keep search result relation synced with live social state
  const liveRelation: FriendRelation | null = foundPlayer
    ? social?.friends.some((f) => f.phone === foundPlayer.phone)
      ? 'friend'
      : social?.incomingRequests.some((r) => r.phone === foundPlayer.phone)
        ? 'incoming'
        : social?.outgoingRequests.some((r) => r.phone === foundPlayer.phone)
          ? 'outgoing'
          : foundPlayer.relation
    : null;

  return (
    <div className="studio-frame rounded-2xl p-3.5 sm:p-4 space-y-3 border border-sky-400/20">
      {/* Top Row: Invite-Code Search Bar + My Invite Code + Friends Toggle */}
      <div className="flex flex-col lg:flex-row lg:items-center gap-2.5">
        <form
          onSubmit={(e) => void handleSubmitSearch(e)}
          className="flex-1 flex items-center gap-2 min-w-0"
        >
          <div className="relative flex-1 min-w-0">
            <Search className="w-4 h-4 text-sky-400 absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={codeInput}
              onChange={(e) => {
                setCodeInput(e.target.value.toUpperCase());
                if (searched) setSearched(false);
              }}
              placeholder="ابحث عن صديق بكود الدعوة (مثال: IRQ1234)"
              dir="auto"
              className="w-full h-10 bg-navy-950/95 border border-white/15 focus:border-sky-400 rounded-xl pr-9 pl-9 text-xs sm:text-sm text-white placeholder:text-slate-400 font-bold outline-none transition-colors"
            />
            {codeInput && (
              <button
                type="button"
                onClick={() => {
                  setCodeInput('');
                  setFoundPlayer(null);
                  setSearched(false);
                }}
                className="w-6 h-6 rounded-full bg-white/10 hover:bg-white/20 text-slate-300 flex items-center justify-center absolute left-2 top-1/2 -translate-y-1/2"
                aria-label="مسح"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
          <button
            type="submit"
            disabled={searching || codeInput.trim().length < 3}
            className="h-10 px-4 rounded-xl bg-sky-600 hover:bg-sky-500 disabled:opacity-55 text-white text-xs font-black inline-flex items-center gap-1.5 shrink-0"
          >
            {searching ? (
              <Loader2 className="w-4 h-4 animate-spin" />
            ) : (
              <UserPlus className="w-4 h-4" />
            )}
            <span>بحث</span>
          </button>
        </form>

        <div className="flex items-center gap-2 shrink-0 flex-wrap">
          {myRefCode && (
            <button
              type="button"
              onClick={onCopyMyCode}
              className="h-10 px-3 rounded-xl bg-navy-950/90 hover:bg-navy-800 border border-emerald-400/30 text-xs inline-flex items-center gap-2 transition-colors"
              title="نسخ كود الدعوة الخاص بك"
            >
              <span className="text-slate-400 font-bold">كودي:</span>
              <span className="font-mono font-black text-emerald-300" dir="ltr">
                {myRefCode}
              </span>
              <Copy className="w-3.5 h-3.5 text-emerald-300" />
            </button>
          )}
          <button
            type="button"
            onClick={() => setFriendsExpanded((v) => !v)}
            className={`h-10 px-3 rounded-xl border text-xs font-black inline-flex items-center gap-1.5 transition-colors ${
              friendsExpanded || incomingRequests.length > 0
                ? 'bg-amber-400/18 border-amber-400/45 text-amber-200'
                : 'bg-navy-950/90 hover:bg-navy-800 border-white/15 text-slate-100'
            }`}
          >
            <Users className="w-4 h-4 text-sky-300" />
            <span>
              الأصدقاء ({friends.length})
              {onlineFriendsCount > 0 ? ` · ${onlineFriendsCount} متصل` : ''}
            </span>
            {incomingRequests.length > 0 && (
              <span className="min-w-[18px] h-[18px] px-1 rounded-full bg-rose-500 text-white text-[10px] font-black flex items-center justify-center">
                {incomingRequests.length}
              </span>
            )}
          </button>
        </div>
      </div>

      {/* Search Result Card */}
      {searched && (
        <div className="rounded-xl bg-navy-950/90 border border-white/12 p-3">
          {foundPlayer ? (
            <div className="flex items-center justify-between gap-3 flex-wrap">
              <div className="flex items-center gap-2.5 min-w-0">
                <div className="relative shrink-0">
                  <PlayerAvatar name={foundPlayer.name} avatar={foundPlayer.avatar} size="md" />
                  <span
                    className={`absolute -bottom-0.5 -left-0.5 w-3 h-3 rounded-full border-2 border-navy-950 ${
                      foundPlayer.online ? 'bg-emerald-400' : 'bg-slate-500'
                    }`}
                  />
                </div>
                <div className="min-w-0">
                  <div className="text-sm font-black text-white truncate">{foundPlayer.name}</div>
                  <div className="text-[11px] text-slate-400 flex items-center gap-2 flex-wrap">
                    <span className="font-mono text-emerald-300" dir="ltr">
                      {foundPlayer.refCode || codeInput.trim().toUpperCase()}
                    </span>
                    <span aria-hidden="true">·</span>
                    <span className="font-mono" dir="ltr">
                      {foundPlayer.rating} ELO
                    </span>
                    <span aria-hidden="true">·</span>
                    <span className={foundPlayer.online ? 'text-emerald-400 font-bold' : ''}>
                      {foundPlayer.online ? 'متصل الآن' : 'غير متصل'}
                    </span>
                  </div>
                </div>
              </div>

              <div className="flex items-center gap-2 shrink-0 flex-wrap">
                {liveRelation === 'self' ? (
                  <span className="text-[11px] font-bold text-slate-400 px-2.5 py-1 rounded-lg bg-white/5">
                    هذا حسابك
                  </span>
                ) : liveRelation === 'friend' ? (
                  <>
                    <span className="text-[11px] font-black text-emerald-300 inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-emerald-500/15 border border-emerald-400/35">
                      <UserCheck className="w-3.5 h-3.5" />
                      <span>صديقك</span>
                    </span>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void onQuickInvite(foundPlayer.phone, 'backgammon_3d')}
                      className="px-3 py-1.5 rounded-lg crash-orange-btn text-white text-xs font-black inline-flex items-center gap-1"
                    >
                      <Dices className="w-3.5 h-3.5" />
                      <span>دعوة للطاولة</span>
                    </button>
                  </>
                ) : liveRelation === 'incoming' ? (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void onRespondRequest(foundPlayer.phone, 'accept')}
                    className="px-3.5 py-1.5 rounded-lg bg-emerald-500 hover:bg-emerald-400 text-navy-950 text-xs font-black inline-flex items-center gap-1"
                  >
                    <Check className="w-3.5 h-3.5" />
                    <span>قبول الصداقة</span>
                  </button>
                ) : liveRelation === 'outgoing' ? (
                  <span className="text-[11px] font-bold text-amber-200 inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-amber-500/15 border border-amber-400/35">
                    <Clock className="w-3.5 h-3.5" />
                    <span>تم إرسال الطلب</span>
                  </span>
                ) : (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() =>
                      void onSendRequest({
                        toPhone: foundPlayer.phone,
                        toName: foundPlayer.name,
                        toAvatar: foundPlayer.avatar,
                        refCode: foundPlayer.refCode || codeInput.trim().toUpperCase(),
                      })
                    }
                    className="px-3.5 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-black inline-flex items-center gap-1.5"
                  >
                    <UserPlus className="w-3.5 h-3.5" />
                    <span>+ إضافة صديق</span>
                  </button>
                )}
              </div>
            </div>
          ) : (
            <div className="text-xs text-slate-300 text-center py-1">
              لم يتم العثور على لاعب بهذا الكود ({codeInput.trim().toUpperCase()}). تأكد من الكود أو
              اطلب من صديقك فتح صفحة الأونلاين مرة واحدة.
            </div>
          )}
        </div>
      )}

      {/* Incoming Friend Requests */}
      {incomingRequests.length > 0 && (
        <div className="space-y-2 pt-1 border-t border-white/10">
          <div className="text-[11px] font-black text-amber-300">
            طلبات صداقة واردة ({incomingRequests.length})
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            {incomingRequests.map((req) => (
              <div
                key={req.id}
                className="rounded-xl bg-amber-500/10 border border-amber-400/30 p-2.5 flex items-center justify-between gap-2"
              >
                <div className="flex items-center gap-2 min-w-0">
                  <PlayerAvatar name={req.name} avatar={req.avatar} size="sm" />
                  <div className="min-w-0">
                    <div className="text-xs font-black text-white truncate">{req.name}</div>
                    <div className="text-[10px] font-mono text-amber-200/80" dir="ltr">
                      {req.refCode || `${req.rating} ELO`}
                    </div>
                  </div>
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void onRespondRequest(req.phone, 'accept')}
                    className="h-7 px-2.5 rounded-lg bg-emerald-500 hover:bg-emerald-400 text-navy-950 text-[11px] font-black inline-flex items-center gap-1"
                  >
                    <Check className="w-3 h-3" />
                    <span>قبول</span>
                  </button>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void onRespondRequest(req.phone, 'decline')}
                    className="h-7 w-7 rounded-lg bg-white/10 hover:bg-rose-500/30 text-slate-200 flex items-center justify-center"
                    title="رفض"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Expandable Friends List */}
      {friendsExpanded && (
        <div className="space-y-2.5 pt-2 border-t border-white/10">
          <div className="flex items-center justify-between gap-2 flex-wrap">
            <span className="text-xs font-black text-sky-200">
              قائمة أصدقائك ({friends.length})
            </span>
            <button
              type="button"
              onClick={() => onOpenInviteModal('backgammon_3d')}
              className="text-[11px] font-black text-amber-300 hover:text-amber-200 underline"
            >
              دعوة صديق للطاولة
            </button>
          </div>
          {friends.length === 0 ? (
            <div className="rounded-xl bg-navy-950/70 border border-white/10 p-4 text-center text-xs text-slate-400">
              لا يوجد أصدقاء بعد — ابحث بكود الدعوة بالأعلى أو اضغط على علامة + بجانب الخصم داخل
              اللعبة!
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
              {friends.map((f) => (
                <div
                  key={f.phone}
                  className="rounded-xl bg-navy-950/85 border border-white/10 p-2.5 flex items-center justify-between gap-2"
                >
                  <div className="flex items-center gap-2 min-w-0">
                    <div className="relative shrink-0">
                      <PlayerAvatar name={f.name} avatar={f.avatar} size="sm" />
                      <span
                        className={`absolute -bottom-0.5 -left-0.5 w-2.5 h-2.5 rounded-full border-2 border-navy-950 ${
                          f.online ? 'bg-emerald-400' : 'bg-slate-500'
                        }`}
                      />
                    </div>
                    <div className="min-w-0">
                      <div className="text-xs font-black text-white truncate">{f.name}</div>
                      <div className="text-[10px] text-slate-400 flex items-center gap-1.5">
                        <span className={f.online ? 'text-emerald-400 font-bold' : ''}>
                          {f.inMatch ? 'داخل مباراة' : f.online ? 'متصل' : 'غير متصل'}
                        </span>
                        <span aria-hidden="true">·</span>
                        <span className="font-mono" dir="ltr">
                          {f.rating}
                        </span>
                      </div>
                    </div>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      disabled={busy || f.inMatch}
                      onClick={() => void onQuickInvite(f.phone, 'backgammon_3d')}
                      className="h-7 px-2.5 rounded-lg crash-orange-btn text-white text-[10px] font-black inline-flex items-center gap-1 disabled:opacity-45"
                      title="دعوة للعب طاولة زهر"
                    >
                      <Dices className="w-3 h-3" />
                      <span>طاولة</span>
                    </button>
                    <button
                      type="button"
                      disabled={busy || f.inMatch}
                      onClick={() => void onQuickInvite(f.phone, 'xo_duel')}
                      className="h-7 px-2 rounded-lg bg-sky-600 hover:bg-sky-500 text-white text-[10px] font-black inline-flex items-center gap-1 disabled:opacity-45"
                      title="دعوة للعب إكس أو"
                    >
                      <Swords className="w-3 h-3" />
                      <span>XO</span>
                    </button>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void onRemoveFriend(f.phone)}
                      className="h-7 w-7 rounded-lg bg-white/8 hover:bg-rose-500/25 text-slate-400 hover:text-rose-200 flex items-center justify-center transition-colors"
                      title="إزالة صديق"
                    >
                      <Trash2 className="w-3 h-3" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

interface IncomingInvitesBannerProps {
  invites: GameInviteItem[];
  busy: boolean;
  nowMs: number;
  onRespond: (inviteId: string, action: 'accept' | 'decline') => Promise<void>;
}

export function IncomingInvitesBanner({
  invites,
  busy,
  nowMs,
  onRespond,
}: IncomingInvitesBannerProps) {
  if (invites.length === 0) return null;
  return (
    <div className="space-y-2">
      {invites.map((inv) => {
        const sender = inv.from;
        const secLeft = Math.max(0, Math.ceil((inv.expiresAt - nowMs) / 1000));
        return (
          <div
            key={inv.id}
            className="animate-toast-in rounded-2xl bg-gradient-to-l from-emerald-900/90 via-[#0f2f2b]/95 to-navy-950/95 border border-emerald-400/60 p-3.5 sm:px-4 shadow-[0_10px_30px_rgba(16,185,129,0.22)] flex items-center justify-between gap-3 flex-wrap"
          >
            <div className="flex items-center gap-3 min-w-0">
              <PlayerAvatar name={sender?.name || 'صديق'} avatar={sender?.avatar} size="md" />
              <div className="min-w-0 space-y-0.5">
                <div className="text-xs sm:text-sm font-black text-white truncate">
                  {sender?.name || 'صديقك'} يدعوك للعب{' '}
                  <span className="text-amber-300">{GAME_TITLES[inv.gameId]}</span>
                </div>
                <div className="text-[11px] text-emerald-200/90 font-bold flex items-center gap-2">
                  <span>الدخول: {fmtIQD(inv.betAmount)}</span>
                  <span aria-hidden="true">·</span>
                  <span className="font-mono tabular-nums" dir="ltr">
                    {secLeft}s
                  </span>
                </div>
              </div>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                disabled={busy}
                onClick={() => void onRespond(inv.id, 'accept')}
                className="h-9 px-4 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-navy-950 text-xs font-black inline-flex items-center gap-1.5 shadow-lg animate-pulse hover:animate-none"
              >
                <Check className="w-4 h-4 stroke-[3]" />
                <span>قبول والبدء</span>
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => void onRespond(inv.id, 'decline')}
                className="h-9 px-3 rounded-xl bg-white/10 hover:bg-rose-500/30 text-slate-200 text-xs font-bold"
              >
                رفض
              </button>
            </div>
          </div>
        );
      })}
    </div>
  );
}

interface PlayWithFriendModalProps {
  gameId: OnlineGameId;
  betAmount: number;
  social: SocialSnapshot | null;
  busy: boolean;
  onClose: () => void;
  onInviteFriend: (friendPhone: string, gameId: OnlineGameId) => Promise<void>;
  onCancelInvite: (inviteId: string) => Promise<void>;
  onSearchCode: (code: string) => Promise<{
    found: boolean;
    player: (FriendUser & { relation: FriendRelation }) | null;
  }>;
  onSendRequest: (target: {
    toPhone?: string;
    toName?: string;
    toAvatar?: string;
    refCode?: string;
  }) => Promise<boolean>;
}

export function PlayWithFriendModal({
  gameId,
  betAmount,
  social,
  busy,
  onClose,
  onInviteFriend,
  onCancelInvite,
  onSearchCode,
  onSendRequest,
}: PlayWithFriendModalProps) {
  const [quickCode, setQuickCode] = useState('');
  const [searching, setSearching] = useState(false);
  const [searchedPlayer, setSearchedPlayer] = useState<
    (FriendUser & { relation: FriendRelation }) | null
  >(null);
  const [notFound, setNotFound] = useState(false);

  const friends = social?.friends ?? [];
  const outgoingInvites = (social?.outgoingInvites ?? []).filter((i) => i.gameId === gameId);

  const handleQuickLookup = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = quickCode.trim().toUpperCase();
    if (cleaned.length < 3 || searching) return;
    setSearching(true);
    setNotFound(false);
    try {
      const res = await onSearchCode(cleaned);
      if (res.found && res.player) {
        setSearchedPlayer(res.player);
      } else {
        setSearchedPlayer(null);
        setNotFound(true);
      }
    } finally {
      setSearching(false);
    }
  };

  return (
    <div className="fixed inset-0 z-[80] bg-black/70 backdrop-blur-xs flex items-center justify-center p-3">
      <div className="w-full max-w-md studio-frame rounded-2xl p-4 sm:p-5 space-y-4 border border-sky-400/35 max-h-[88vh] flex flex-col">
        <div className="flex items-center justify-between gap-2 shrink-0">
          <div>
            <h3 className="text-base font-black text-white">
              لعب مع صديق — {GAME_TITLES[gameId]}
            </h3>
            <p className="text-[11px] text-slate-300 mt-0.5">
              اختر صديقاً أو ابحث بكود الدعوة لإرسال دعوة فورية ({fmtIQD(betAmount)})
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="w-8 h-8 rounded-lg bg-white/10 hover:bg-white/20 text-slate-200 flex items-center justify-center"
            aria-label="إغلاق"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Quick invite by code */}
        <form onSubmit={(e) => void handleQuickLookup(e)} className="flex items-center gap-2 shrink-0">
          <input
            type="text"
            value={quickCode}
            onChange={(e) => setQuickCode(e.target.value.toUpperCase())}
            placeholder="كود دعوة صديق جديد..."
            className="flex-1 h-9 bg-navy-950 border border-white/15 focus:border-sky-400 rounded-xl px-3 text-xs text-white font-bold outline-none"
          />
          <button
            type="submit"
            disabled={searching || quickCode.trim().length < 3}
            className="h-9 px-3.5 rounded-xl bg-sky-600 hover:bg-sky-500 disabled:opacity-55 text-white text-xs font-black"
          >
            {searching ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : 'بحث'}
          </button>
        </form>

        {notFound && (
          <div className="text-[11px] text-rose-300 text-center bg-rose-500/10 border border-rose-400/25 rounded-lg py-2 px-3">
            لم يتم العثور على لاعب بهذا الكود.
          </div>
        )}

        {searchedPlayer && searchedPlayer.relation !== 'self' && (
          <div className="rounded-xl bg-sky-500/10 border border-sky-400/35 p-2.5 flex items-center justify-between gap-2 shrink-0">
            <div className="flex items-center gap-2 min-w-0">
              <PlayerAvatar name={searchedPlayer.name} avatar={searchedPlayer.avatar} size="sm" />
              <div className="min-w-0">
                <div className="text-xs font-black text-white truncate">{searchedPlayer.name}</div>
                <div className="text-[10px] font-mono text-sky-200" dir="ltr">
                  {searchedPlayer.refCode} · {searchedPlayer.rating} ELO
                </div>
              </div>
            </div>
            <div className="flex items-center gap-1.5 shrink-0">
              {searchedPlayer.relation === 'none' && (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() =>
                    void onSendRequest({
                      toPhone: searchedPlayer.phone,
                      toName: searchedPlayer.name,
                      toAvatar: searchedPlayer.avatar,
                      refCode: searchedPlayer.refCode,
                    })
                  }
                  className="h-8 px-2.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-[11px] font-black"
                >
                  + إضافة
                </button>
              )}
              <button
                type="button"
                disabled={busy || searchedPlayer.inMatch}
                onClick={() => void onInviteFriend(searchedPlayer.phone, gameId)}
                className="h-8 px-3 rounded-lg crash-orange-btn text-white text-[11px] font-black disabled:opacity-50"
              >
                دعوة للعب
              </button>
            </div>
          </div>
        )}

        {/* Active outgoing invites */}
        {outgoingInvites.length > 0 && (
          <div className="space-y-1.5 shrink-0">
            {outgoingInvites.map((inv) => (
              <div
                key={inv.id}
                className="rounded-xl bg-amber-500/15 border border-amber-400/40 px-3 py-2 flex items-center justify-between gap-2 text-xs"
              >
                <div className="flex items-center gap-2 text-amber-200 font-bold min-w-0">
                  <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
                  <span className="truncate">بانتظار رد {inv.to?.name || 'صديقك'}...</span>
                </div>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void onCancelInvite(inv.id)}
                  className="text-[11px] font-bold text-rose-300 hover:text-rose-200 shrink-0"
                >
                  إلغاء
                </button>
              </div>
            ))}
          </div>
        )}

        {/* Friends List */}
        <div className="flex-1 min-h-0 overflow-y-auto space-y-2 pr-0.5">
          {friends.length === 0 ? (
            <div className="py-8 text-center text-xs text-slate-400 leading-relaxed">
              قائمة أصدقائك فارغة حالياً.
              <br />
              أضف صديقك بكود الدعوة أعلاه أو اضغط + بجانب الخصم داخل اللعبة.
            </div>
          ) : (
            friends.map((f) => {
              const invited = outgoingInvites.some((inv) => inv.to?.phone === f.phone);
              return (
                <div
                  key={f.phone}
                  className="rounded-xl bg-navy-950/90 border border-white/10 p-2.5 flex items-center justify-between gap-2"
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    <div className="relative shrink-0">
                      <PlayerAvatar name={f.name} avatar={f.avatar} size="sm" />
                      <span
                        className={`absolute -bottom-0.5 -left-0.5 w-2.5 h-2.5 rounded-full border-2 border-navy-950 ${
                          f.online ? 'bg-emerald-400' : 'bg-slate-500'
                        }`}
                      />
                    </div>
                    <div className="min-w-0">
                      <div className="text-xs font-black text-white truncate">{f.name}</div>
                      <div className="text-[10px] text-slate-400 flex items-center gap-1.5">
                        <span className={f.online ? 'text-emerald-400 font-bold' : ''}>
                          {f.inMatch ? 'داخل مباراة' : f.online ? 'متصل الآن' : 'غير متصل'}
                        </span>
                        <span aria-hidden="true">·</span>
                        <span className="font-mono" dir="ltr">
                          {f.rating} ELO
                        </span>
                      </div>
                    </div>
                  </div>
                  <button
                    type="button"
                    disabled={busy || f.inMatch || invited}
                    onClick={() => void onInviteFriend(f.phone, gameId)}
                    className={`h-8 px-3 rounded-lg text-[11px] font-black shrink-0 ${
                      invited
                        ? 'bg-amber-500/20 border border-amber-400/40 text-amber-200'
                        : gameId === 'backgammon_3d'
                          ? 'crash-orange-btn text-white disabled:opacity-45'
                          : 'bg-sky-600 hover:bg-sky-500 text-white disabled:opacity-45'
                    }`}
                  >
                    {f.inMatch ? 'مشغول' : invited ? 'تم الإرسال' : 'إرسال دعوة'}
                  </button>
                </div>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
}
