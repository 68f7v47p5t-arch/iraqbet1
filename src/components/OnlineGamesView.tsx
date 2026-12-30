import { useCallback, useEffect, useRef, useState } from 'react';
import {
  ArrowRight,
  Brain,
  CheckCircle2,
  Clock,
  Dices,
  Flag,
  Headphones,
  Lightbulb,
  Loader2,
  Maximize2,
  Mic,
  MicOff,
  Minimize2,
  RotateCcw,
  RotateCw,
  Search,
  ShieldCheck,
  Swords,
  Trophy,
  Undo2,
  Users,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import { getSmartMoveHint, type SmartHint } from '../lib/backgammonAdvisor';
import { findCloudAccountByRefCode } from '../lib/cloudSync';
import { fmtIQD, sfx } from '../lib/db';
import {
  abortOnlineMatch,
  claimOnlinePayout,
  confirmOnlineMatch,
  declineOnlineRematch,
  dismissOnlineMatch,
  fetchOnlineStats,
  fetchSocialState,
  forfeitOnlineMatch,
  joinOnlineQueue,
  leaveOnlineQueue,
  removeFriend,
  requestOnlineRematch,
  respondFriendRequest,
  respondGameInvite,
  rollBackgammonDice,
  searchPlayerByInviteCode,
  sendFriendRequest,
  sendGameInvite,
  sendOnlineHeartbeat,
  submitOnlineMove,
  syncSocialProfile,
  undoBackgammonMove,
  type BgColor,
  type FriendRelation,
  type FriendUser,
  type OnlineGameId,
  type OnlineMatch,
  type OnlineStateSnapshot,
  type SocialSnapshot,
  type VoiceSignalEvent,
} from '../lib/onlineApi';
import { soundEngine } from '../lib/backgammonAudio';
import { useBackgammonVoice } from '../lib/useBackgammonVoice';
import { AddFriendBadge } from './AddFriendBadge';
import { Backgammon3DStage, computePipCount } from './Backgammon3DStage';
import {
  FriendsSearchBar,
  IncomingInvitesBanner,
  PlayWithFriendModal,
} from './FriendsHubPanel';
import { PracticeBackgammonArena } from './PracticeBackgammonArena';
import { PlayerAvatar } from './PlayerAvatar';

interface OnlineGamesViewProps {
  phone: string;
  userName: string;
  userAvatar?: string;
  userRefCode?: string;
  balance: number;
  isAdmin: boolean;
  onDeduct: (amount: number) => Promise<boolean>;
  onSettleWin: (payout: number, netDelta: number, note: string) => Promise<void>;
  onRecordLoss: (bet: number, note: string) => Promise<void>;
  onOpenProfile?: () => void;
  onBack: () => void;
  onToast: (text: string, type?: 'info' | 'success' | 'error') => void;
}

const FIXED_BET_FALLBACK = 500;

const GAME_META: Record<
  OnlineGameId,
  { title: string; subtitle: string; turnSec: number; modeLabel: string }
> = {
  backgammon_3d: {
    title: 'طاولة زهر',
    subtitle: 'طاولة حقيقية مع رمي نرد مباشر وقوانين الطاولة الكاملة.',
    turnSec: 45,
    modeLabel: 'مباشر · 1 ضد 1',
  },
  xo_duel: {
    title: 'تحدي إكس أو',
    subtitle: 'مواجهة سريعة وجهاً لوجه على شبكة 3×3 بين حسابين حقيقيين نشطين.',
    turnSec: 20,
    modeLabel: 'سريعة · 1 ضد 1',
  },
};

function XMarkSvg({ win }: { win?: boolean }) {
  return (
    <svg
      viewBox="0 0 64 64"
      className={`w-10 h-10 sm:w-12 sm:h-12 transition-transform duration-150 ${
        win ? 'text-amber-300 scale-110' : 'text-sky-400'
      }`}
      fill="none"
      stroke="currentColor"
      strokeWidth="7.5"
      strokeLinecap="round"
    >
      <path d="M16 16 L48 48" />
      <path d="M48 16 L16 48" />
    </svg>
  );
}

function OMarkSvg({ win }: { win?: boolean }) {
  return (
    <svg
      viewBox="0 0 64 64"
      className={`w-10 h-10 sm:w-12 sm:h-12 transition-transform duration-150 ${
        win ? 'text-amber-300 scale-110' : 'text-emerald-400'
      }`}
      fill="none"
      stroke="currentColor"
      strokeWidth="7.5"
    >
      <circle cx="32" cy="32" r="18" />
    </svg>
  );
}

function BackgammonPreviewArt() {
  return (
    <div className="relative w-full max-w-[300px] aspect-[16/10] rounded-xl overflow-hidden border border-amber-400/35 shadow-[0_12px_28px_rgba(0,0,0,0.48)]">
      <img
        src="/assets/aistudio/IMG_2150_80a74707.png"
        alt="لوحة طاولة الزهر الكلاسيكية"
        className="w-full h-full object-cover"
      />
      <div className="pointer-events-none absolute inset-0 bg-gradient-to-t from-black/45 via-transparent to-black/15" />
    </div>
  );
}

function DiePipFace({ value, used }: { value: number; used?: boolean }) {
  const coords: Record<number, [number, number][]> = {
    1: [[50, 50]],
    2: [[28, 28], [72, 72]],
    3: [[28, 28], [50, 50], [72, 72]],
    4: [[28, 28], [72, 28], [28, 72], [72, 72]],
    5: [[28, 28], [72, 28], [50, 50], [28, 72], [72, 72]],
    6: [[28, 24], [72, 24], [28, 50], [72, 50], [28, 76], [72, 76]],
  };
  return (
    <div
      className={`w-10 h-10 rounded-lg border flex items-center justify-center transition-all ${
        used
          ? 'bg-slate-800/70 border-white/10 opacity-40'
          : 'bg-[#faf5ea] border-amber-300/80 shadow-[0_3px_10px_rgba(0,0,0,0.35)]'
      }`}
    >
      <svg viewBox="0 0 100 100" className="w-8 h-8" aria-label={`نرد ${value}`}>
        {(coords[value] || []).map(([cx, cy], idx) => (
          <circle
            key={idx}
            cx={cx}
            cy={cy}
            r={value === 1 ? 12 : 9.5}
            fill={used ? '#94a3b8' : value === 1 ? '#b91c1c' : '#1e232a'}
          />
        ))}
      </svg>
    </div>
  );
}

export function OnlineGamesView({
  phone,
  userName,
  userAvatar = '',
  userRefCode = '',
  balance,
  isAdmin,
  onDeduct,
  onSettleWin,
  onRecordLoss,
  onOpenProfile,
  onBack,
  onToast,
}: OnlineGamesViewProps) {
  const [snapshot, setSnapshot] = useState<OnlineStateSnapshot | null>(null);
  const [selectedGame, setSelectedGame] = useState<OnlineGameId>('backgammon_3d');
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [busyAction, setBusyAction] = useState(false);
  const [confirmingForfeit, setConfirmingForfeit] = useState(false);
  const [connOk, setConnOk] = useState(true);
  const [bgFullscreen, setBgFullscreen] = useState(false);
  const [bgMuted, setBgMuted] = useState(() => soundEngine.isMuted());
  const [smartHint, setSmartHint] = useState<SmartHint | null>(null);
  const [practiceActive, setPracticeActive] = useState(false);
  const [social, setSocial] = useState<SocialSnapshot | null>(null);
  const [socialBusy, setSocialBusy] = useState(false);
  const [inviteModalGame, setInviteModalGame] = useState<OnlineGameId | null>(null);
  const [forceRotate, setForceRotate] = useState(true);
  const [viewportSize, setViewportSize] = useState(() => {
    if (typeof window === 'undefined') return { w: 1024, h: 768 };
    const vv = window.visualViewport;
    return {
      w: Math.round(vv?.width ?? window.innerWidth),
      h: Math.round(vv?.height ?? window.innerHeight),
    };
  });
  const serverOffsetRef = useRef(0);
  const autoExpandedMatchIdRef = useRef<string | null>(null);

  const confirmedMatchesRef = useRef<Set<string>>(new Set());
  const claimedMatchesRef = useRef<Set<string>>(new Set());
  const prevPhaseRef = useRef<string>('lobby');

  const requestLandscapeFullscreen = useCallback(async () => {
    setBgFullscreen(true);
    setForceRotate(true);
    try {
      const el = document.documentElement as HTMLElement & {
        webkitRequestFullscreen?: () => Promise<void> | void;
      };
      if (!document.fullscreenElement) {
        if (el.requestFullscreen) await el.requestFullscreen();
        else if (el.webkitRequestFullscreen) await el.webkitRequestFullscreen();
      }
    } catch {
      // Fullscreen may be blocked inside iframe / iOS Safari; fixed overlay still fills screen
    }
    try {
      const orientation = screen.orientation as ScreenOrientation & {
        lock?: (mode: 'landscape' | 'portrait') => Promise<void>;
      };
      if (orientation?.lock) await orientation.lock('landscape');
    } catch {
      // Orientation lock not supported on all browsers; CSS rotate fallback handles portrait phones
    }
  }, []);

  const exitLandscapeFullscreen = useCallback(async () => {
    setBgFullscreen(false);
    try {
      const orientation = screen.orientation as ScreenOrientation & { unlock?: () => void };
      orientation?.unlock?.();
    } catch {
      // ignore
    }
    try {
      if (document.fullscreenElement && document.exitFullscreen) {
        await document.exitFullscreen();
      }
    } catch {
      // ignore
    }
  }, []);

  useEffect(() => {
    const updateSize = () => {
      const vv = window.visualViewport;
      setViewportSize({
        w: Math.round(vv?.width ?? window.innerWidth),
        h: Math.round(vv?.height ?? window.innerHeight),
      });
    };
    updateSize();
    window.addEventListener('resize', updateSize);
    window.addEventListener('orientationchange', updateSize);
    window.visualViewport?.addEventListener('resize', updateSize);
    return () => {
      window.removeEventListener('resize', updateSize);
      window.removeEventListener('orientationchange', updateSize);
      window.visualViewport?.removeEventListener('resize', updateSize);
    };
  }, []);

  // Lock body scroll while fullscreen landscape game is open
  useEffect(() => {
    if (!bgFullscreen) return;
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = prev;
    };
  }, [bgFullscreen]);

  const applySnapshot = useCallback((next: OnlineStateSnapshot) => {
    if (next.serverTime) {
      serverOffsetRef.current = next.serverTime - Date.now();
    }
    setSnapshot(next);
    setConnOk(true);
  }, []);

  const match = snapshot?.activeMatch ?? null;

  // Automatically clear Smart Hint when board state, roll, or turn advances
  const bgBoardHintKey = match?.backgammon
    ? `${match.id}|${match.currentTurnPhone}|${match.backgammon.rollId}|${match.backgammon.points.join(',')}|${match.backgammon.bar.white}:${match.backgammon.bar.black}`
    : '';
  useEffect(() => {
    setSmartHint(null);
  }, [bgBoardHintKey]);

  const myMatchColor: BgColor =
    match?.players.find((p) => p.phone === phone)?.color ?? 'white';
  const voiceEnabled = Boolean(
    match && match.gameId === 'backgammon_3d' && match.status === 'active'
  );
  const voice = useBackgammonVoice({
    enabled: voiceEnabled,
    matchId: voiceEnabled && match ? match.id : null,
    phone,
    myColor: myMatchColor,
    onError: (msg) => onToast(msg, 'error'),
  });
  const voiceSignalHandlerRef = useRef(voice.handleIncomingSignal);
  voiceSignalHandlerRef.current = voice.handleIncomingSignal;

  useEffect(() => {
    if (!match) {
      setConfirmingForfeit(false);
      return;
    }

    const me = match.players.find((p) => p.phone === phone);
    if (!me) return;

    const gameLabel = GAME_META[match.gameId]?.title ?? 'أونلاين';

    // 1. Atomic stake deduction & confirmation when matched (with safe confirm retry)
    if (
      match.status === 'confirming' &&
      !me.confirmed &&
      !me.aborted &&
      !confirmedMatchesRef.current.has(match.id)
    ) {
      confirmedMatchesRef.current.add(match.id);
      void (async () => {
        const ok = await onDeduct(match.betAmount);
        if (!ok) {
          onToast(`رصيدك غير كافٍ للانضمام (${fmtIQD(match.betAmount)})`, 'error');
          const res = await abortOnlineMatch(match.id, phone);
          if (res?.ok) applySnapshot(res);
          return;
        }
        // Retry confirm up to 3 times on transient network failure without re-deducting stake
        for (let attempt = 0; attempt < 3; attempt++) {
          try {
            const res = await confirmOnlineMatch(match.id, phone);
            if (res?.ok) {
              applySnapshot(res);
              return;
            }
          } catch {
            // retry shortly
          }
          await new Promise((r) => setTimeout(r, 700));
        }
      })();
    }

    // 2. Idempotent payout/refund settlement once finished or cancelled
    if (
      (match.status === 'finished' || match.status === 'cancelled') &&
      !me.payoutClaimed &&
      !claimedMatchesRef.current.has(match.id)
    ) {
      claimedMatchesRef.current.add(match.id);
      void (async () => {
        const claim = await claimOnlinePayout(match.id, phone);
        if (!claim?.ok || claim.alreadyClaimed) return;

        if (claim.kind === 'win' && claim.amount > 0) {
          if (match.gameId === 'backgammon_3d') {
            soundEngine.playWin();
          } else {
            sfx.win();
          }
          const net = claim.amount - match.betAmount;
          await onSettleWin(
            claim.amount,
            net,
            `فوز في ${gameLabel} أونلاين (بعد خصم عمولة ${match.commissionPct}%)`
          );
          onToast(
            `مبروك الفوز! تمت إضافة ${fmtIQD(claim.amount)} (عمولة المنصة ${fmtIQD(match.commissionAmount)})`,
            'success'
          );
        } else if (claim.kind === 'draw_refund' && claim.amount > 0) {
          await onSettleWin(claim.amount, 0, `استرجاع رهان ${gameLabel} (تعادل)`);
          onToast(`انتهت بالتعادل — تم استرجاع ${fmtIQD(claim.amount)}`, 'info');
        } else if (claim.kind === 'cancel_refund' && claim.amount > 0) {
          await onSettleWin(claim.amount, 0, `استرجاع رهان ${gameLabel} (إلغاء المطابقة)`);
          onToast(`تم إلغاء المطابقة واسترجاع ${fmtIQD(claim.amount)}`, 'info');
        } else if (claim.kind === 'loss') {
          if (match.gameId === 'backgammon_3d') {
            soundEngine.playLose();
          } else {
            sfx.lose();
          }
          await onRecordLoss(match.betAmount, `خسارة في ${gameLabel} أونلاين`);
          onToast(`انتهت الجولة بالخسارة (-${fmtIQD(match.betAmount)})`, 'info');
        }

        const latest = await fetchOnlineStats(phone);
        if (latest?.ok) applySnapshot(latest);
      })();
    }
  }, [match, phone, onDeduct, onSettleWin, onRecordLoss, onToast, applySnapshot]);

  useEffect(() => {
    const phase = match
      ? match.status
      : snapshot?.queueState
        ? 'searching'
        : 'lobby';
    if (prevPhaseRef.current === 'searching' && (phase === 'confirming' || phase === 'active')) {
      sfx.win();
      onToast('تم العثور على خصم حقيقي نشط!', 'success');
    }
    prevPhaseRef.current = phase;

    // Automatically open horizontal fullscreen arena when a Backgammon match goes active
    if (
      match &&
      match.gameId === 'backgammon_3d' &&
      match.status === 'active' &&
      autoExpandedMatchIdRef.current !== match.id
    ) {
      autoExpandedMatchIdRef.current = match.id;
      void requestLandscapeFullscreen();
    }
    if (!match && bgFullscreen) {
      void exitLandscapeFullscreen();
    }
  }, [match, snapshot?.queueState, onToast, bgFullscreen, requestLandscapeFullscreen, exitLandscapeFullscreen]);

  // Real-time SSE stream + resilient heartbeat polling (recovers queue & polls fast while searching)
  const selectedGameRef = useRef<OnlineGameId>(selectedGame);
  selectedGameRef.current = selectedGame;
  const userAvatarRef = useRef(userAvatar);
  userAvatarRef.current = userAvatar;
  const userRefCodeRef = useRef(userRefCode);
  userRefCodeRef.current = userRefCode;
  const searchingGameRef = useRef<OnlineGameId | undefined>(undefined);
  searchingGameRef.current =
    snapshot?.queueState && (!match || match.status === 'finished' || match.status === 'cancelled')
      ? snapshot.queueState.gameId
      : undefined;
  const isHotPollRef = useRef(false);
  isHotPollRef.current = Boolean(searchingGameRef.current) || match?.status === 'confirming';

  useEffect(() => {
    let active = true;
    let source: EventSource | null = null;
    let hbTimer = 0;

    const pushHeartbeat = () => {
      void sendOnlineHeartbeat(
        phone,
        userName,
        selectedGameRef.current,
        userAvatarRef.current,
        searchingGameRef.current,
        userRefCodeRef.current
      )
        .then((res) => {
          if (active && res?.ok) applySnapshot(res);
        })
        .catch(() => {
          if (active) setConnOk(false);
        });
    };

    const connectSse = () => {
      try {
        source = new EventSource(`/api/online/stream?phone=${encodeURIComponent(phone)}`);
        source.addEventListener('state', (ev) => {
          if (!active) return;
          try {
            const data = JSON.parse((ev as MessageEvent).data) as OnlineStateSnapshot;
            applySnapshot(data);
          } catch {
            // ignore malformed packet
          }
        });
        source.addEventListener('social', (ev) => {
          if (!active) return;
          try {
            const data = JSON.parse((ev as MessageEvent).data) as SocialSnapshot;
            setSocial(data);
          } catch {
            // ignore malformed social packet
          }
        });
        source.addEventListener('matched', () => {
          if (!active) return;
          setInviteModalGame(null);
          void fetchOnlineStats(phone).then((res) => {
            if (active && res?.ok) applySnapshot(res);
          });
        });
        source.addEventListener('voice-signal', (ev) => {
          if (!active) return;
          try {
            const data = JSON.parse((ev as MessageEvent).data) as VoiceSignalEvent;
            void voiceSignalHandlerRef.current(data);
          } catch {
            // ignore malformed voice signal
          }
        });
        source.onerror = () => {
          if (active) setConnOk(false);
        };
      } catch {
        setConnOk(false);
      }
    };

    void syncSocialProfile(phone, userName, userRefCodeRef.current || '', userAvatarRef.current)
      .then((res) => {
        if (active && res?.ok) setSocial(res);
      })
      .catch(() => {
        void fetchSocialState(phone)
          .then((res) => {
            if (active && res) setSocial(res);
          })
          .catch(() => {});
      });

    pushHeartbeat();
    connectSse();

    const scheduleNext = () => {
      hbTimer = window.setTimeout(() => {
        if (!active) return;
        pushHeartbeat();
        scheduleNext();
      }, isHotPollRef.current ? 1500 : 3000);
    };
    scheduleNext();

    const onWake = () => {
      if (document.visibilityState === 'visible') {
        pushHeartbeat();
      }
    };
    document.addEventListener('visibilitychange', onWake);
    window.addEventListener('focus', onWake);
    window.addEventListener('online', onWake);

    return () => {
      active = false;
      window.clearTimeout(hbTimer);
      document.removeEventListener('visibilitychange', onWake);
      window.removeEventListener('focus', onWake);
      window.removeEventListener('online', onWake);
      source?.close();
    };
  }, [phone, userName, applySnapshot]);

  // Immediately push updated avatar to active presence/match when player changes their photo
  useEffect(() => {
    if (!phone) return;
    void sendOnlineHeartbeat(
      phone,
      userName,
      selectedGameRef.current,
      userAvatar,
      searchingGameRef.current
    )
      .then((res) => {
        if (res?.ok) applySnapshot(res);
      })
      .catch(() => {
        // will retry on next heartbeat tick
      });
  }, [phone, userName, userAvatar, applySnapshot]);

  useEffect(() => {
    const id = window.setInterval(() => {
      setNowMs(Date.now() + serverOffsetRef.current);
    }, 250);
    return () => window.clearInterval(id);
  }, []);

  const rules = snapshot?.rules ?? {
    betAmount: FIXED_BET_FALLBACK,
    totalPot: 1000,
    commissionPct: 25,
    commissionAmount: 250,
    winnerPayout: 750,
    turnTimeoutSec: 20,
  };

  const queueByGame = snapshot?.queueByGame ?? { xo_duel: 0, backgammon_3d: 0 };
  const isSearching =
    Boolean(snapshot?.queueState) &&
    (!match || match.status === 'finished' || match.status === 'cancelled');

  const handleJoinSearch = async (gameId: OnlineGameId) => {
    if (busyAction) return;
    if (balance < rules.betAmount) {
      onToast(`تحتاج إلى ${fmtIQD(rules.betAmount)} على الأقل للانضمام`, 'error');
      return;
    }
    setSelectedGame(gameId);
    sfx.click();
    setBusyAction(true);
    try {
      if (match && (match.status === 'finished' || match.status === 'cancelled')) {
        await dismissOnlineMatch(match.id, phone);
      }
      const res = await joinOnlineQueue(phone, userName, balance, gameId, userAvatarRef.current);
      if (!res.ok) {
        onToast(
          res.reason === 'insufficient_balance'
            ? `رصيدك غير كافٍ للرهان الثابت (${fmtIQD(rules.betAmount)})`
            : 'تعذر الدخول إلى قائمة البحث',
          'error'
        );
        return;
      }
      applySnapshot(res);
      if (res.sameAccountConflict) {
        onToast('هذا الحساب يبحث بالفعل من تبويب أو جهاز آخر — استخدم حساباً مختلفاً للمطابقة', 'error');
      } else if (res.status === 'searching') {
        onToast(`بدأ البحث عن خصم في ${GAME_META[gameId].title}...`, 'info');
      }
    } catch {
      onToast('تعذر الاتصال بخادم المطابقة', 'error');
    } finally {
      setBusyAction(false);
    }
  };

  const handleCancelSearch = async () => {
    if (busyAction) return;
    sfx.click();
    setBusyAction(true);
    try {
      const res = await leaveOnlineQueue(phone);
      if (res?.ok) applySnapshot(res);
    } finally {
      setBusyAction(false);
    }
  };

  const handleXoMove = async (cellIndex: number) => {
    if (!match || match.status !== 'active' || busyAction) return;
    if (match.currentTurnPhone !== phone) return;
    if (match.board[cellIndex] !== null) return;
    sfx.click();
    setBusyAction(true);
    try {
      const res = await submitOnlineMove(match.id, phone, { cellIndex });
      if (res?.ok) {
        applySnapshot(res);
      } else {
        onToast('تعذر تنفيذ الحركة، حاول مجدداً', 'error');
      }
    } finally {
      setBusyAction(false);
    }
  };

  const handleBgRoll = async () => {
    if (!match || match.status !== 'active' || busyAction) return;
    if (match.currentTurnPhone !== phone || !match.backgammon?.needsRoll) return;
    setBusyAction(true);
    try {
      const res = await rollBackgammonDice(match.id, phone);
      if (res?.ok) {
        applySnapshot(res);
      } else {
        soundEngine.playInvalid();
        onToast('تعذر رمي النرد، حاول مجدداً', 'error');
      }
    } finally {
      setBusyAction(false);
    }
  };

  const handleBgMove = async (from: number | 'bar', to: number | 'off') => {
    if (!match || match.status !== 'active' || busyAction) return;
    if (match.currentTurnPhone !== phone) return;
    setBusyAction(true);
    try {
      const res = await submitOnlineMove(match.id, phone, { from, to });
      if (res?.ok) {
        applySnapshot(res);
      } else {
        soundEngine.playInvalid();
        onToast('حركة غير مسموحة، اختر نقطة مظللة بالأخضر', 'error');
      }
    } finally {
      setBusyAction(false);
    }
  };

  const handleBgUndo = async () => {
    if (!match || match.status !== 'active' || busyAction) return;
    if (match.currentTurnPhone !== phone || !match.backgammon?.canUndo) return;
    soundEngine.playCheckerPick();
    setBusyAction(true);
    try {
      const res = await undoBackgammonMove(match.id, phone);
      if (res?.ok) {
        applySnapshot(res);
      } else {
        soundEngine.playInvalid();
        onToast('لا توجد خطوة متاحة للتراجع حالياً', 'info');
      }
    } finally {
      setBusyAction(false);
    }
  };

  const handleForfeit = async () => {
    if (!match || busyAction) return;
    sfx.click();
    setBusyAction(true);
    setConfirmingForfeit(false);
    try {
      const res = await forfeitOnlineMatch(match.id, phone);
      if (res?.ok) applySnapshot(res);
    } finally {
      setBusyAction(false);
    }
  };

  const handleDismissFinished = async () => {
    if (!match) return;
    sfx.click();
    if (bgFullscreen) void exitLandscapeFullscreen();
    const res = await dismissOnlineMatch(match.id, phone);
    if (res?.ok) applySnapshot(res);
  };

  // ---- Friends & Play-With-Friend Handlers ----
  const getFriendRelationForPhone = useCallback(
    (targetPhone: string): FriendRelation => {
      if (!targetPhone) return 'none';
      if (targetPhone === phone) return 'self';
      if (social?.friends.some((f) => f.phone === targetPhone)) return 'friend';
      if (social?.incomingRequests.some((r) => r.phone === targetPhone)) return 'incoming';
      if (social?.outgoingRequests.some((r) => r.phone === targetPhone)) return 'outgoing';
      return 'none';
    },
    [phone, social]
  );

  const handleSearchFriendCode = useCallback(
    async (
      rawCode: string
    ): Promise<{ found: boolean; player: (FriendUser & { relation: FriendRelation }) | null }> => {
      const code = rawCode.trim().toUpperCase();
      try {
        const res = await searchPlayerByInviteCode(code, phone);
        if (res?.ok && res.found && res.player) {
          return { found: true, player: res.player };
        }
      } catch {
        // try cloud fallback below
      }
      // Firestore fallback so existing accounts who haven't visited Online are still discoverable
      const cloudMatch = await findCloudAccountByRefCode(code);
      if (cloudMatch) {
        return {
          found: true,
          player: {
            phone: cloudMatch.phone,
            maskedPhone: cloudMatch.phone,
            name: cloudMatch.name,
            refCode: cloudMatch.refCode,
            avatar: '',
            rating: 1000,
            online: false,
            relation: getFriendRelationForPhone(cloudMatch.phone),
          },
        };
      }
      return { found: false, player: null };
    },
    [phone, getFriendRelationForPhone]
  );

  const handleSendFriendReq = useCallback(
    async (target: {
      toPhone?: string;
      toName?: string;
      toAvatar?: string;
      refCode?: string;
    }): Promise<boolean> => {
      if (socialBusy) return false;
      sfx.click();
      setSocialBusy(true);
      try {
        const res = await sendFriendRequest({
          fromPhone: phone,
          fromName: userName,
          fromRefCode: userRefCode || '',
          fromAvatar: userAvatarRef.current || '',
          ...target,
        });
        if (res?.ok) {
          setSocial(res);
          if (res.status === 'accepted') {
            onToast('أصبحتما صديقين الآن!', 'success');
          } else if (res.status === 'already_friends') {
            onToast('هذا اللاعب صديقك بالفعل', 'info');
          } else {
            onToast('تم إرسال طلب الصداقة بنجاح', 'success');
          }
          return true;
        }
        onToast(
          res?.reason === 'cannot_add_self'
            ? 'لا يمكنك إضافة نفسك'
            : 'تعذر إرسال طلب الصداقة',
          'error'
        );
        return false;
      } catch {
        onToast('تعذر الاتصال بالخادم', 'error');
        return false;
      } finally {
        setSocialBusy(false);
      }
    },
    [socialBusy, phone, userName, userRefCode, onToast]
  );

  const handleRespondFriendReq = useCallback(
    async (fromPhone: string, action: 'accept' | 'decline') => {
      if (socialBusy) return;
      sfx.click();
      setSocialBusy(true);
      try {
        const res = await respondFriendRequest(phone, fromPhone, action);
        if (res?.ok) {
          setSocial(res);
          onToast(
            action === 'accept' ? 'تم قبول طلب الصداقة!' : 'تم رفض الطلب',
            action === 'accept' ? 'success' : 'info'
          );
        }
      } finally {
        setSocialBusy(false);
      }
    },
    [socialBusy, phone, onToast]
  );

  const handleRemoveFriend = useCallback(
    async (targetPhone: string) => {
      if (socialBusy) return;
      sfx.click();
      setSocialBusy(true);
      try {
        const res = await removeFriend(phone, targetPhone);
        if (res?.ok) {
          setSocial(res);
          onToast('تمت إزالة الصديق من قائمتك', 'info');
        }
      } finally {
        setSocialBusy(false);
      }
    },
    [socialBusy, phone, onToast]
  );

  const handleSendGameInvite = useCallback(
    async (friendPhone: string, gameId: OnlineGameId) => {
      if (socialBusy) return;
      if (balance < rules.betAmount) {
        onToast(`تحتاج إلى ${fmtIQD(rules.betAmount)} على الأقل لدعوة صديق`, 'error');
        return;
      }
      sfx.click();
      setSocialBusy(true);
      try {
        const res = await sendGameInvite({
          fromPhone: phone,
          fromName: userName,
          fromRefCode: userRefCode || '',
          fromAvatar: userAvatarRef.current || '',
          toPhone: friendPhone,
          gameId,
        });
        if (res?.ok) {
          setSocial(res);
          onToast(`تم إرسال دعوة ${GAME_META[gameId].title} لصديقك!`, 'success');
        } else if (res?.reason === 'friend_in_match') {
          onToast('صديقك داخل مباراة أخرى حالياً', 'info');
        } else if (res?.reason === 'sender_in_match') {
          onToast('أنهِ مباراتك الحالية أولاً', 'info');
        } else {
          onToast('تعذر إرسال الدعوة', 'error');
        }
      } finally {
        setSocialBusy(false);
      }
    },
    [socialBusy, balance, rules.betAmount, phone, userName, userRefCode, onToast]
  );

  const handleRespondGameInvite = useCallback(
    async (inviteId: string, action: 'accept' | 'decline') => {
      if (socialBusy) return;
      if (action === 'accept' && balance < rules.betAmount) {
        onToast(`رصيدك غير كافٍ لقبول الدعوة (${fmtIQD(rules.betAmount)})`, 'error');
        return;
      }
      sfx.click();
      setSocialBusy(true);
      try {
        const res = await respondGameInvite(phone, inviteId, action);
        if (res?.social) setSocial(res.social);
        else if (res?.friends) setSocial(res as SocialSnapshot);
        if (res?.ok && action === 'accept') {
          setInviteModalGame(null);
          if (res.activeMatch !== undefined) applySnapshot(res as OnlineStateSnapshot);
          else {
            const latest = await fetchOnlineStats(phone);
            if (latest?.ok) applySnapshot(latest);
          }
          onToast('تم قبول الدعوة! تبدأ المباراة الآن', 'success');
        } else if (!res?.ok) {
          onToast(
            res?.reason === 'player_busy'
              ? 'أحد اللاعبين مشغول بمباراة أخرى الآن'
              : 'انتهت صلاحية الدعوة',
            'info'
          );
          const fresh = await fetchSocialState(phone);
          if (fresh) setSocial(fresh);
        }
      } finally {
        setSocialBusy(false);
      }
    },
    [socialBusy, balance, rules.betAmount, phone, applySnapshot, onToast]
  );

  const handleCopyMyRefCode = useCallback(() => {
    const code = userRefCode || social?.myRefCode || '';
    if (!code) return;
    sfx.click();
    navigator.clipboard?.writeText(code).catch(() => {});
    onToast(`تم نسخ كود الدعوة: ${code}`, 'success');
  }, [userRefCode, social?.myRefCode, onToast]);

  const handleRequestRematch = async () => {
    if (!match || busyAction) return;
    if (balance < match.betAmount) {
      soundEngine.playInvalid();
      onToast(`رصيدك غير كافٍ لإعادة المباراة (${fmtIQD(match.betAmount)})`, 'error');
      return;
    }
    sfx.click();
    setBusyAction(true);
    try {
      const res = await requestOnlineRematch(match.id, phone);
      if (res?.ok) {
        applySnapshot(res);
        if (res.status === 'started') {
          onToast('وافق الطرفان! بدأت إعادة المباراة بتبديل الألوان', 'success');
        } else if (res.status === 'waiting') {
          onToast('تم إرسال طلب إعادة المباراة — بانتظار موافقة الخصم', 'info');
        }
      } else if (res?.reason === 'opponent_declined') {
        onToast('غادر الخصم أو رفض إعادة المباراة — يمكنك البحث عن خصم جديد', 'info');
        const latest = await fetchOnlineStats(phone);
        if (latest?.ok) applySnapshot(latest);
      } else {
        onToast('تعذر طلب إعادة المباراة حالياً', 'error');
      }
    } catch {
      onToast('تعذر الاتصال بالخادم، حاول مجدداً', 'error');
    } finally {
      setBusyAction(false);
    }
  };

  const handleDeclineRematch = async () => {
    if (!match || busyAction) return;
    sfx.click();
    setBusyAction(true);
    try {
      if (bgFullscreen) void exitLandscapeFullscreen();
      await declineOnlineRematch(match.id, phone);
      const res = await dismissOnlineMatch(match.id, phone);
      if (res?.ok) applySnapshot(res);
    } finally {
      setBusyAction(false);
    }
  };

  const renderMatchResultOverlay = (
    m: OnlineMatch,
    me: OnlineMatch['players'][number],
    opp: OnlineMatch['players'][number],
    didWin: boolean,
    isDraw: boolean,
    isCancelled: boolean,
    isCompact = false
  ) => {
    if (m.status !== 'finished' && m.status !== 'cancelled') return null;

    const iVoted = Boolean(m.rematchVotes?.includes(phone));
    const oppVoted = Boolean(m.rematchVotes?.includes(opp.phone));
    const oppDeclined = Boolean(m.rematchDeclinedBy?.includes(opp.phone));

    const endDetail = isCancelled
      ? 'لم يتم خصم أي عمولة وتم استرجاع الرهان'
      : isDraw
        ? `تم استرجاع ${fmtIQD(m.betAmount)} لكل لاعب`
        : didWin
          ? `+${fmtIQD(m.winnerPayout)} (عمولة المنصة ${fmtIQD(m.commissionAmount)})`
          : m.endReason === 'forfeit'
            ? 'انسحبت من الجولة'
            : m.endReason === 'timeout'
              ? 'انتهى الوقت المحدد لدورك'
              : `فاز ${opp.name} بهذه الجولة`;

    return (
      <div className="absolute inset-0 z-30 flex items-center justify-center bg-black/60 backdrop-blur-[3px] p-3 rounded-2xl">
        <div
          className={`w-full ${
            isCompact ? 'max-w-[340px] p-3.5 sm:p-4 space-y-2.5' : 'max-w-[400px] p-5 space-y-3.5'
          } rounded-2xl bg-[#1a0a06]/96 border ${
            didWin
              ? 'border-emerald-400/60 shadow-[0_0_40px_rgba(16,185,129,0.28)]'
              : isDraw
                ? 'border-amber-400/50 shadow-[0_0_32px_rgba(245,158,11,0.22)]'
                : isCancelled
                  ? 'border-white/20 shadow-2xl'
                  : 'border-rose-400/55 shadow-[0_0_36px_rgba(244,63,94,0.22)]'
          } text-center`}
        >
          <div
            className={`mx-auto ${isCompact ? 'w-11 h-11' : 'w-14 h-14'} rounded-full flex items-center justify-center border ${
              didWin
                ? 'bg-emerald-500/20 border-emerald-400/60 text-emerald-300'
                : isDraw
                  ? 'bg-amber-500/20 border-amber-400/60 text-amber-300'
                  : isCancelled
                    ? 'bg-slate-500/20 border-slate-400/40 text-slate-300'
                    : 'bg-rose-500/20 border-rose-400/55 text-rose-300'
            }`}
          >
            {didWin ? (
              <Trophy className={isCompact ? 'w-5 h-5' : 'w-7 h-7'} />
            ) : isDraw ? (
              <Swords className={isCompact ? 'w-5 h-5' : 'w-7 h-7'} />
            ) : (
              <Flag className={isCompact ? 'w-5 h-5' : 'w-6 h-6'} />
            )}
          </div>

          <div className="space-y-1">
            <h3
              className={`${isCompact ? 'text-lg' : 'text-2xl'} font-black tracking-tight ${
                didWin
                  ? 'text-emerald-300'
                  : isDraw
                    ? 'text-amber-300'
                    : isCancelled
                      ? 'text-slate-200'
                      : 'text-rose-300'
              }`}
            >
              {isCancelled
                ? 'تم إلغاء المطابقة'
                : isDraw
                  ? 'انتهت بالتعادل'
                  : didWin
                    ? 'مبروك الفوز!'
                    : 'حظ أوفر في المرة القادمة'}
            </h3>
            <p className={`${isCompact ? 'text-[11px]' : 'text-xs sm:text-sm'} font-bold text-slate-200`}>
              {endDetail}
            </p>
            {m.status === 'finished' && me.ratingDelta !== 0 && (
              <div className="pt-0.5 flex items-center justify-center">
                <span
                  dir="ltr"
                  className={`text-[11px] font-black font-mono px-2 py-0.5 rounded-full border ${
                    me.ratingDelta > 0
                      ? 'bg-emerald-500/15 border-emerald-400/40 text-emerald-300'
                      : 'bg-rose-500/15 border-rose-400/40 text-rose-300'
                  }`}
                >
                  {me.ratingDelta > 0 ? `+${me.ratingDelta}` : me.ratingDelta} ELO
                </span>
              </div>
            )}
          </div>

          {/* Mutual Rematch Section */}
          <div className="space-y-2 pt-1">
            {oppDeclined ? (
              <div className="px-3 py-2 rounded-xl bg-white/5 border border-white/10 text-[11px] font-bold text-slate-300">
                غادر {opp.name} — يمكنك البحث عن خصم جديد
              </div>
            ) : iVoted && !oppVoted ? (
              <div className="space-y-2">
                <div className="w-full py-2.5 px-3 rounded-xl bg-amber-500/15 border border-amber-400/45 text-amber-200 text-xs font-black inline-flex items-center justify-center gap-2">
                  <Loader2 className="w-4 h-4 animate-spin shrink-0" />
                  <span>بانتظار موافقة {opp.name} على إعادة المباراة...</span>
                </div>
                <button
                  type="button"
                  disabled={busyAction}
                  onClick={() => void handleDeclineRematch()}
                  className="w-full py-2 rounded-xl bg-white/8 hover:bg-white/15 border border-white/15 text-slate-200 text-xs font-bold transition-colors"
                >
                  إلغاء الطلب والعودة
                </button>
              </div>
            ) : oppVoted && !iVoted ? (
              <div className="space-y-2">
                <div className="px-3 py-1.5 rounded-xl bg-emerald-500/15 border border-emerald-400/45 text-emerald-200 text-[11px] font-black">
                  {opp.name} يطلب إعادة المباراة ({fmtIQD(m.betAmount)})
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    disabled={busyAction}
                    onClick={() => void handleRequestRematch()}
                    className="flex-1 py-2.5 px-3 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs sm:text-sm font-black inline-flex items-center justify-center gap-1.5 shadow-lg animate-pulse hover:animate-none transition-colors"
                  >
                    <RotateCcw className="w-4 h-4 shrink-0" />
                    <span>موافقة على الإعادة</span>
                  </button>
                  <button
                    type="button"
                    disabled={busyAction}
                    onClick={() => void handleDeclineRematch()}
                    className="py-2.5 px-3.5 rounded-xl bg-rose-500/20 hover:bg-rose-500/35 border border-rose-400/40 text-rose-200 text-xs font-black transition-colors"
                  >
                    رفض
                  </button>
                </div>
              </div>
            ) : (
              <button
                type="button"
                disabled={busyAction}
                onClick={() => void handleRequestRematch()}
                className="w-full py-2.5 px-4 rounded-xl bg-emerald-600 hover:bg-emerald-500 disabled:opacity-60 text-white text-xs sm:text-sm font-black inline-flex items-center justify-center gap-2 shadow-lg transition-colors"
              >
                <RotateCcw className="w-4 h-4 shrink-0" />
                <span>إعادة المباراة (بموافقة الطرفين)</span>
              </button>
            )}

            <div className="flex items-center gap-2 pt-0.5">
              <button
                type="button"
                disabled={busyAction}
                onClick={() => void handleJoinSearch(m.gameId)}
                className="flex-1 py-2 px-2.5 rounded-xl crash-orange-btn text-white text-[11px] font-black inline-flex items-center justify-center gap-1.5"
              >
                <Search className="w-3.5 h-3.5 shrink-0" />
                <span>خصم جديد</span>
              </button>
              <button
                type="button"
                disabled={busyAction}
                onClick={() => void handleDeclineRematch()}
                className="flex-1 py-2 px-2.5 rounded-xl bg-navy-950/90 hover:bg-navy-800 border border-white/15 text-slate-200 text-[11px] font-bold transition-colors"
              >
                العودة للصالة
              </button>
            </div>
          </div>
        </div>
      </div>
    );
  };

  const renderMatchArena = (m: OnlineMatch) => {
    const me = m.players.find((p) => p.phone === phone) ?? m.players[0];
    const opp = m.players.find((p) => p.phone !== phone) ?? m.players[1];
    const isMyTurn = m.status === 'active' && m.currentTurnPhone === phone;
    const turnTimeoutSec = m.turnTimeoutSec || GAME_META[m.gameId].turnSec;
    const remainingSec = Math.max(0, Math.ceil((m.turnDeadline - nowMs) / 1000));
    const turnPct = Math.min(
      100,
      Math.max(0, ((m.turnDeadline - nowMs) / (turnTimeoutSec * 1000)) * 100)
    );
    const didWin = m.status === 'finished' && m.winnerPhone === phone;
    const isDraw = m.status === 'finished' && m.winnerPhone === 'draw';
    const isCancelled = m.status === 'cancelled';
    const isBg = m.gameId === 'backgammon_3d' && Boolean(m.backgammon);
    const myBgColor: BgColor = me.color ?? 'white';
    const oppBgColor: BgColor = opp.color ?? (myBgColor === 'white' ? 'black' : 'white');
    const bg = m.backgammon;

    // Build visual dice usage status for backgammon
    const diceUsageFlags = (() => {
      if (!bg?.dice) return [];
      const rem = [...bg.remainingDice];
      return bg.dice.map((d) => {
        const idx = rem.indexOf(d);
        if (idx >= 0) {
          rem.splice(idx, 1);
          return { value: d, used: false };
        }
        return { value: d, used: true };
      });
    })();

    return (
      <div className="space-y-4">
        {/* VS Header */}
        <div className="studio-frame rounded-2xl p-4 space-y-3">
          <div className="grid grid-cols-11 items-center gap-2">
            {/* Me */}
            <div
              className={`col-span-5 rounded-xl p-2.5 sm:p-3 border transition-colors ${
                m.status === 'active' && isMyTurn
                  ? 'bg-sky-500/15 border-sky-400/60'
                  : 'bg-navy-950/70 border-white/10'
              }`}
            >
              <div className="flex items-center gap-2.5 min-w-0">
                <div className="relative shrink-0">
                  <PlayerAvatar
                    name={me.name}
                    avatar={me.avatar || userAvatar || snapshot?.myAvatar}
                    size="md"
                    className={isMyTurn && m.status === 'active' ? 'border-sky-400' : ''}
                  />
                  {isBg ? (
                    <span
                      className={`absolute -bottom-1 -left-1 w-5 h-5 rounded-full border flex items-center justify-center text-[9px] font-black shadow ${
                        myBgColor === 'white'
                          ? 'bg-[#f4eee0] border-amber-400 text-slate-900'
                          : 'bg-[#1c2129] border-slate-400 text-slate-100'
                      }`}
                      title={myBgColor === 'white' ? 'أبيض' : 'أسود'}
                    >
                      {bg && bg.bar[myBgColor] > 0
                        ? bg.bar[myBgColor]
                        : myBgColor === 'white'
                          ? 'أ'
                          : 'س'}
                    </span>
                  ) : (
                    <span
                      className={`absolute -bottom-1 -left-1 w-5 h-5 rounded-full border flex items-center justify-center font-black text-[10px] shadow ${
                        me.symbol === 'X'
                          ? 'bg-sky-600 text-white border-sky-300'
                          : 'bg-emerald-600 text-white border-emerald-300'
                      }`}
                      dir="ltr"
                    >
                      {me.symbol}
                    </span>
                  )}
                </div>
                <div className="min-w-0 flex-1">
                  <div className="text-xs sm:text-sm font-black text-white truncate">
                    {me.name}
                  </div>
                  <div className="text-[10px] sm:text-[11px] text-slate-400 font-mono tabular-nums truncate" dir="ltr">
                    {me.ratingBefore} ELO
                    {m.status === 'finished' && me.ratingDelta !== 0 && (
                      <span className={me.ratingDelta > 0 ? ' text-emerald-400' : ' text-rose-400'}>
                        {' '}
                        ({me.ratingDelta > 0 ? `+${me.ratingDelta}` : me.ratingDelta})
                      </span>
                    )}
                    {isBg && bg && (
                      <span className="text-amber-300">
                        {' '}
                        · {bg.borneOff[myBgColor]}/15
                      </span>
                    )}
                  </div>
                </div>
              </div>
            </div>

            {/* VS / Pot */}
            <div className="col-span-1 flex flex-col items-center justify-center text-center">
              <Swords className="w-5 h-5 text-amber-300" />
              <span className="text-[10px] font-mono text-amber-300 mt-0.5 tabular-nums hidden sm:inline">
                {fmtIQD(m.winnerPayout)}
              </span>
            </div>

            {/* Opponent */}
            <div
              className={`col-span-5 rounded-xl p-2.5 sm:p-3 border transition-colors ${
                m.status === 'active' && !isMyTurn
                  ? 'bg-amber-500/15 border-amber-400/60'
                  : 'bg-navy-950/70 border-white/10'
              }`}
            >
              <div className="flex items-center justify-end gap-2.5 min-w-0">
                <div className="min-w-0 flex-1 text-left">
                  <div className="flex items-center justify-end gap-1.5 min-w-0">
                    <AddFriendBadge
                      relation={getFriendRelationForPhone(opp.phone)}
                      busy={socialBusy}
                      compact
                      onAdd={() =>
                        void handleSendFriendReq({
                          toPhone: opp.phone,
                          toName: opp.name,
                          toAvatar: opp.avatar,
                        })
                      }
                      onAccept={() => void handleRespondFriendReq(opp.phone, 'accept')}
                    />
                    <span className="text-xs sm:text-sm font-black text-white truncate">
                      {opp.name}
                    </span>
                  </div>
                  <div className="text-[10px] sm:text-[11px] text-slate-400 font-mono tabular-nums truncate" dir="ltr">
                    {opp.ratingBefore} ELO
                    {isBg && bg && (
                      <span className="text-amber-300">
                        {' '}
                        · {bg.borneOff[oppBgColor]}/15
                      </span>
                    )}
                  </div>
                </div>
                <div className="relative shrink-0">
                  <PlayerAvatar
                    name={opp.name}
                    avatar={opp.avatar}
                    size="md"
                    className={!isMyTurn && m.status === 'active' ? 'border-amber-400' : ''}
                  />
                  {isBg ? (
                    <span
                      className={`absolute -bottom-1 -right-1 w-5 h-5 rounded-full border flex items-center justify-center text-[9px] font-black shadow ${
                        oppBgColor === 'white'
                          ? 'bg-[#f4eee0] border-amber-400 text-slate-900'
                          : 'bg-[#1c2129] border-slate-400 text-slate-100'
                      }`}
                      title={oppBgColor === 'white' ? 'أبيض' : 'أسود'}
                    >
                      {bg && bg.bar[oppBgColor] > 0
                        ? bg.bar[oppBgColor]
                        : oppBgColor === 'white'
                          ? 'أ'
                          : 'س'}
                    </span>
                  ) : (
                    <span
                      className={`absolute -bottom-1 -right-1 w-5 h-5 rounded-full border flex items-center justify-center font-black text-[10px] shadow ${
                        opp.symbol === 'X'
                          ? 'bg-sky-600 text-white border-sky-300'
                          : 'bg-emerald-600 text-white border-emerald-300'
                      }`}
                      dir="ltr"
                    >
                      {opp.symbol}
                    </span>
                  )}
                </div>
              </div>
            </div>
          </div>

          {/* Pot & Timer Strip */}
          <div className="flex items-center justify-between gap-3 text-xs flex-wrap border-t border-white/10 pt-2.5">
            <div className="flex items-center gap-2 text-slate-300 flex-wrap">
              <strong className="text-white">{GAME_META[m.gameId].title}</strong>
              <span aria-hidden="true">·</span>
              <span>الجائزة</span>
              <strong className="font-mono text-amber-300 tabular-nums" dir="ltr">
                {fmtIQD(m.winnerPayout)}
              </strong>
              <span aria-hidden="true">·</span>
              <span className="text-slate-400">
                الرهان {fmtIQD(m.betAmount)} · العمولة {m.commissionPct}% ({fmtIQD(m.commissionAmount)})
              </span>
            </div>
            {m.status === 'active' && (
              <div className="flex items-center gap-2 font-mono font-bold tabular-nums">
                <Clock
                  className={`w-3.5 h-3.5 ${remainingSec <= 6 ? 'text-rose-400' : 'text-sky-300'}`}
                />
                <span className={remainingSec <= 6 ? 'text-rose-400' : 'text-white'}>
                  {remainingSec}s
                </span>
              </div>
            )}
          </div>

          {m.status === 'active' && (
            <div className="h-1.5 w-full rounded-full bg-navy-950 overflow-hidden">
              <div
                className={`h-full transition-all duration-200 ${
                  isMyTurn
                    ? remainingSec <= 6
                      ? 'bg-rose-500'
                      : 'bg-sky-400'
                    : 'bg-amber-400'
                }`}
                style={{ width: `${turnPct}%` }}
              />
            </div>
          )}
        </div>

        {/* Confirming Escrow State */}
        {m.status === 'confirming' && (
          <div className="studio-frame rounded-2xl p-6 sm:p-8 text-center space-y-4">
            <div className="flex items-center justify-center gap-5 sm:gap-8">
              <div className="flex flex-col items-center gap-2 min-w-0 max-w-[120px]">
                <PlayerAvatar
                  name={me.name}
                  avatar={me.avatar || userAvatar || snapshot?.myAvatar}
                  size="lg"
                  className={me.confirmed ? 'border-emerald-400' : ''}
                />
                <span className="text-xs font-black text-white truncate w-full">{me.name}</span>
                <span
                  className={`text-[11px] font-bold ${
                    me.confirmed ? 'text-emerald-400' : 'text-slate-400'
                  }`}
                >
                  {me.confirmed ? '✓ جاهز' : 'جارٍ التأكيد...'}
                </span>
              </div>
              <div className="flex flex-col items-center gap-2 shrink-0">
                <Loader2 className="w-7 h-7 text-amber-300 animate-spin" />
                <span className="text-[10px] font-black text-amber-300">VS</span>
              </div>
              <div className="flex flex-col items-center gap-2 min-w-0 max-w-[120px]">
                <PlayerAvatar
                  name={opp.name}
                  avatar={opp.avatar}
                  size="lg"
                  className={opp.confirmed ? 'border-emerald-400' : ''}
                />
                <span className="text-xs font-black text-white truncate w-full">{opp.name}</span>
                <span
                  className={`text-[11px] font-bold ${
                    opp.confirmed ? 'text-emerald-400' : 'text-slate-400'
                  }`}
                >
                  {opp.confirmed ? '✓ جاهز' : 'بانتظار التأكيد...'}
                </span>
              </div>
            </div>
            <div className="space-y-1">
              <h3 className="text-base sm:text-lg font-black text-white">
                جارٍ تثبيت الرهان وربط الحسابين
              </h3>
              <p className="text-xs sm:text-sm text-slate-300">
                تم العثور على الخصم <strong className="text-amber-300">{opp.name}</strong> في{' '}
                {GAME_META[m.gameId].title} — يتم خصم {fmtIQD(m.betAmount)} تلقائياً من كل حساب قبل
                بدء الجولة.
              </p>
            </div>
          </div>
        )}

        {/* Active / Finished Backgammon Arena */}
        {m.status !== 'confirming' && isBg && bg && (() => {
          const myPips = computePipCount(bg, myBgColor);
          const oppPips = computePipCount(bg, oppBgColor);
          const isPortrait = viewportSize.h > viewportSize.w;
          const useCssRotate = bgFullscreen && isPortrait && forceRotate;

          if (bgFullscreen) {
            return (
              <div className="fixed inset-0 z-[90] bg-[#1e0a04] overflow-hidden">
                <div
                  className="flex flex-col bg-gradient-to-b from-[#2c0e07] via-[#1c0804] to-[#120502]"
                  style={
                    useCssRotate
                      ? {
                          position: 'fixed',
                          top: '50%',
                          left: '50%',
                          width: `${viewportSize.h}px`,
                          height: `${viewportSize.w}px`,
                          transform: 'translate(-50%, -50%) rotate(90deg)',
                          transformOrigin: 'center center',
                          paddingLeft: 'env(safe-area-inset-top)',
                          paddingRight: 'env(safe-area-inset-bottom)',
                        }
                      : {
                          width: '100%',
                          height: '100%',
                        }
                  }
                >
                  {/* Slim Horizontal Top Game Bar */}
                  <div className="shrink-0 h-12 sm:h-14 px-2.5 sm:px-4 bg-[#1a0804]/95 border-b border-amber-500/25 flex items-center justify-between gap-2">
                    {/* Right/Start: Exit + Me */}
                    <div className="flex items-center gap-2 min-w-0">
                      <button
                        type="button"
                        onClick={() => void exitLandscapeFullscreen()}
                        className="h-8 px-2.5 rounded-lg bg-white/10 hover:bg-white/20 text-amber-200 text-[11px] font-black inline-flex items-center gap-1 shrink-0"
                        title="تصغير الشاشة"
                      >
                        <Minimize2 className="w-3.5 h-3.5" />
                        <span className="hidden sm:inline">تصغير</span>
                      </button>
                      {isPortrait && (
                        <button
                          type="button"
                          onClick={() => setForceRotate((v) => !v)}
                          className="h-8 w-8 rounded-lg bg-white/10 hover:bg-white/20 text-sky-200 inline-flex items-center justify-center shrink-0"
                          title="تدوير الشاشة"
                        >
                          <RotateCw className="w-3.5 h-3.5" />
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => {
                          const next = soundEngine.toggleMuted();
                          setBgMuted(next);
                        }}
                        className="h-8 w-8 rounded-lg bg-white/10 hover:bg-white/20 text-amber-200 inline-flex items-center justify-center shrink-0"
                        title={bgMuted ? 'تشغيل الصوت' : 'كتم الصوت'}
                        aria-label={bgMuted ? 'تشغيل الصوت' : 'كتم الصوت'}
                      >
                        {bgMuted ? <VolumeX className="w-3.5 h-3.5" /> : <Volume2 className="w-3.5 h-3.5" />}
                      </button>
                      {m.status === 'active' && (
                        <>
                          <button
                            type="button"
                            disabled={voice.micBusy}
                            onClick={() => void voice.toggleMic()}
                            className={`h-8 w-8 rounded-lg border inline-flex items-center justify-center shrink-0 transition-colors ${
                              voice.micActive
                                ? voice.selfSpeaking
                                  ? 'bg-emerald-500 border-emerald-200 text-white animate-pulse'
                                  : 'bg-emerald-600/85 border-emerald-300/70 text-white'
                                : 'bg-white/10 hover:bg-white/20 border-white/15 text-slate-200'
                            }`}
                            title={voice.micActive ? 'إيقاف المايك' : 'تشغيل الدردشة الصوتية'}
                            aria-label={voice.micActive ? 'إيقاف المايك' : 'تشغيل الدردشة الصوتية'}
                          >
                            {voice.micBusy ? (
                              <Loader2 className="w-3.5 h-3.5 animate-spin" />
                            ) : voice.micActive ? (
                              <Mic className="w-3.5 h-3.5" />
                            ) : (
                              <MicOff className="w-3.5 h-3.5" />
                            )}
                          </button>
                          <button
                            type="button"
                            onClick={voice.toggleSpeaker}
                            className={`relative h-8 w-8 rounded-lg border inline-flex items-center justify-center shrink-0 transition-colors ${
                              voice.speakerMuted
                                ? 'bg-rose-500/20 border-rose-400/40 text-rose-300'
                                : voice.peerSpeaking
                                  ? 'bg-amber-500/30 border-amber-300 text-amber-200 animate-pulse'
                                  : voice.peerMicActive
                                    ? 'bg-sky-500/25 border-sky-300/60 text-sky-200'
                                    : 'bg-white/10 hover:bg-white/20 border-white/15 text-slate-300'
                            }`}
                            title={voice.speakerMuted ? 'تشغيل صوت الخصم' : 'كتم صوت الخصم'}
                            aria-label={voice.speakerMuted ? 'تشغيل صوت الخصم' : 'كتم صوت الخصم'}
                          >
                            <Headphones className="w-3.5 h-3.5" />
                            {voice.peerMicActive && !voice.speakerMuted && (
                              <span
                                className={`absolute -top-0.5 -right-0.5 w-2 h-2 rounded-full ${
                                  voice.peerSpeaking ? 'bg-emerald-400' : 'bg-sky-400'
                                }`}
                              />
                            )}
                          </button>
                        </>
                      )}
                      <div
                        className={`flex items-center gap-1.5 px-2 py-1 rounded-lg border min-w-0 ${
                          m.status === 'active' && isMyTurn
                            ? 'bg-sky-500/20 border-sky-400/70'
                            : 'bg-black/30 border-white/10'
                        }`}
                      >
                        <span
                          className={`w-3.5 h-3.5 rounded-full border shrink-0 ${
                            myBgColor === 'white'
                              ? 'bg-[#e8c68e] border-amber-200'
                              : 'bg-[#5f331c] border-amber-700'
                          }`}
                        />
                        <span className="text-[11px] font-black text-white truncate max-w-[78px] sm:max-w-[110px]">
                          {me.name}
                        </span>
                        <span className="text-[10px] font-mono text-amber-300 tabular-nums shrink-0" dir="ltr">
                          {bg.borneOff[myBgColor]}/15 · {myPips}p
                        </span>
                      </div>
                    </div>

                    {/* Center: Status / Timer / Roll Dice */}
                    <div className="flex items-center gap-2 shrink-0">
                      {m.status === 'active' ? (
                        <>
                          <div
                            className={`flex items-center gap-1 px-2 py-1 rounded-lg bg-black/40 border font-mono text-xs font-black tabular-nums ${
                              remainingSec <= 6
                                ? 'border-rose-400/60 text-rose-400'
                                : isMyTurn
                                  ? 'border-sky-400/50 text-sky-300'
                                  : 'border-amber-400/40 text-amber-300'
                            }`}
                          >
                            <Clock className="w-3 h-3" />
                            <span>{remainingSec}s</span>
                          </div>
                          {isMyTurn && bg.needsRoll ? (
                            <button
                              type="button"
                              disabled={busyAction}
                              onClick={() => void handleBgRoll()}
                              className="h-8 px-3.5 rounded-lg crash-orange-btn text-white text-xs font-black inline-flex items-center gap-1.5 disabled:opacity-60"
                            >
                              {busyAction ? (
                                <Loader2 className="w-3.5 h-3.5 animate-spin" />
                              ) : (
                                <Dices className="w-3.5 h-3.5" />
                              )}
                              <span>ارمِ النرد</span>
                            </button>
                          ) : isMyTurn && !bg.needsRoll && bg.canUndo ? (
                            <div className="flex items-center gap-1">
                              {bg.validMoves.length > 0 && (
                                <button
                                  type="button"
                                  onClick={() => {
                                    if (smartHint) {
                                      setSmartHint(null);
                                      return;
                                    }
                                    const best = getSmartMoveHint(bg, myBgColor);
                                    if (best) {
                                      sfx.click();
                                      setSmartHint(best);
                                      onToast(`تلميح ذكي: ${best.reason}`, 'info');
                                    }
                                  }}
                                  className={`h-8 px-2 rounded-lg border text-[11px] font-black inline-flex items-center gap-1 ${
                                    smartHint
                                      ? 'bg-yellow-400/30 border-yellow-300 text-yellow-100'
                                      : 'bg-sky-500/20 hover:bg-sky-500/35 border-sky-400/50 text-sky-100'
                                  }`}
                                  title="تلميح ذكي"
                                >
                                  <Lightbulb className="w-3.5 h-3.5" />
                                </button>
                              )}
                              <button
                                type="button"
                                disabled={busyAction}
                                onClick={() => void handleBgUndo()}
                                className="h-8 px-2.5 rounded-lg bg-amber-500/25 hover:bg-amber-500/40 border border-amber-300/60 text-amber-100 text-xs font-black inline-flex items-center gap-1 disabled:opacity-60"
                                title="تراجع عن آخر خطوة"
                              >
                                <Undo2 className="w-3.5 h-3.5" />
                                <span className="hidden sm:inline">تراجع</span>
                              </button>
                            </div>
                          ) : isMyTurn && !bg.needsRoll && bg.validMoves.length > 0 ? (
                            <button
                              type="button"
                              onClick={() => {
                                if (smartHint) {
                                  setSmartHint(null);
                                  return;
                                }
                                const best = getSmartMoveHint(bg, myBgColor);
                                if (best) {
                                  sfx.click();
                                  setSmartHint(best);
                                  onToast(`تلميح ذكي: ${best.reason}`, 'info');
                                }
                              }}
                              className={`h-8 px-2.5 rounded-lg border text-[11px] font-black inline-flex items-center gap-1 ${
                                smartHint
                                  ? 'bg-yellow-400/30 border-yellow-300 text-yellow-100'
                                  : 'bg-sky-500/20 hover:bg-sky-500/35 border-sky-400/50 text-sky-100'
                              }`}
                              title="تلميح ذكي"
                            >
                              <Lightbulb className="w-3.5 h-3.5" />
                              <span className="hidden sm:inline">تلميح ذكي</span>
                            </button>
                          ) : (
                            <span className="text-[11px] font-black text-amber-200 hidden md:inline">
                              {isMyTurn
                                ? `دورك (${bg.remainingDice.length} متبقي)`
                                : `دور ${opp.name}`}
                            </span>
                          )}
                        </>
                      ) : (
                        <span
                          className={`text-xs font-black ${
                            didWin ? 'text-emerald-400' : isDraw ? 'text-amber-300' : 'text-rose-400'
                          }`}
                        >
                          {didWin
                            ? `فزت +${fmtIQD(m.winnerPayout)}`
                            : isDraw
                              ? 'تعادل'
                              : isCancelled
                                ? 'ملغاة'
                                : `فاز ${opp.name}`}
                        </span>
                      )}
                    </div>

                    {/* Left/End: Opponent Avatar + Name + Add Friend (+) + Forfeit / Rematch */}
                    <div className="flex items-center gap-1.5 sm:gap-2 min-w-0">
                      <div
                        className={`flex items-center gap-1.5 px-1.5 sm:px-2 py-1 rounded-lg border min-w-0 ${
                          m.status === 'active' && !isMyTurn
                            ? 'bg-amber-500/20 border-amber-400/70'
                            : 'bg-black/30 border-white/10'
                        }`}
                      >
                        <div className="relative shrink-0">
                          <PlayerAvatar name={opp.name} avatar={opp.avatar} size="xs" />
                          <span
                            className={`w-2.5 h-2.5 rounded-full border absolute -bottom-0.5 -left-0.5 ${
                              oppBgColor === 'white'
                                ? 'bg-[#e8c68e] border-amber-200'
                                : 'bg-[#5f331c] border-amber-700'
                            }`}
                          />
                        </div>
                        <span className="text-[11px] font-black text-white truncate max-w-[70px] sm:max-w-[106px]">
                          {opp.name}
                        </span>
                        <AddFriendBadge
                          relation={getFriendRelationForPhone(opp.phone)}
                          busy={socialBusy}
                          compact
                          onAdd={() =>
                            void handleSendFriendReq({
                              toPhone: opp.phone,
                              toName: opp.name,
                              toAvatar: opp.avatar,
                            })
                          }
                          onAccept={() => void handleRespondFriendReq(opp.phone, 'accept')}
                        />
                        <span className="text-[10px] font-mono text-slate-300 tabular-nums shrink-0 hidden sm:inline" dir="ltr">
                          {bg.borneOff[oppBgColor]}/15 · {oppPips}p
                        </span>
                      </div>

                      {m.status === 'active' ? (
                        confirmingForfeit ? (
                          <div className="flex items-center gap-1 shrink-0">
                            <button
                              type="button"
                              disabled={busyAction}
                              onClick={() => void handleForfeit()}
                              className="h-8 px-2.5 rounded-lg bg-rose-600 text-white text-[10px] font-black"
                            >
                              تأكيد
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmingForfeit(false)}
                              className="h-8 px-2 rounded-lg bg-white/10 text-slate-200 text-[10px] font-bold"
                            >
                              إلغاء
                            </button>
                          </div>
                        ) : (
                          <button
                            type="button"
                            onClick={() => setConfirmingForfeit(true)}
                            className="h-8 px-2.5 rounded-lg bg-rose-500/20 hover:bg-rose-500/35 border border-rose-400/30 text-rose-200 text-[11px] font-bold inline-flex items-center gap-1 shrink-0"
                            title="انسحاب"
                          >
                            <Flag className="w-3.5 h-3.5" />
                            <span className="hidden sm:inline">انسحاب</span>
                          </button>
                        )
                      ) : (
                        <button
                          type="button"
                          onClick={() => void handleDismissFinished()}
                          className="h-8 px-3 rounded-lg crash-orange-btn text-white text-[11px] font-black shrink-0"
                        >
                          العودة
                        </button>
                      )}
                    </div>
                  </div>

                  {/* Fullscreen Turn Progress Line */}
                  {m.status === 'active' && (
                    <div className="shrink-0 h-1 w-full bg-black/50 overflow-hidden">
                      <div
                        className={`h-full transition-all duration-200 ${
                          isMyTurn
                            ? remainingSec <= 6
                              ? 'bg-rose-500'
                              : 'bg-sky-400'
                            : 'bg-amber-400'
                        }`}
                        style={{ width: `${turnPct}%` }}
                      />
                    </div>
                  )}

                  {/* Full-viewport Playable Full HD Wooden Backgammon Board */}
                  <div className="flex-1 min-h-0 p-1.5 sm:p-2 flex items-center justify-center relative">
                    <Backgammon3DStage
                      state={bg}
                      myColor={myBgColor}
                      isMyTurn={isMyTurn}
                      disabled={busyAction || m.status !== 'active'}
                      onMove={(from, to) => void handleBgMove(from, to)}
                      onRoll={() => void handleBgRoll()}
                      hint={smartHint}
                      isFullscreen
                    />
                    {renderMatchResultOverlay(m, me, opp, didWin, isDraw, isCancelled, true)}
                  </div>
                </div>
              </div>
            );
          }

          return (
            <div className="space-y-3">
              {/* Turn Banner + Dice Controls + Fullscreen Landscape Trigger */}
              <div className="studio-frame rounded-2xl p-3.5 sm:px-5 flex items-center justify-between gap-3 flex-wrap">
                <div className="min-w-0 space-y-0.5">
                  {m.status === 'active' ? (
                    <div
                      className={`text-sm font-black ${
                        isMyTurn ? 'text-sky-300' : 'text-amber-300'
                      }`}
                    >
                      {isMyTurn
                        ? bg.needsRoll
                          ? `دورك (${myBgColor === 'white' ? 'أبيض' : 'أسود'}) — ارمِ النرد الآن`
                          : `دورك — حرّك أحجارك (${bg.remainingDice.length} متبقي)`
                        : `دور ${opp.name} (${oppBgColor === 'white' ? 'أبيض' : 'أسود'})...`}
                    </div>
                  ) : isCancelled ? (
                    <div className="text-sm sm:text-base font-black text-slate-300">
                      تم إلغاء المطابقة — لم يتم خصم أي عمولة
                    </div>
                  ) : isDraw ? (
                    <div className="text-sm sm:text-base font-black text-amber-300">
                      تعادل! تم استرجاع {fmtIQD(m.betAmount)} لكل لاعب
                    </div>
                  ) : didWin ? (
                    <div className="text-sm sm:text-base font-black text-emerald-400">
                      مبروك الفوز! +{fmtIQD(m.winnerPayout)} (بعد عمولة {fmtIQD(m.commissionAmount)})
                    </div>
                  ) : (
                    <div className="text-sm sm:text-base font-black text-rose-400">
                      {m.endReason === 'forfeit'
                        ? 'انسحبت من الجولة'
                        : m.endReason === 'timeout'
                          ? 'انتهى الوقت المحدد لدورك'
                          : `فاز ${opp.name} بطاولة الزهر`}
                    </div>
                  )}
                  <div className="text-[11px] text-amber-200/90 font-bold flex items-center gap-2 flex-wrap">
                    {bg.statusText && m.status === 'active' && <span>{bg.statusText}</span>}
                    <span className="font-mono text-slate-300 tabular-nums" dir="ltr">
                      Pips: {myPips} vs {oppPips}
                    </span>
                  </div>
                </div>

                <div className="flex items-center gap-2.5 flex-wrap">
                  {/* Dice Readout */}
                  {bg.dice && (
                    <div className="flex items-center gap-1.5" dir="ltr">
                      {diceUsageFlags.map((d, idx) => (
                        <DiePipFace key={idx} value={d.value} used={d.used} />
                      ))}
                      {bg.dice[0] === bg.dice[1] && bg.remainingDice.length > 2 && (
                        <span className="text-[11px] font-black text-amber-300 px-1.5 font-mono tabular-nums">
                          ×{bg.remainingDice.length}
                        </span>
                      )}
                    </div>
                  )}

                  {/* Roll Dice Button */}
                  {m.status === 'active' && isMyTurn && bg.needsRoll && (
                    <button
                      type="button"
                      disabled={busyAction}
                      onClick={() => void handleBgRoll()}
                      className="crash-orange-btn text-white font-black text-xs sm:text-sm px-5 py-2.5 rounded-xl inline-flex items-center gap-2 disabled:opacity-60"
                    >
                      {busyAction ? (
                        <Loader2 className="w-4 h-4 animate-spin" />
                      ) : (
                        <Dices className="w-4 h-4" />
                      )}
                      <span>ارمِ النرد</span>
                    </button>
                  )}

                  {/* Smart Hint Button (active turn only) */}
                  {m.status === 'active' && isMyTurn && !bg.needsRoll && bg.validMoves.length > 0 && (
                    <button
                      type="button"
                      onClick={() => {
                        if (smartHint) {
                          setSmartHint(null);
                          return;
                        }
                        const best = getSmartMoveHint(bg, myBgColor);
                        if (best) {
                          sfx.click();
                          setSmartHint(best);
                          onToast(`تلميح ذكي: ${best.reason}`, 'info');
                        }
                      }}
                      className={`h-10 px-3 rounded-xl border text-xs font-black inline-flex items-center gap-1.5 transition-colors ${
                        smartHint
                          ? 'bg-yellow-400/30 border-yellow-300 text-yellow-100'
                          : 'bg-sky-500/20 hover:bg-sky-500/35 border-sky-400/50 text-sky-100'
                      }`}
                      title="تلميح ذكي"
                    >
                      <Lightbulb className="w-4 h-4" />
                      <span>تلميح ذكي</span>
                    </button>
                  )}

                  {/* Undo Last Step Button (active turn only) */}
                  {m.status === 'active' && isMyTurn && !bg.needsRoll && bg.canUndo && (
                    <button
                      type="button"
                      disabled={busyAction}
                      onClick={() => void handleBgUndo()}
                      className="h-10 px-3.5 rounded-xl bg-amber-500/20 hover:bg-amber-500/35 border border-amber-400/50 text-amber-100 text-xs font-black inline-flex items-center gap-1.5 transition-colors disabled:opacity-60"
                      title="تراجع عن آخر خطوة"
                    >
                      <Undo2 className="w-4 h-4" />
                      <span>تراجع</span>
                    </button>
                  )}

                  {/* Voice Chat Controls (ONLY during active match) */}
                  {m.status === 'active' && (
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        disabled={voice.micBusy}
                        onClick={() => void voice.toggleMic()}
                        className={`h-10 px-3 rounded-xl border text-xs font-black inline-flex items-center gap-1.5 transition-colors ${
                          voice.micActive
                            ? voice.selfSpeaking
                              ? 'bg-emerald-500 border-emerald-200 text-white animate-pulse'
                              : 'bg-emerald-600/90 border-emerald-300/70 text-white'
                            : 'bg-navy-950/90 hover:bg-navy-800 border-white/15 text-slate-200'
                        }`}
                        title={voice.micActive ? 'إيقاف المايك' : 'تشغيل الدردشة الصوتية'}
                        aria-label={voice.micActive ? 'إيقاف المايك' : 'تشغيل الدردشة الصوتية'}
                      >
                        {voice.micBusy ? (
                          <Loader2 className="w-4 h-4 animate-spin" />
                        ) : voice.micActive ? (
                          <Mic className="w-4 h-4" />
                        ) : (
                          <MicOff className="w-4 h-4" />
                        )}
                        <span className="hidden sm:inline">
                          {voice.micActive ? 'المايك يعمل' : 'مايك'}
                        </span>
                      </button>
                      <button
                        type="button"
                        onClick={voice.toggleSpeaker}
                        className={`relative h-10 w-10 rounded-xl border inline-flex items-center justify-center transition-colors ${
                          voice.speakerMuted
                            ? 'bg-rose-500/20 border-rose-400/40 text-rose-300'
                            : voice.peerSpeaking
                              ? 'bg-amber-500/30 border-amber-300 text-amber-200 animate-pulse'
                              : voice.peerMicActive
                                ? 'bg-sky-500/25 border-sky-300/60 text-sky-200'
                                : 'bg-navy-950/90 hover:bg-navy-800 border-white/15 text-slate-300'
                        }`}
                        title={voice.speakerMuted ? 'تشغيل صوت الخصم' : 'كتم صوت الخصم'}
                        aria-label={voice.speakerMuted ? 'تشغيل صوت الخصم' : 'كتم صوت الخصم'}
                      >
                        <Headphones className="w-4 h-4" />
                        {voice.peerMicActive && !voice.speakerMuted && (
                          <span
                            className={`absolute top-1.5 right-1.5 w-2 h-2 rounded-full ${
                              voice.peerSpeaking ? 'bg-emerald-400' : 'bg-sky-400'
                            }`}
                          />
                        )}
                      </button>
                    </div>
                  )}

                  {/* Sound Toggle Button */}
                  <button
                    type="button"
                    onClick={() => {
                      const next = soundEngine.toggleMuted();
                      setBgMuted(next);
                    }}
                    className="h-10 w-10 rounded-xl bg-navy-950/90 hover:bg-navy-800 border border-white/15 text-amber-200 inline-flex items-center justify-center transition-colors"
                    title={bgMuted ? 'تشغيل الصوت' : 'كتم الصوت'}
                    aria-label={bgMuted ? 'تشغيل الصوت' : 'كتم الصوت'}
                  >
                    {bgMuted ? <VolumeX className="w-4 h-4" /> : <Volume2 className="w-4 h-4" />}
                  </button>

                  {/* Fullscreen Landscape Button */}
                  <button
                    type="button"
                    onClick={() => void requestLandscapeFullscreen()}
                    className="h-10 px-3.5 rounded-xl bg-amber-500/20 hover:bg-amber-500/35 border border-amber-400/45 text-amber-200 text-xs font-black inline-flex items-center gap-1.5 transition-colors"
                  >
                    <Maximize2 className="w-4 h-4" />
                    <span>ملء الشاشة عرضياً</span>
                  </button>
                </div>
              </div>

              {/* Inline Full HD Wooden Backgammon Stage */}
              <div className="relative rounded-2xl bg-[#1a0804] border border-amber-500/25 p-2 sm:p-3 shadow-2xl">
                <Backgammon3DStage
                  state={bg}
                  myColor={myBgColor}
                  isMyTurn={isMyTurn}
                  disabled={busyAction || m.status !== 'active'}
                  onMove={(from, to) => void handleBgMove(from, to)}
                  onRoll={() => void handleBgRoll()}
                  hint={smartHint}
                />
                {renderMatchResultOverlay(m, me, opp, didWin, isDraw, isCancelled, false)}
              </div>

              {/* Match Controls */}
              <div className="flex items-center justify-center gap-3 pt-1 flex-wrap">
                {m.status === 'active' &&
                  (confirmingForfeit ? (
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        disabled={busyAction}
                        onClick={() => void handleForfeit()}
                        className="px-4 py-2 rounded-xl bg-rose-600 hover:bg-rose-500 text-white text-xs font-black transition-colors"
                      >
                        تأكيد الانسحاب (-{fmtIQD(m.betAmount)})
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmingForfeit(false)}
                        className="px-4 py-2 rounded-xl bg-navy-950 border border-white/15 text-slate-200 text-xs font-bold"
                      >
                        إلغاء
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setConfirmingForfeit(true)}
                      className="px-4 py-2 rounded-xl bg-rose-500/12 hover:bg-rose-500/22 border border-rose-400/30 text-rose-200 text-xs font-bold inline-flex items-center gap-1.5 transition-colors"
                    >
                      <Flag className="w-3.5 h-3.5" />
                      <span>انسحاب</span>
                    </button>
                  ))}

                {(m.status === 'finished' || m.status === 'cancelled') && (
                  <button
                    type="button"
                    onClick={() => void handleDeclineRematch()}
                    className="px-4 py-2 rounded-xl bg-navy-950 hover:bg-navy-800 border border-white/15 text-slate-300 text-xs font-bold transition-colors"
                  >
                    العودة للصالة
                  </button>
                )}
              </div>
            </div>
          );
        })()}

        {/* Active / Finished XO Board */}
        {m.status !== 'confirming' && !isBg && (
          <div className="relative studio-frame rounded-2xl p-5 sm:p-6 space-y-4">
            <div className="text-center">
              {m.status === 'active' ? (
                <div
                  className={`text-sm sm:text-base font-black ${
                    isMyTurn ? 'text-sky-300' : 'text-amber-300'
                  }`}
                >
                  {isMyTurn
                    ? `دورك الآن (${me.symbol}) — اختر مربعاً`
                    : `بانتظار حركة ${opp.name} (${opp.symbol})...`}
                </div>
              ) : isCancelled ? (
                <div className="text-base font-black text-slate-300">
                  تم إلغاء المطابقة — لم يتم خصم أي عمولة
                </div>
              ) : isDraw ? (
                <div className="text-lg font-black text-amber-300">
                  تعادل! تم استرجاع {fmtIQD(m.betAmount)} لكل لاعب
                </div>
              ) : didWin ? (
                <div className="text-lg font-black text-emerald-400">
                  مبروك الفوز! +{fmtIQD(m.winnerPayout)} (بعد عمولة المنصة{' '}
                  {fmtIQD(m.commissionAmount)})
                </div>
              ) : (
                <div className="text-lg font-black text-rose-400">
                  {m.endReason === 'forfeit'
                    ? 'انسحبت من الجولة'
                    : m.endReason === 'timeout'
                      ? 'انتهى الوقت المحدد لدورك'
                      : `فاز ${opp.name} بهذه الجولة`}
                </div>
              )}
            </div>

            <div className="grid grid-cols-3 gap-2.5 sm:gap-3 max-w-[330px] mx-auto" dir="ltr">
              {m.board.map((cell, idx) => {
                const winning = Boolean(m.winLine && m.winLine.includes(idx));
                const canClick =
                  m.status === 'active' && isMyTurn && cell === null && !busyAction;
                return (
                  <button
                    key={idx}
                    type="button"
                    disabled={!canClick}
                    onClick={() => void handleXoMove(idx)}
                    aria-label={`مربع ${idx + 1}`}
                    className={`aspect-square rounded-2xl border-2 flex items-center justify-center transition-all duration-150 ${
                      winning
                        ? 'bg-amber-400/20 border-amber-300 shadow-[0_0_20px_rgba(251,191,36,0.28)]'
                        : cell !== null
                          ? 'bg-[#0b1c31] border-white/15'
                          : canClick
                            ? 'bg-[#102948] border-sky-400/35 hover:bg-[#173963] hover:border-sky-300 active:scale-95'
                            : 'bg-[#0d223b] border-white/10 opacity-85 cursor-not-allowed'
                    }`}
                  >
                    {cell === 'X' && <XMarkSvg win={winning} />}
                    {cell === 'O' && <OMarkSvg win={winning} />}
                  </button>
                );
              })}
            </div>

            <div className="flex items-center justify-center gap-3 pt-2 flex-wrap">
              {m.status === 'active' &&
                (confirmingForfeit ? (
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      disabled={busyAction}
                      onClick={() => void handleForfeit()}
                      className="px-4 py-2 rounded-xl bg-rose-600 hover:bg-rose-500 text-white text-xs font-black transition-colors"
                    >
                      تأكيد الانسحاب (-{fmtIQD(m.betAmount)})
                    </button>
                    <button
                      type="button"
                      onClick={() => setConfirmingForfeit(false)}
                      className="px-4 py-2 rounded-xl bg-navy-950 border border-white/15 text-slate-200 text-xs font-bold"
                    >
                      إلغاء
                    </button>
                  </div>
                ) : (
                  <button
                    type="button"
                    onClick={() => setConfirmingForfeit(true)}
                    className="px-4 py-2 rounded-xl bg-rose-500/12 hover:bg-rose-500/22 border border-rose-400/30 text-rose-200 text-xs font-bold inline-flex items-center gap-1.5 transition-colors"
                  >
                    <Flag className="w-3.5 h-3.5" />
                    <span>انسحاب</span>
                  </button>
                ))}

              {(m.status === 'finished' || m.status === 'cancelled') && (
                <button
                  type="button"
                  onClick={() => void handleDeclineRematch()}
                  className="px-4 py-2 rounded-xl bg-navy-950 hover:bg-navy-800 border border-white/15 text-slate-300 text-xs font-bold transition-colors"
                >
                  العودة للصالة
                </button>
              )}
            </div>

            {renderMatchResultOverlay(m, me, opp, didWin, isDraw, isCancelled, false)}
          </div>
        )}
      </div>
    );
  };

  const activeSearchGame: OnlineGameId = snapshot?.queueState?.gameId ?? selectedGame;
  const waitSec = snapshot?.queueState
    ? Math.max(0, Math.floor((nowMs - snapshot.queueState.joinedAt) / 1000))
    : 0;
  const searchWindowText = !snapshot?.queueState
    ? '±120'
    : snapshot.queueState.searchWindow > 1000
      ? 'أي خصم نشط'
      : `±${snapshot.queueState.searchWindow}`;

  return (
    <section className="space-y-5">
      {/* Compact Header Strip */}
      <div className="studio-frame rounded-2xl px-4 py-3 flex items-center justify-between gap-3 flex-wrap">
        <div className="flex items-center gap-3 min-w-0">
          <button
            type="button"
            onClick={() => {
              if (snapshot?.queueState) void leaveOnlineQueue(phone);
              onBack();
            }}
            className="h-9 bg-navy-950 hover:bg-navy-800 border border-white/15 text-sky-300 font-black text-xs px-3 rounded-xl inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors"
          >
            <ArrowRight className="w-3.5 h-3.5" />
            <span>رجوع</span>
          </button>
          <div className="min-w-0">
            <h1 className="font-black text-base sm:text-lg text-white truncate">أونلاين</h1>
            <p className="text-[11px] text-slate-300 truncate">
              مواجهات مباشرة بين حسابات حقيقية نشطة
            </p>
          </div>
        </div>
        <div className="flex items-center gap-3 text-xs font-mono tabular-nums flex-wrap">
          {onOpenProfile ? (
            <button
              type="button"
              onClick={onOpenProfile}
              className="flex items-center gap-2 pr-1 pl-2.5 py-1 rounded-full bg-navy-950/80 hover:bg-navy-800 border border-white/15 transition-colors max-w-[160px]"
              title="تعديل صورة البروفايل"
            >
              <PlayerAvatar
                name={userName}
                avatar={userAvatar || snapshot?.myAvatar}
                size="xs"
              />
              <span className="font-sans font-bold text-white truncate">{userName}</span>
            </button>
          ) : (
            <div className="flex items-center gap-2 max-w-[150px]">
              <PlayerAvatar
                name={userName}
                avatar={userAvatar || snapshot?.myAvatar}
                size="xs"
              />
              <span className="font-sans font-bold text-white truncate">{userName}</span>
            </div>
          )}
          <span className={connOk ? 'text-emerald-400 font-sans' : 'text-amber-300 font-sans'}>
            {connOk ? 'متصل مباشر' : 'إعادة اتصال...'}
          </span>
          <span aria-hidden="true" className="text-slate-600">
            ·
          </span>
          <span className="text-white font-bold" dir="ltr">
            {fmtIQD(balance)}
          </span>
        </div>
      </div>

      {/* Incoming Friend Game Invites (Live) */}
      {!bgFullscreen && (
        <IncomingInvitesBanner
          invites={social?.incomingInvites ?? []}
          busy={socialBusy}
          nowMs={nowMs}
          onRespond={handleRespondGameInvite}
        />
      )}

      {/* Top Friend Search Bar by Invite Code */}
      {!match && !practiceActive && (
        <FriendsSearchBar
          myRefCode={userRefCode || social?.myRefCode || ''}
          social={social}
          busy={socialBusy}
          onSearchCode={handleSearchFriendCode}
          onSendRequest={handleSendFriendReq}
          onRespondRequest={handleRespondFriendReq}
          onRemoveFriend={handleRemoveFriend}
          onOpenInviteModal={(gameId) => {
            sfx.click();
            setInviteModalGame(gameId);
          }}
          onQuickInvite={handleSendGameInvite}
          onCopyMyCode={handleCopyMyRefCode}
        />
      )}

      {/* Live Match / Offline Smart Practice / Matchmaking Radar / Clean Organized Lobby */}
      {practiceActive && !match && !snapshot?.queueState ? (
        <PracticeBackgammonArena
          onExit={() => setPracticeActive(false)}
          onToast={onToast}
        />
      ) : match &&
      (match.status === 'confirming' ||
        match.status === 'active' ||
        match.status === 'finished' ||
        match.status === 'cancelled') &&
      !snapshot?.queueState ? (
        renderMatchArena(match)
      ) : isSearching ? (
        <div className="studio-frame rounded-2xl p-8 text-center space-y-5">
          <div className="relative w-24 h-24 mx-auto flex items-center justify-center">
            <div className="absolute inset-0 rounded-full border-2 border-sky-400/25 animate-ping" />
            <div className="absolute inset-2 rounded-full border-2 border-amber-400/40" />
            <div className="relative w-14 h-14 rounded-full bg-navy-950 border border-sky-400/50 flex items-center justify-center">
              <Search className="w-6 h-6 text-sky-300" />
            </div>
          </div>

          <div className="space-y-1.5">
            <div className="text-xs font-bold text-amber-300">
              {GAME_META[activeSearchGame].title}
            </div>
            <h2 className="text-xl font-black text-white">جارٍ البحث عن خصم حقيقي نشط...</h2>
            <p className="text-xs sm:text-sm text-slate-300 max-w-md mx-auto leading-relaxed">
              خوارزمية المطابقة تبحث عن حساب آخر نشط في نفس اللعبة وتطابق حسب التصنيف بدون أي
              روبوتات.
            </p>
          </div>

          <div className="flex items-center justify-center gap-4 sm:gap-6 text-xs font-mono tabular-nums flex-wrap border-y border-white/10 py-3">
            <span className="text-slate-300">
              الانتظار: <strong className="text-white">{waitSec}s</strong>
            </span>
            <span aria-hidden="true" className="text-slate-600">
              ·
            </span>
            <span className="text-slate-300">
              النطاق: <strong className="text-sky-300">{searchWindowText}</strong>
            </span>
            <span aria-hidden="true" className="text-slate-600">
              ·
            </span>
            <span className="text-slate-300">
              يبحثون في هذه اللعبة:{' '}
              <strong className="text-amber-300">{queueByGame[activeSearchGame] ?? 1}</strong>
            </span>
            <span aria-hidden="true" className="text-slate-600">
              ·
            </span>
            <span className="text-slate-300">
              المتصلون الآن:{' '}
              <strong className={(snapshot?.onlineCount ?? 1) > 1 ? 'text-emerald-400' : 'text-rose-300'}>
                {snapshot?.onlineCount ?? 1}
              </strong>
            </span>
          </div>

          {snapshot?.queueState?.duplicateAccountDetected && (
            <div className="max-w-lg mx-auto rounded-xl bg-amber-500/15 border border-amber-400/40 px-4 py-2.5 text-xs font-bold text-amber-200 leading-relaxed">
              هذا الحساب يبحث بالفعل من تبويب أو جهاز آخر. لا يمكن مطابقة الحساب مع نفسه — سجّل الدخول بحساب ثانٍ برقم مختلف للعب وجهاً لوجه.
            </div>
          )}

          {!snapshot?.queueState?.duplicateAccountDetected &&
            (snapshot?.onlineCount ?? 1) <= 1 &&
            waitSec >= 4 && (
              <div className="max-w-lg mx-auto rounded-xl bg-navy-950/90 border border-white/15 px-4 py-2.5 text-xs text-slate-300 leading-relaxed">
                لا يوجد لاعب آخر متصل على هذا الرابط حالياً ({snapshot?.onlineCount ?? 1} متصل فقط).
                تأكد أن اللاعب الثاني يفتح <strong className="text-amber-300">نفس الرابط</strong> وبحساب مختلف وفي نفس اللعبة.
              </div>
            )}

          {(() => {
            const otherGame: OnlineGameId =
              activeSearchGame === 'backgammon_3d' ? 'xo_duel' : 'backgammon_3d';
            const otherCount = queueByGame[otherGame] ?? 0;
            if (otherCount <= 0) return null;
            return (
              <div className="text-xs font-bold text-sky-300">
                يوجد الآن {otherCount} لاعب ينتظر في {GAME_META[otherGame].title} —{' '}
                <button
                  type="button"
                  onClick={() => void handleJoinSearch(otherGame)}
                  className="underline text-amber-300 hover:text-amber-200"
                >
                  انضم له الآن
                </button>
              </div>
            );
          })()}

          <button
            type="button"
            disabled={busyAction}
            onClick={() => void handleCancelSearch()}
            className="px-6 py-2.5 rounded-xl bg-rose-500/15 hover:bg-rose-500/25 border border-rose-400/35 text-rose-200 font-black text-xs inline-flex items-center gap-2 transition-colors"
          >
            <X className="w-4 h-4" />
            <span>إلغاء البحث</span>
          </button>
        </div>
      ) : (
        <div className="space-y-5">
          {/* Clean Rules & Presence Bar */}
          <div className="studio-frame rounded-2xl p-4 sm:p-5 space-y-4">
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-4 text-center">
              <div className="space-y-0.5">
                <div className="text-[11px] text-slate-400 font-bold">الدخول الثابت</div>
                <div
                  className="text-base sm:text-lg font-black text-white font-mono tabular-nums"
                  dir="ltr"
                >
                  {fmtIQD(rules.betAmount)}
                </div>
              </div>
              <div className="space-y-0.5">
                <div className="text-[11px] text-slate-400 font-bold">مجموع الطاولة</div>
                <div
                  className="text-base sm:text-lg font-black text-sky-300 font-mono tabular-nums"
                  dir="ltr"
                >
                  {fmtIQD(rules.totalPot)}
                </div>
              </div>
              <div className="space-y-0.5">
                <div className="text-[11px] text-slate-400 font-bold">
                  عمولة المنصة ({rules.commissionPct}%)
                </div>
                <div
                  className="text-base sm:text-lg font-black text-amber-300 font-mono tabular-nums"
                  dir="ltr"
                >
                  {fmtIQD(rules.commissionAmount)}
                </div>
              </div>
              <div className="space-y-0.5">
                <div className="text-[11px] text-slate-400 font-bold">جائزة الفائز</div>
                <div
                  className="text-base sm:text-lg font-black text-emerald-400 font-mono tabular-nums"
                  dir="ltr"
                >
                  {fmtIQD(rules.winnerPayout)}
                </div>
              </div>
            </div>

            <div className="border-t border-white/10 pt-3 flex items-center justify-between gap-3 flex-wrap text-xs text-slate-300">
              <div className="flex items-center gap-3 flex-wrap">
                <span className="inline-flex items-center gap-1.5">
                  <Users className="w-3.5 h-3.5 text-emerald-400" />
                  <span>المتصلون:</span>
                  <strong className="font-mono text-white tabular-nums">
                    {snapshot?.onlineCount ?? 1}
                  </strong>
                </span>
                <span aria-hidden="true" className="text-slate-600">
                  ·
                </span>
                <span>
                  في الانتظار:{' '}
                  <strong className="font-mono text-amber-300 tabular-nums">
                    {snapshot?.queueCount ?? 0}
                  </strong>
                </span>
                <span aria-hidden="true" className="text-slate-600">
                  ·
                </span>
                <span>
                  مكتملة:{' '}
                  <strong className="font-mono text-white tabular-nums">
                    {snapshot?.completedMatchesCount ?? 0}
                  </strong>
                </span>
              </div>
              <div className="font-mono tabular-nums text-slate-300" dir="ltr">
                {snapshot?.myRating ?? 1000} ELO · {snapshot?.myRecord.wins ?? 0}W /{' '}
                {snapshot?.myRecord.losses ?? 0}L / {snapshot?.myRecord.draws ?? 0}D
              </div>
            </div>
          </div>

          {/* 2-Column Organized Online Games Grid */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
            {/* Game Card 1: Real 3D Backgammon */}
            <article className="studio-frame rounded-2xl overflow-hidden flex flex-col border border-amber-400/25">
              <div className="bg-gradient-to-br from-[#23150e] via-[#132928] to-[#0b1b2e] p-5 flex items-center justify-center min-h-[210px]">
                <BackgammonPreviewArt />
              </div>
              <div className="p-5 flex-1 flex flex-col justify-between gap-4">
                <div className="space-y-2">
                  <div className="flex items-center justify-between gap-2 text-[11px] font-bold">
                    <span className="text-amber-300">{GAME_META.backgammon_3d.modeLabel}</span>
                    <span className="text-slate-300 font-mono tabular-nums">
                      منتظرون: {queueByGame.backgammon_3d}
                    </span>
                  </div>
                  <h2 className="text-xl font-black text-white">{GAME_META.backgammon_3d.title}</h2>
                  <p className="text-xs sm:text-sm text-slate-300 leading-relaxed">
                    {GAME_META.backgammon_3d.subtitle}
                  </p>
                  <div className="text-[11px] text-slate-400 flex items-center gap-2 flex-wrap pt-1">
                    <span>مهلة الدور: 45 ثانية</span>
                    <span aria-hidden="true">·</span>
                    <span>الأكل وإعادة الدخول والإخراج</span>
                    <span aria-hidden="true">·</span>
                    <span className="text-emerald-400 font-bold">
                      الفائز: {fmtIQD(rules.winnerPayout)}
                    </span>
                  </div>
                </div>
                <div className="space-y-2">
                  <button
                    type="button"
                    disabled={busyAction}
                    onClick={() => void handleJoinSearch('backgammon_3d')}
                    className="w-full crash-orange-btn text-white font-black text-sm px-5 py-3 rounded-xl inline-flex items-center justify-center gap-2 disabled:opacity-70"
                  >
                    {busyAction && selectedGame === 'backgammon_3d' ? (
                      <Loader2 className="w-4 h-4 animate-spin" />
                    ) : (
                      <Dices className="w-4 h-4" />
                    )}
                    <span>ابحث والعب — طاولة زهر ({fmtIQD(rules.betAmount)})</span>
                  </button>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        sfx.click();
                        setInviteModalGame('backgammon_3d');
                      }}
                      className="w-full bg-emerald-600/20 hover:bg-emerald-600/35 border border-emerald-400/45 text-emerald-100 font-black text-xs px-3.5 py-2.5 rounded-xl inline-flex items-center justify-center gap-1.5 transition-colors"
                    >
                      <Users className="w-4 h-4" />
                      <span>لعب مع صديق</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        sfx.click();
                        setPracticeActive(true);
                      }}
                      className="w-full bg-purple-600/20 hover:bg-purple-600/35 border border-purple-400/45 text-purple-100 font-black text-xs px-3.5 py-2.5 rounded-xl inline-flex items-center justify-center gap-1.5 transition-colors"
                    >
                      <Brain className="w-4 h-4" />
                      <span>تدريب ضد الذكاء</span>
                    </button>
                  </div>
                </div>
              </div>
            </article>

            {/* Game Card 2: XO Duel */}
            <article className="studio-frame rounded-2xl overflow-hidden flex flex-col">
              <div className="bg-gradient-to-br from-[#0e2d4f] via-[#0b1f38] to-[#082c2a] p-5 flex items-center justify-center min-h-[210px]">
                <div className="grid grid-cols-3 gap-2 w-40" dir="ltr">
                  <div className="aspect-square rounded-xl bg-navy-950/90 border border-sky-400/40 flex items-center justify-center">
                    <XMarkSvg />
                  </div>
                  <div className="aspect-square rounded-xl bg-navy-950/60 border border-white/10" />
                  <div className="aspect-square rounded-xl bg-navy-950/90 border border-emerald-400/40 flex items-center justify-center">
                    <OMarkSvg />
                  </div>
                  <div className="aspect-square rounded-xl bg-navy-950/60 border border-white/10" />
                  <div className="aspect-square rounded-xl bg-amber-400/15 border border-amber-300/60 flex items-center justify-center">
                    <XMarkSvg win />
                  </div>
                  <div className="aspect-square rounded-xl bg-navy-950/60 border border-white/10" />
                  <div className="aspect-square rounded-xl bg-navy-950/90 border border-emerald-400/40 flex items-center justify-center">
                    <OMarkSvg />
                  </div>
                  <div className="aspect-square rounded-xl bg-navy-950/60 border border-white/10" />
                  <div className="aspect-square rounded-xl bg-navy-950/90 border border-sky-400/40 flex items-center justify-center">
                    <XMarkSvg />
                  </div>
                </div>
              </div>
              <div className="p-5 flex-1 flex flex-col justify-between gap-4">
                <div className="space-y-2">
                  <div className="flex items-center justify-between gap-2 text-[11px] font-bold">
                    <span className="text-sky-300">{GAME_META.xo_duel.modeLabel}</span>
                    <span className="text-slate-300 font-mono tabular-nums">
                      منتظرون: {queueByGame.xo_duel}
                    </span>
                  </div>
                  <h2 className="text-xl font-black text-white">{GAME_META.xo_duel.title}</h2>
                  <p className="text-xs sm:text-sm text-slate-300 leading-relaxed">
                    {GAME_META.xo_duel.subtitle}
                  </p>
                  <div className="text-[11px] text-slate-400 flex items-center gap-2 flex-wrap pt-1">
                    <span>مهلة الدور: 20 ثانية</span>
                    <span aria-hidden="true">·</span>
                    <span>تعادل = استرجاع كامل</span>
                    <span aria-hidden="true">·</span>
                    <span className="text-emerald-400 font-bold">
                      الفائز: {fmtIQD(rules.winnerPayout)}
                    </span>
                  </div>
                </div>
                <div className="space-y-2">
                  <button
                    type="button"
                    disabled={busyAction}
                    onClick={() => void handleJoinSearch('xo_duel')}
                    className="w-full bg-sky-600 hover:bg-sky-500 text-white font-black text-sm px-5 py-3 rounded-xl inline-flex items-center justify-center gap-2 transition-colors disabled:opacity-70"
                  >
                    {busyAction && selectedGame === 'xo_duel' ? (
                      <Loader2 className="w-4 h-4 animate-spin" />
                    ) : (
                      <Swords className="w-4 h-4" />
                    )}
                    <span>ابحث والعب — إكس أو ({fmtIQD(rules.betAmount)})</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      sfx.click();
                      setInviteModalGame('xo_duel');
                    }}
                    className="w-full bg-emerald-600/20 hover:bg-emerald-600/35 border border-emerald-400/45 text-emerald-100 font-black text-xs px-4 py-2.5 rounded-xl inline-flex items-center justify-center gap-1.5 transition-colors"
                  >
                    <Users className="w-4 h-4" />
                    <span>لعب مع صديق</span>
                  </button>
                </div>
              </div>
            </article>
          </div>

          {/* Compact Fairness & Matchmaking Strip */}
          <div className="studio-frame rounded-2xl p-5 grid grid-cols-1 md:grid-cols-3 gap-4 text-xs">
            <div className="space-y-1">
              <div className="font-black text-white inline-flex items-center gap-1.5">
                <Search className="w-3.5 h-3.5 text-sky-400" />
                <span>خوارزمية المطابقة</span>
              </div>
              <p className="text-slate-300 leading-relaxed">
                تربط كل حساب نشط بخصم قريب بالتصنيف (±120 ثم ±300 ثم أي خصم نشط في نفس اللعبة).
              </p>
            </div>
            <div className="space-y-1">
              <div className="font-black text-white inline-flex items-center gap-1.5">
                <ShieldCheck className="w-3.5 h-3.5 text-emerald-400" />
                <span>تحكيم على الخادم</span>
              </div>
              <p className="text-slate-300 leading-relaxed">
                رمي النرد والحركات وحساب الجائزة تتم بالكامل على الخادم مع منع الصرف المزدوج.
              </p>
            </div>
            <div className="space-y-1">
              <div className="font-black text-white inline-flex items-center gap-1.5">
                <CheckCircle2 className="w-3.5 h-3.5 text-amber-300" />
                <span>التعادل والانسحاب</span>
              </div>
              <p className="text-slate-300 leading-relaxed">
                التعادل أو الإلغاء يرجع 500 د.ع كاملة بدون عمولة. الانسحاب أو انتهاء الوقت يمنح الفوز
                للخصم.
              </p>
            </div>
          </div>

          {/* Admin-only Commission Ledger */}
          {isAdmin && (
            <div className="studio-frame rounded-2xl p-4 flex items-center justify-between gap-4 flex-wrap border border-amber-400/30">
              <div className="flex items-center gap-2 text-xs font-black text-amber-300">
                <Trophy className="w-4 h-4" />
                <span>سجل عمولات الأونلاين للمدير (25%)</span>
              </div>
              <div
                className="flex items-center gap-5 text-xs font-mono tabular-nums flex-wrap"
                dir="ltr"
              >
                <span className="text-slate-300">
                  Volume:{' '}
                  <strong className="text-white">{fmtIQD(snapshot?.totalVolumeIQD ?? 0)}</strong>
                </span>
                <span className="text-amber-300 font-black">
                  Commission: {fmtIQD(snapshot?.totalCommissionIQD ?? 0)}
                </span>
                <span className="text-emerald-400">
                  Active Rooms: {snapshot?.activeMatchesCount ?? 0}
                </span>
              </div>
            </div>
          )}
        </div>
      )}

      {/* Play With Friend Modal */}
      {inviteModalGame && (
        <PlayWithFriendModal
          gameId={inviteModalGame}
          betAmount={rules.betAmount}
          social={social}
          busy={socialBusy}
          onClose={() => setInviteModalGame(null)}
          onInviteFriend={handleSendGameInvite}
          onCancelInvite={(invId) => handleRespondGameInvite(invId, 'decline')}
          onSearchCode={handleSearchFriendCode}
          onSendRequest={handleSendFriendReq}
        />
      )}
    </section>
  );
}
