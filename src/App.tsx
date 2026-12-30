import { useCallback, useEffect, useRef, useState } from 'react';
import {
  ArrowDownToLine,
  ArrowRight,
  CalendarClock,
  FlaskConical,
  Gamepad2,
  History,
  LogOut,
  Menu,
  Plus,
  RefreshCw,
  RotateCcw,
  SlidersHorizontal,
  Swords,
  TrendingUp,
  Trophy,
  User,
  Volume2,
  VolumeX,
} from 'lucide-react';
import type {
  GameCategory,
  GameId,
  GameMeta,
  InstallmentPlan,
  MatchBet,
  MatchItem,
  NavSection,
  PaymentRequest,
  PlatformSettings,
  Referral,
  SessionRecord,
  SettledTicket,
  ToastMessage,
  Transaction,
  UserAccount,
} from './types';
import {
  ensureAdminAccount,
  fmtIQD,
  getWallet,
  idbGet,
  idbGetAll,
  idbPut,
  isAdminAccount,
  loadPlatformSettings,
  openDB,
  recordTx,
  savePlatformSettings,
  setWalletBalance,
  sfx,
  smartAutoSaveUser,
  smartRestoreUserIfNeeded,
} from './lib/db';
import { testConnection } from './lib/firebase';
import {
  adjustCloudBalanceAtomic,
  deleteCloudMatch,
  loadCloudMatches,
  loadCloudPaymentRequestsForPhone,
  loadCloudSettings,
  saveCloudMatch,
  saveCloudSettings,
  subscribeCloudAccount,
  subscribeCloudMatchBetsForPhone,
  subscribeCloudMatches,
  subscribeCloudPaymentRequestsForPhone,
  subscribeCloudSettings,
} from './lib/cloudSync';
import { loadLocalMatches, saveLocalMatches } from './lib/matches';
import { DEMO_START_BALANCE, resetDemoAiStats } from './lib/demoAi';
import { AuthGate } from './components/AuthGate';
import {
  DepositModal,
  HistoryModal,
  ReferralModal,
  WithdrawModal,
} from './components/Modals';
import { MatchesView } from './components/MatchesView';
import { InstallmentsView } from './components/InstallmentsView';
import { TradingView } from './components/TradingView';
import { OnlineGamesView } from './components/OnlineGamesView';
import { InstallAppButton } from './components/InstallAppButton';
import { AdminPanel } from './components/AdminPanel';
import { PlayerAvatar } from './components/PlayerAvatar';
import { fetchProfileAvatar, getCachedAvatar } from './lib/avatar';
import { CrashGame } from './components/games/CrashGame';
import { RouletteGame } from './components/games/RouletteGame';
import { BlackjackGame } from './components/games/BlackjackGame';
import { MinesGame } from './components/games/MinesGame';
import { DiceGame } from './components/games/DiceGame';
import { SlotsGame } from './components/games/SlotsGame';
import { BaccaratGame } from './components/games/BaccaratGame';
import { HiloGame } from './components/games/HiloGame';

const GAMES: GameMeta[] = [
  {
    id: 'crash',
    title: 'Crash IQD',
    subtitle: 'طائرة المضاعفات المباشرة',
    maxWin: '30x+',
    featuredTag: 'الأكثر لعباً',
    categories: ['demo', 'fav'],
    image: '/src/assets/images/game_crash_jet_1798458977243.jpg',
  },
  {
    id: 'roulette',
    title: 'الروليت',
    subtitle: 'عجلة الروليت الأوروبية 0-36',
    maxWin: '35x',
    featuredTag: 'مباشر',
    categories: ['fav', 'demo'],
    image: '/src/assets/images/game_roulette_wheel_1798458976983.jpg',
  },
  {
    id: 'blackjack',
    title: 'ورق 21',
    subtitle: 'طاولة بلاك جاك واقعية',
    maxWin: '3:2',
    featuredTag: 'ورق',
    categories: ['cards', 'fav', 'demo'],
    image: '/src/assets/images/game_blackjack_cards_1798458977375.jpg',
  },
  {
    id: 'mines',
    title: 'الألغام',
    subtitle: 'شبكة 5×5 · اسحب ربحك أو خاطر بالمضاعف القادم',
    maxWin: '24x+',
    featuredTag: 'شائع',
    categories: ['fav', 'demo'],
    image: '/src/assets/images/game_mines_gems_1798458977111.jpg',
  },
  {
    id: 'dice',
    title: 'النرد',
    subtitle: 'نردان ومراهنات المجموع',
    maxWin: '18x',
    featuredTag: 'كلاسيك',
    categories: ['demo'],
    image: '/src/assets/images/game_dice_gold_1798458977518.jpg',
  },
  {
    id: 'slots',
    title: 'السلوتس',
    subtitle: 'بكرات كلاسيكية ثلاثية',
    maxWin: '25x',
    featuredTag: 'سلوتات',
    categories: ['slots', 'demo'],
    image: '/src/assets/images/game_slots_coins_1798458977933.jpg',
  },
  {
    id: 'baccarat',
    title: 'الباكارات',
    subtitle: 'طاولة اللاعب والمصرف VIP',
    maxWin: '8x',
    featuredTag: 'VIP',
    categories: ['cards', 'demo'],
  },
  {
    id: 'hilo',
    title: 'أعلى / أدنى',
    subtitle: 'سلسلة توقع الأوراق المتتالية',
    maxWin: 'سلسلة',
    featuredTag: 'ورق',
    categories: ['cards', 'demo'],
  },
];

const CATEGORIES: { id: GameCategory; label: string }[] = [
  { id: 'all', label: 'جميع الألعاب' },
  { id: 'fav', label: 'المفضلة' },
  { id: 'demo', label: 'الوضع التجريبي' },
  { id: 'slots', label: 'سلوتات' },
  { id: 'cards', label: 'ألعاب الورق' },
];

function FallbackCardArt({ gameId }: { gameId: GameId }) {
  if (gameId === 'baccarat') {
    return (
      <div className="w-full h-full bg-gradient-to-br from-[#0c3a4c] via-[#0b1e36] to-[#0a2f2a] flex items-center justify-center relative overflow-hidden">
        <div className="flex items-center -space-x-3 space-x-reverse">
          <div className="w-12 h-[70px] rounded-lg bg-white text-slate-900 shadow-xl flex flex-col justify-between p-1.5 font-black text-xs -rotate-12">
            <span>9</span>
            <span className="text-center text-lg leading-none">♠</span>
          </div>
          <div className="w-12 h-[70px] rounded-lg bg-white text-rose-600 shadow-xl flex flex-col justify-between p-1.5 font-black text-xs rotate-6 border border-amber-300/60">
            <span>K</span>
            <span className="text-center text-lg leading-none">♥</span>
          </div>
        </div>
      </div>
    );
  }
  if (gameId === 'hilo') {
    return (
      <div className="w-full h-full bg-gradient-to-br from-[#3b210e] via-[#13294b] to-[#0b1e36] flex items-center justify-center relative overflow-hidden">
        <div className="flex items-center gap-3">
          <div className="w-12 h-[70px] rounded-lg bg-white text-emerald-700 shadow-xl flex flex-col items-center justify-center font-black">
            <span className="text-lg leading-none">A</span>
            <span className="text-xs mt-0.5">▲</span>
          </div>
          <div className="w-12 h-[70px] rounded-lg bg-slate-100 text-rose-600 shadow-xl flex flex-col items-center justify-center font-black">
            <span className="text-lg leading-none">2</span>
            <span className="text-xs mt-0.5">▼</span>
          </div>
        </div>
      </div>
    );
  }
  const palette: Record<GameId, { bg: string; label: string }> = {
    crash: { bg: 'from-[#1a3358] via-[#0e1f38] to-[#3b1b12]', label: 'CRASH' },
    roulette: { bg: 'from-[#0d3b2e] via-[#0b1e36] to-[#3d111a]', label: 'ROULETTE' },
    blackjack: { bg: 'from-[#0a3c30] via-[#0b1e36] to-[#1e1b0e]', label: '21' },
    mines: { bg: 'from-[#102c4d] via-[#0b1e36] to-[#0b3b36]', label: 'MINES' },
    dice: { bg: 'from-[#2e1a1b] via-[#0b1e36] to-[#0f342c]', label: 'DICE' },
    slots: { bg: 'from-[#3a250b] via-[#0b1e36] to-[#28153d]', label: 'SLOTS' },
    baccarat: { bg: 'from-[#0c3a4c] via-[#0b1e36] to-[#0a2f2a]', label: 'BACCARAT' },
    hilo: { bg: 'from-[#3b210e] via-[#13294b] to-[#0b1e36]', label: 'HI-LO' },
  };
  const info = palette[gameId];
  return (
    <div
      className={`w-full h-full bg-gradient-to-br ${info.bg} flex flex-col items-center justify-center gap-2`}
    >
      <Gamepad2 className="w-9 h-9 text-amber-300/85" />
      <span dir="ltr" className="text-xs font-black tracking-widest text-slate-200/85">
        {info.label}
      </span>
    </div>
  );
}

export default function App() {
  const [ready, setReady] = useState(false);
  const [account, setAccount] = useState<UserAccount | null>(null);
  const [userAvatar, setUserAvatar] = useState('');
  const [balance, setBalance] = useState(0);
  const balanceRef = useRef(0);
  const lastLocalBalanceWriteRef = useRef(0);
  const pendingBalanceOpsRef = useRef(0);
  const balanceQueueRef = useRef<Promise<unknown>>(Promise.resolve());
  const [refCount, setRefCount] = useState(0);
  const [refEarnings, setRefEarnings] = useState(0);
  const [refList, setRefList] = useState<Referral[]>([]);
  const [plans, setPlans] = useState<InstallmentPlan[]>([]);
  const [transactions, setTransactions] = useState<Transaction[]>([]);
  const [paymentRequests, setPaymentRequests] = useState<PaymentRequest[]>([]);
  const [matches, setMatches] = useState<MatchItem[]>(() => loadLocalMatches());
  const [matchBets, setMatchBets] = useState<MatchBet[]>([]);
  const [savedTickets, setSavedTickets] = useState<SettledTicket[]>([]);

  const [section, setSection] = useState<NavSection>('lobby');
  const [category, setCategory] = useState<GameCategory>('all');
  const [activeGame, setActiveGame] = useState<GameId | null>(null);
  const [demoMode, setDemoMode] = useState(false);
  const [demoBalance, setDemoBalance] = useState(DEMO_START_BALANCE);
  const demoBalanceRef = useRef(demoBalance);
  demoBalanceRef.current = demoBalance;
  const [muted, setMuted] = useState(false);
  const [imgErrors, setImgErrors] = useState<Record<string, boolean>>({});
  const [settings, setSettings] = useState<PlatformSettings>(() => loadPlatformSettings());
  const [updateRequired, setUpdateRequired] = useState<'none' | 'build' | 'admin'>('none');
  const [reloadingApp, setReloadingApp] = useState(false);
  const initialAppVersionRef = useRef<number | null>(null);

  // Modals
  const [depositOpen, setDepositOpen] = useState(false);
  const [withdrawOpen, setWithdrawOpen] = useState(false);
  const [referralOpen, setReferralOpen] = useState(false);
  const [historyOpen, setHistoryOpen] = useState(false);

  // Toasts
  const [toasts, setToasts] = useState<ToastMessage[]>([]);

  const addToast = useCallback((text: string, type: 'info' | 'success' | 'error' = 'info') => {
    const id = `${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    setToasts((prev) => [...prev, { id, text, type }]);
    window.setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 3000);
  }, []);

  const refreshPaymentRequests = useCallback(async (phone: string) => {
    const cloudReqs = await loadCloudPaymentRequestsForPhone(phone);
    for (const r of cloudReqs) {
      await idbPut<PaymentRequest>('payment_requests', r);
    }
    const localReqs = await idbGetAll<PaymentRequest>('payment_requests');
    setPaymentRequests(
      localReqs
        .filter((r) => r.phone === phone)
        .sort((a, b) => b.createdAt - a.createdAt)
    );
  }, []);

  const refreshAccountData = useCallback(async (phone: string) => {
    const [acc, wallet, allPlans, allTx, allRefs] = await Promise.all([
      idbGet<UserAccount>('users', phone),
      getWallet(phone),
      idbGetAll<InstallmentPlan>('installments'),
      idbGetAll<Transaction>('transactions'),
      idbGetAll<Referral>('referrals'),
    ]);
    if (!acc) return;
    setAccount(acc);
    if (
      pendingBalanceOpsRef.current === 0 &&
      Date.now() - lastLocalBalanceWriteRef.current > 3000
    ) {
      balanceRef.current = wallet.balance;
      setBalance(wallet.balance);
    }
    setPlans(
      allPlans.filter((p) => p.phone === phone).sort((a, b) => b.createdAt - a.createdAt)
    );
    setTransactions(
      allTx.filter((t) => t.phone === phone).sort((a, b) => b.createdAt - a.createdAt)
    );
    const mineRefs = allRefs
      .filter((r) => r.inviterCode === acc.refCode)
      .sort((a, b) => b.createdAt - a.createdAt);
    setRefList(mineRefs);
    setRefCount(mineRefs.length);
    setRefEarnings(mineRefs.reduce((sum, r) => sum + (Number(r.commissionEarned) || 0), 0));
    void refreshPaymentRequests(phone);
    try {
      const rawTickets = localStorage.getItem(`IraqBet_Tickets_${phone}`);
      if (rawTickets) {
        const parsed = JSON.parse(rawTickets) as SettledTicket[];
        if (Array.isArray(parsed)) setSavedTickets(parsed);
      }
    } catch {
      // Ignore storage read errors
    }
  }, [refreshPaymentRequests]);

  useEffect(() => {
    let mounted = true;
    void testConnection();
    (async () => {
      try {
        await openDB();
        await ensureAdminAccount();
        const [cloudMatches, cloudSettings] = await Promise.all([
          loadCloudMatches(),
          loadCloudSettings(),
        ]);
        if (mounted && cloudMatches && cloudMatches.length > 0) {
          setMatches(saveLocalMatches(cloudMatches));
        }
        if (mounted && cloudSettings) {
          savePlatformSettings(cloudSettings);
          setSettings(cloudSettings);
        }
        const sess = await idbGet<SessionRecord>('sessions', 'current');
        if (sess?.phone) {
          const restored = await smartRestoreUserIfNeeded(sess.phone, null);
          if (restored && mounted) {
            await refreshAccountData(restored.phone);
          }
        }
      } catch {
        addToast('تعذر تهيئة التخزين المحلي', 'error');
      } finally {
        if (mounted) setReady(true);
      }
    })();
    return () => {
      mounted = false;
    };
  }, [addToast, refreshAccountData]);

  // Real-time global server listeners: settings & matches sync live across all devices/countries
  useEffect(() => {
    const unsubSettings = subscribeCloudSettings((liveSettings) => {
      const liveVer = Math.max(1, Math.floor(Number(liveSettings.appVersion) || 1));
      if (initialAppVersionRef.current === null) {
        initialAppVersionRef.current = liveVer;
      } else if (liveVer > initialAppVersionRef.current) {
        setUpdateRequired((prev) => (prev === 'build' ? 'build' : 'admin'));
      }
      savePlatformSettings(liveSettings);
      setSettings(liveSettings);
    });
    const unsubMatches = subscribeCloudMatches((liveMatches) => {
      setMatches(saveLocalMatches(liveMatches));
    });
    return () => {
      unsubSettings();
      unsubMatches();
    };
  }, []);

  // Poll /api/version so any newly published build stops play and prompts players to refresh on the same URL
  useEffect(() => {
    const currentBuildId = typeof __APP_BUILD_ID__ !== 'undefined' ? __APP_BUILD_ID__ : '';
    if (!currentBuildId) return;
    let cancelled = false;
    const checkVersion = async () => {
      try {
        const res = await fetch(`/api/version?t=${Date.now()}`, {
          cache: 'no-store',
        });
        if (!res.ok) return;
        const data = (await res.json()) as { ok?: boolean; buildId?: string };
        if (!cancelled && data?.buildId && String(data.buildId) !== currentBuildId) {
          setUpdateRequired('build');
        }
      } catch {
        // Ignore transient offline errors
      }
    };
    const timer = window.setInterval(() => {
      void checkVersion();
    }, 15000);
    const onFocusOrVisible = () => {
      if (document.visibilityState === 'visible') {
        void checkVersion();
      }
    };
    document.addEventListener('visibilitychange', onFocusOrVisible);
    window.addEventListener('focus', onFocusOrVisible);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', onFocusOrVisible);
      window.removeEventListener('focus', onFocusOrVisible);
    };
  }, []);

  const handleHardRefresh = useCallback(async () => {
    if (reloadingApp) return;
    setReloadingApp(true);
    try {
      if ('caches' in window) {
        const keys = await window.caches.keys();
        await Promise.all(keys.map((k) => window.caches.delete(k)));
      }
      if ('serviceWorker' in navigator) {
        const regs = await navigator.serviceWorker.getRegistrations();
        await Promise.all(regs.map((r) => r.unregister()));
      }
    } catch {
      // Proceed with reload even if cache/SW cleanup is restricted
    }
    window.location.reload();
  }, [reloadingApp]);

  // Real-time unified account listener: admin deductions, bans, approvals reflect INSTANTLY
  const activePhone = account?.phone || '';

  useEffect(() => {
    if (!activePhone) {
      setUserAvatar('');
      return;
    }
    let cancelled = false;
    setUserAvatar(getCachedAvatar(activePhone));
    void fetchProfileAvatar(activePhone).then((remote) => {
      if (!cancelled) setUserAvatar(remote);
    });
    return () => {
      cancelled = true;
    };
  }, [activePhone]);

  useEffect(() => {
    if (!activePhone) return;
    let firstSnap = true;
    const unsubAccount = subscribeCloudAccount(activePhone, (live) => {
      if (!live) {
        if (!firstSnap && activePhone !== '1234') {
          void idbPut<SessionRecord>('sessions', { id: 'current', phone: null, updatedAt: Date.now() });
          setAccount(null);
          setActiveGame(null);
          setSection('lobby');
          addToast('تم حذف هذا الحساب من الخادم', 'error');
        }
        firstSnap = false;
        return;
      }

      if (live.account.banned && live.account.role !== 'admin') {
        void idbPut<UserAccount>('users', live.account);
        void idbPut<SessionRecord>('sessions', { id: 'current', phone: null, updatedAt: Date.now() });
        setAccount(null);
        setActiveGame(null);
        setSection('lobby');
        addToast('تم إيقاف هذا الحساب من قبل الإدارة', 'error');
        firstSnap = false;
        return;
      }

      const prevBalance = balanceRef.current;
      const nextBalance = live.balance;

      // Never overwrite an optimistic in-flight bet/payout with a stale pre-commit snapshot
      if (pendingBalanceOpsRef.current === 0) {
        const isExternalChange =
          !firstSnap &&
          nextBalance !== prevBalance &&
          Date.now() - lastLocalBalanceWriteRef.current > 3500;

        balanceRef.current = nextBalance;
        setBalance(nextBalance);
        void idbPut('wallets', { id: live.account.phone, balance: nextBalance });

        if (isExternalChange) {
          const diff = nextBalance - prevBalance;
          addToast(
            diff < 0
              ? `تم خصم ${fmtIQD(Math.abs(diff))} من رصيدك · الرصيد الحالي ${fmtIQD(nextBalance)}`
              : `تمت إضافة ${fmtIQD(diff)} إلى رصيدك · الرصيد الحالي ${fmtIQD(nextBalance)}`,
            diff < 0 ? 'info' : 'success'
          );
        }
      }

      setAccount((prev) =>
        prev &&
        prev.phone === live.account.phone &&
        prev.updatedAt === live.account.updatedAt &&
        prev.banned === live.account.banned &&
        prev.name === live.account.name
          ? prev
          : live.account
      );

      // Update local user cache directly (never write back to Firestore here to avoid loops)
      void idbPut<UserAccount>('users', live.account);
      firstSnap = false;
    });

    const unsubReqs = subscribeCloudPaymentRequestsForPhone(activePhone, (liveReqs) => {
      setPaymentRequests(liveReqs);
      for (const r of liveReqs) {
        void idbPut<PaymentRequest>('payment_requests', r);
      }
    });

    const prevBetStatuses = new Map<string, MatchBet['status']>();
    let firstBetSnap = true;
    const unsubBets = subscribeCloudMatchBetsForPhone(activePhone, (liveBets) => {
      setMatchBets(liveBets);
      if (!firstBetSnap) {
        for (const b of liveBets) {
          const prev = prevBetStatuses.get(b.id);
          if (prev === 'pending' && b.status !== 'pending') {
            if (b.status === 'won') {
              sfx.win();
              addToast(`مبروك! فزت بتذكرة الرهان ${b.id} (+${fmtIQD(b.payout)})`, 'success');
            } else if (b.status === 'lost') {
              sfx.lose();
              addToast(`انتهت تذكرة الرهان ${b.id} بالخسارة`, 'info');
            } else if (b.status === 'refunded') {
              addToast(`تم إرجاع مبلغ تذكرة الرهان ${b.id} (${fmtIQD(b.payout)})`, 'info');
            }
          }
        }
      }
      prevBetStatuses.clear();
      for (const b of liveBets) prevBetStatuses.set(b.id, b.status);
      firstBetSnap = false;
    });

    const id = window.setInterval(() => {
      void smartAutoSaveUser(activePhone);
    }, 20000);

    return () => {
      unsubAccount();
      unsubReqs();
      unsubBets();
      window.clearInterval(id);
    };
  }, [activePhone, addToast]);

  useEffect(() => {
    if (!account) {
      setDemoBalance(DEMO_START_BALANCE);
      demoBalanceRef.current = DEMO_START_BALANCE;
      return;
    }
    try {
      const raw = localStorage.getItem(`IraqBet_DemoBalance_${account.phone}`);
      const parsed = raw !== null ? Number(raw) : NaN;
      const initial = Number.isFinite(parsed) && parsed >= 0 ? Math.floor(parsed) : DEMO_START_BALANCE;
      setDemoBalance(initial);
      demoBalanceRef.current = initial;
    } catch {
      setDemoBalance(DEMO_START_BALANCE);
      demoBalanceRef.current = DEMO_START_BALANCE;
    }
  }, [account]);

  useEffect(() => {
    if (!account) return;
    try {
      localStorage.setItem(`IraqBet_DemoBalance_${account.phone}`, String(demoBalance));
    } catch {
      // Ignore storage quota errors
    }
  }, [account, demoBalance]);

  const handleAuthenticated = async (acc: UserAccount) => {
    await refreshAccountData(acc.phone);
    setDemoMode(false);
    setSection(isAdminAccount(acc) ? 'admin' : 'lobby');
    setActiveGame(null);
  };

  const handleLogout = async () => {
    sfx.click();
    await idbPut<SessionRecord>('sessions', { id: 'current', phone: null, updatedAt: Date.now() });
    setAccount(null);
    setDemoMode(false);
    setActiveGame(null);
    setSection('lobby');
  };

  const openGame = (gameId: GameId) => {
    if (settings.disabledGames.includes(gameId) && !isAdminAccount(account)) {
      addToast('هذه اللعبة متوقفة حالياً للصيانة', 'info');
      return;
    }
    sfx.click();
    setActiveGame(gameId);
    setSection('game');
  };

  const handleSaveSettings = useCallback((next: PlatformSettings) => {
    savePlatformSettings(next);
    setSettings(next);
    void saveCloudSettings(next);
  }, []);

  const handleSaveMatch = useCallback(async (match: MatchItem) => {
    setMatches((prev) => {
      const next = [...prev.filter((m) => m.id !== match.id), match];
      return saveLocalMatches(next);
    });
    await saveCloudMatch(match);
  }, []);

  const handleDeleteMatch = useCallback(async (matchId: string) => {
    setMatches((prev) => saveLocalMatches(prev.filter((m) => m.id !== matchId)));
    await deleteCloudMatch(matchId);
  }, []);

  const handleReplaceAllMatches = useCallback(async (next: MatchItem[]) => {
    const saved = saveLocalMatches(next);
    setMatches(saved);
    for (const m of saved) {
      await saveCloudMatch(m);
    }
  }, []);

  const navigate = (next: NavSection) => {
    sfx.click();
    if (next === 'admin' && !isAdminAccount(account)) {
      setCategory('all');
      setSection('lobby');
      return;
    }
    if (next === 'lobby') {
      setCategory('all');
    }
    setActiveGame(null);
    setSection(next);
  };

  const handleToggleMute = () => {
    const next = !muted;
    setMuted(next);
    sfx.muted = next;
  };

  // Shared game balance handlers (instant optimistic UI + serialized atomic Firestore queue)
  const enqueueBalanceOp = useCallback(<T,>(task: () => Promise<T>): Promise<T> => {
    const run = balanceQueueRef.current.then(task, task);
    balanceQueueRef.current = run.catch(() => {});
    return run;
  }, []);

  const onDeduct = useCallback(
    async (amount: number): Promise<boolean> => {
      if (!account) return false;
      const cleanAmt = Math.max(0, Math.floor(Number(amount) || 0));
      if (cleanAmt === 0) return true;
      if (balanceRef.current < cleanAmt) {
        return false;
      }

      // Instant optimistic deduction so the player sees balance update with zero delay
      const prevOptimistic = balanceRef.current;
      const optimisticNext = Math.max(0, prevOptimistic - cleanAmt);
      balanceRef.current = optimisticNext;
      setBalance(optimisticNext);
      lastLocalBalanceWriteRef.current = Date.now();
      pendingBalanceOpsRef.current += 1;

      const phone = account.phone;
      return enqueueBalanceOp(async () => {
        try {
          const cloudRes = await adjustCloudBalanceAtomic(phone, -cleanAmt, {
            requireSufficient: true,
          });
          if (cloudRes.ok) {
            if (pendingBalanceOpsRef.current === 1) {
              balanceRef.current = cloudRes.balance;
              setBalance(cloudRes.balance);
            }
            void idbPut('wallets', { id: phone, balance: cloudRes.balance });
            return true;
          }
          if (cloudRes.reason === 'insufficient_funds') {
            balanceRef.current = cloudRes.balance;
            setBalance(cloudRes.balance);
            void idbPut('wallets', { id: phone, balance: cloudRes.balance });
            return false;
          }
          // Account not provisioned or hard offline fallback
          const w = await getWallet(phone);
          if (cloudRes.reason === 'not_found' && w.balance >= cleanAmt) {
            const next = w.balance - cleanAmt;
            await setWalletBalance(phone, next);
            balanceRef.current = next;
            setBalance(next);
            return true;
          }
          // Network error: restore only this failed deduction so concurrent wins/losses stay exact
          balanceRef.current = Math.max(0, balanceRef.current + cleanAmt);
          setBalance(balanceRef.current);
          return false;
        } finally {
          pendingBalanceOpsRef.current = Math.max(0, pendingBalanceOpsRef.current - 1);
          lastLocalBalanceWriteRef.current = Date.now();
        }
      });
    },
    [account, enqueueBalanceOp]
  );

  const onSettleWin = useCallback(
    async (payout: number, netDelta: number, note: string): Promise<void> => {
      if (!account) return;
      const cleanPayout = Math.max(0, Math.floor(Number(payout) || 0));
      const phone = account.phone;

      if (cleanPayout > 0) {
        // Instant optimistic credit so winnings appear immediately
        const optimisticNext = balanceRef.current + cleanPayout;
        balanceRef.current = optimisticNext;
        setBalance(optimisticNext);
        lastLocalBalanceWriteRef.current = Date.now();
        pendingBalanceOpsRef.current += 1;

        await enqueueBalanceOp(async () => {
          try {
            const cloudRes = await adjustCloudBalanceAtomic(phone, cleanPayout);
            if (cloudRes.ok) {
              if (pendingBalanceOpsRef.current === 1) {
                balanceRef.current = cloudRes.balance;
                setBalance(cloudRes.balance);
              }
              void idbPut('wallets', { id: phone, balance: cloudRes.balance });
            } else if (cloudRes.reason === 'not_found') {
              const w = await getWallet(phone);
              const next = w.balance + cleanPayout;
              await setWalletBalance(phone, next);
              balanceRef.current = next;
              setBalance(next);
            }
          } finally {
            pendingBalanceOpsRef.current = Math.max(0, pendingBalanceOpsRef.current - 1);
            lastLocalBalanceWriteRef.current = Date.now();
          }
        });
      }

      const tx = await recordTx(phone, netDelta >= 0 ? 'win' : 'loss', netDelta, note);
      setTransactions((prev) => [tx, ...prev.filter((item) => item.id !== tx.id)].slice(0, 200));
    },
    [account, enqueueBalanceOp]
  );

  const onRecordLoss = useCallback(
    async (bet: number, note: string): Promise<void> => {
      if (!account) return;
      const tx = await recordTx(account.phone, 'loss', -bet, note);
      setTransactions((prev) => [tx, ...prev.filter((item) => item.id !== tx.id)].slice(0, 200));
    },
    [account]
  );

  // Completely isolated Demo Mode balance handlers (never touch real wallet/IndexedDB/Firestore)
  const demoOnDeduct = useCallback(async (amount: number): Promise<boolean> => {
    if (demoBalanceRef.current < amount) return false;
    const next = demoBalanceRef.current - amount;
    demoBalanceRef.current = next;
    setDemoBalance(next);
    return true;
  }, []);

  const demoOnSettleWin = useCallback(async (payout: number): Promise<void> => {
    const next = demoBalanceRef.current + payout;
    demoBalanceRef.current = next;
    setDemoBalance(next);
  }, []);

  const demoOnRecordLoss = useCallback(async (): Promise<void> => {
    // Intentionally no-op: demo losses never touch real balance or transaction history
  }, []);

  const handleEnterDemo = useCallback(() => {
    sfx.click();
    setCategory('demo');
    if (!demoMode) {
      setDemoMode(true);
      addToast(`تم تفعيل الوضع التجريبي برصيد افتراضي ${fmtIQD(demoBalanceRef.current)}`, 'success');
    }
  }, [addToast, demoMode]);

  const handleExitDemo = useCallback(() => {
    sfx.click();
    setDemoMode(false);
    setCategory((prev) => (prev === 'demo' ? 'all' : prev));
    if (section === 'game') {
      setActiveGame(null);
      setSection('lobby');
    }
    addToast('تم الرجوع إلى الرصيد الحقيقي', 'info');
  }, [addToast, section]);

  const handleRefillDemo = useCallback(() => {
    sfx.win();
    resetDemoAiStats();
    demoBalanceRef.current = DEMO_START_BALANCE;
    setDemoBalance(DEMO_START_BALANCE);
    addToast(`تمت إعادة تعبئة الرصيد التجريبي إلى ${fmtIQD(DEMO_START_BALANCE)}`, 'success');
  }, [addToast]);

  const gameBalance = demoMode ? demoBalance : balance;
  const gameOnDeduct = demoMode ? demoOnDeduct : onDeduct;
  const gameOnSettleWin = demoMode ? demoOnSettleWin : onSettleWin;
  const gameOnRecordLoss = demoMode ? demoOnRecordLoss : onRecordLoss;

  const activeGameMeta = GAMES.find((g) => g.id === activeGame) || null;
  const filteredGames =
    category === 'all' ? GAMES : GAMES.filter((g) => g.categories.includes(category));
  const isAdmin = isAdminAccount(account);

  const mustShowUpdateScreen =
    updateRequired === 'build' || (updateRequired === 'admin' && !isAdmin);

  if (!ready) {
    return (
      <div className="min-h-screen bg-[#0b1e36] flex items-center justify-center text-sm text-slate-300 font-bold">
        جارٍ تهيئة عراق بيت وكازينو...
      </div>
    );
  }

  if (mustShowUpdateScreen) {
    return (
      <div className="min-h-screen bg-gradient-to-b from-[#0e294b] to-[#061120] text-slate-50 flex items-center justify-center px-4">
        <div className="surface-panel max-w-md w-full rounded-2xl p-7 text-center space-y-4 border border-amber-400/40 shadow-2xl">
          <div className="w-14 h-14 mx-auto rounded-2xl bg-amber-400/15 border border-amber-400/35 flex items-center justify-center">
            <RefreshCw className={`w-7 h-7 text-amber-300 ${reloadingApp ? 'animate-spin' : ''}`} />
          </div>
          <h1 className="text-xl sm:text-2xl font-black text-amber-300">
            يتوفر تحديث جديد للعبة
          </h1>
          <p className="text-sm text-slate-200 leading-relaxed">
            تم إجراء تعديلات جديدة على اللعبة. يرجى تحديث الصفحة الآن للاستمرار على نفس الرابط.
            حسابك ورصيدك محفوظان بالكامل ولن يتأثرا.
          </p>
          <button
            type="button"
            disabled={reloadingApp}
            onClick={() => void handleHardRefresh()}
            className="w-full crash-orange-btn text-white font-black text-sm py-3 rounded-xl inline-flex items-center justify-center gap-2 disabled:opacity-70"
          >
            <RefreshCw className={`w-4 h-4 ${reloadingApp ? 'animate-spin' : ''}`} />
            <span>{reloadingApp ? 'جارٍ تحديث الصفحة...' : 'تحديث الصفحة الآن'}</span>
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen flex flex-col bg-[#0b1e36] text-slate-50">
      {/* Toasts */}
      <div className="fixed top-4 inset-x-0 z-[100] flex flex-col items-center gap-2 pointer-events-none px-4">
        {toasts.map((t) => (
          <div
            key={t.id}
            className={`animate-toast-in px-4 py-2.5 rounded-xl text-xs font-black shadow-lg ${
              t.type === 'error'
                ? 'bg-rose-600 text-white'
                : t.type === 'success'
                  ? 'bg-emerald-500 text-navy-950'
                  : 'bg-navy-800 text-white border border-sky-400/30'
            }`}
          >
            {t.text}
          </div>
        ))}
      </div>

      {!account ? (
        <AuthGate
          settings={settings}
          onAuthenticated={(acc) => void handleAuthenticated(acc)}
          onToast={addToast}
        />
      ) : settings.maintenanceMode && !isAdmin ? (
        <div className="min-h-screen flex items-center justify-center px-4 bg-gradient-to-b from-[#0e294b] to-[#061120]">
          <div className="surface-panel max-w-md w-full rounded-2xl p-7 text-center space-y-4">
            <h1 className="text-2xl font-black text-amber-300">المنصة قيد الصيانة</h1>
            <p className="text-sm text-slate-300 leading-relaxed">
              نقوم حالياً بتحديث الأنظمة لتحسين التجربة. يرجى العودة بعد قليل.
            </p>
            <button
              type="button"
              onClick={() => void handleLogout()}
              className="px-6 py-2.5 rounded-xl bg-navy-800 hover:bg-navy-700 border border-white/15 text-xs font-bold text-white"
            >
              تسجيل خروج
            </button>
          </div>
        </div>
      ) : (
        <div className="flex-1 flex flex-col pb-20 md:pb-10">
          {/* Top Bar: 3 clean single-line zones */}
          <header className="sticky top-0 z-30 bg-[#0d2440]/95 backdrop-blur-md border-b border-white/10 px-4 md:px-6 h-14 flex items-center">
            <div className="max-w-7xl w-full mx-auto flex items-center justify-between gap-4 md:gap-8">
              {/* Zone 1: Brand wordmark */}
              <button
                type="button"
                onClick={() => navigate('lobby')}
                className="font-black text-lg md:text-xl tracking-wide text-sky-400 whitespace-nowrap shrink-0"
                dir="ltr"
              >
                IRAQ<span className="text-white">BET</span>
              </button>

              {/* Zone 2: Desktop single-line nav links */}
              <nav className="hidden md:flex items-center gap-6 text-sm font-bold text-slate-300">
                <button
                  type="button"
                  onClick={() => navigate('lobby')}
                  className={`whitespace-nowrap shrink-0 py-1 transition-colors border-b-2 ${
                    section === 'lobby' || section === 'game'
                      ? 'text-white border-sky-400'
                      : 'border-transparent hover:text-white'
                  }`}
                >
                  الألعاب
                </button>
                <button
                  type="button"
                  onClick={() => navigate('online')}
                  className={`whitespace-nowrap shrink-0 py-1 transition-colors border-b-2 ${
                    section === 'online'
                      ? 'text-amber-300 border-amber-300'
                      : 'text-amber-200/90 border-transparent hover:text-amber-300'
                  }`}
                >
                  أونلاين
                </button>
                <button
                  type="button"
                  onClick={() => navigate('matches')}
                  className={`whitespace-nowrap shrink-0 py-1 transition-colors border-b-2 ${
                    section === 'matches'
                      ? 'text-white border-sky-400'
                      : 'border-transparent hover:text-white'
                  }`}
                >
                  المباريات
                </button>
                <button
                  type="button"
                  onClick={() => navigate('trading')}
                  className={`whitespace-nowrap shrink-0 py-1 transition-colors border-b-2 ${
                    section === 'trading'
                      ? 'text-emerald-300 border-emerald-400'
                      : 'border-transparent hover:text-white'
                  }`}
                >
                  التداول
                </button>
                <button
                  type="button"
                  onClick={() => navigate('installments')}
                  className={`whitespace-nowrap shrink-0 py-1 transition-colors border-b-2 ${
                    section === 'installments'
                      ? 'text-white border-sky-400'
                      : 'border-transparent hover:text-white'
                  }`}
                >
                  الأقساط
                </button>
                {isAdmin && (
                  <button
                    type="button"
                    onClick={() => navigate('admin')}
                    className={`whitespace-nowrap shrink-0 py-1 transition-colors border-b-2 ${
                      section === 'admin'
                        ? 'text-amber-300 border-amber-300'
                        : 'text-amber-300/80 border-transparent hover:text-amber-300'
                    }`}
                  >
                    الإدارة
                  </button>
                )}
              </nav>

              {/* Zone 3: Wallet / Quick Actions */}
              <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
                {demoMode ? (
                  <button
                    type="button"
                    onClick={() =>
                      addToast('أنت في الوضع التجريبي — هذا الرصيد افتراضي للتجربة فقط', 'info')
                    }
                    className="h-9 bg-amber-500/20 hover:bg-amber-500/30 border border-amber-400/45 rounded-xl px-2.5 sm:px-3 text-xs font-black text-amber-300 font-mono tabular-nums whitespace-nowrap inline-flex items-center gap-1.5"
                    title="رصيد تجريبي افتراضي"
                  >
                    <FlaskConical className="w-3.5 h-3.5 shrink-0" />
                    <span className="font-cairo font-bold text-[11px] hidden sm:inline">تجريبي</span>
                    <span dir="ltr">{fmtIQD(demoBalance)}</span>
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => setWithdrawOpen(true)}
                    className="h-9 bg-[#16365d] hover:bg-[#1e4677] border border-white/15 rounded-xl px-2.5 sm:px-3 text-xs md:text-sm font-black text-white font-mono tabular-nums whitespace-nowrap transition-colors"
                    dir="ltr"
                    title="سحب الأرباح"
                  >
                    {fmtIQD(balance)}
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => {
                    if (demoMode) {
                      addToast('أوقف الوضع التجريبي أولاً لسحب رصيدك الحقيقي', 'info');
                      return;
                    }
                    setWithdrawOpen(true);
                  }}
                  className="h-9 px-2.5 rounded-xl bg-amber-400/15 hover:bg-amber-400/25 border border-amber-400/40 text-amber-300 flex items-center justify-center gap-1 shrink-0 transition-colors text-xs font-black whitespace-nowrap"
                  title={`سحب الأرباح (استقطاع ${settings.withdrawFeePct}%)`}
                  aria-label="سحب الأرباح"
                >
                  <ArrowDownToLine className="w-4 h-4 stroke-[2.2]" />
                  <span className="hidden sm:inline">سحب</span>
                </button>
                <button
                  type="button"
                  onClick={() => setDepositOpen(true)}
                  className="w-9 h-9 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-navy-950 flex items-center justify-center shrink-0 transition-colors"
                  title="إيداع"
                  aria-label="إيداع"
                >
                  <Plus className="w-5 h-5 stroke-[2.5]" />
                </button>
                <button
                  type="button"
                  onClick={() => setReferralOpen(true)}
                  className="w-9 h-9 rounded-full overflow-hidden flex items-center justify-center shrink-0 hover:ring-2 hover:ring-amber-300/60 transition-all"
                  title="الحساب والدعوة"
                  aria-label="الحساب والدعوة"
                >
                  <PlayerAvatar
                    name={account.name}
                    avatar={userAvatar}
                    size="sm"
                    className="w-9 h-9 border-white/20"
                  />
                </button>
              </div>
            </div>
          </header>

          {/* Main Content Container */}
          <main key={section} className="animate-view-enter flex-1 max-w-7xl w-full mx-auto px-4 md:px-6 pt-4 sm:pt-5 space-y-5">
            {settings.announcement.trim() && (
              <div className="rounded-xl bg-amber-400/10 border border-amber-300/25 px-4 py-2.5 text-xs font-bold text-amber-200 text-center">
                {settings.announcement}
              </div>
            )}
            {demoMode && (section === 'lobby' || section === 'game') && (
              <div className="rounded-xl bg-amber-500/12 border border-amber-400/35 px-4 py-2.5 flex items-center justify-between gap-3 flex-wrap">
                <div className="flex items-center gap-2 text-xs font-bold text-amber-200">
                  <FlaskConical className="w-4 h-4 text-amber-300 shrink-0" />
                  <span>الوضع التجريبي</span>
                  <span className="text-amber-200/60 hidden sm:inline" aria-hidden="true">·</span>
                  <span className="text-amber-100/80 hidden sm:inline">رصيد افتراضي منفصل</span>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={handleRefillDemo}
                    className="px-3 py-1.5 rounded-lg bg-amber-400 hover:bg-amber-300 text-navy-950 text-xs font-black inline-flex items-center gap-1 whitespace-nowrap transition-colors"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                    <span>تعبئة 250,000 د.ع</span>
                  </button>
                  <button
                    type="button"
                    onClick={handleExitDemo}
                    className="px-3 py-1.5 rounded-lg bg-navy-950/90 hover:bg-navy-800 border border-amber-300/30 text-amber-100 text-xs font-bold whitespace-nowrap transition-colors"
                  >
                    العودة للحقيقي
                  </button>
                </div>
              </div>
            )}
            {section === 'lobby' && (
              <div className="space-y-5">
                {/* Compact Hero Banner so the game grid fits right above the fold */}
                <div className="studio-frame rounded-2xl overflow-hidden grid grid-cols-1 md:grid-cols-12 items-stretch">
                  <div className="md:col-span-7 p-5 sm:p-6 flex flex-col justify-center gap-3">
                    <div className="text-xs font-bold text-amber-300/90">
                      عراق بيت وكازينو · حفظ سحابي تلقائي
                    </div>
                    <h1 className="text-2xl sm:text-[28px] font-black text-white leading-tight [text-wrap:balance]">
                      اختر لعبتك وابدأ الجولة مباشرة
                    </h1>
                    <p className="text-xs sm:text-sm text-slate-300 max-w-xl leading-relaxed">
                      ثماني ألعاب كازينو تفاعلية، قسم للمباريات الرياضية،
                      وخطط الأقساط الأسبوعية بعائد {settings.weeklyPlanRatePct}%.
                    </p>
                    <div className="flex items-center gap-2 pt-0.5 flex-wrap">
                      <button
                        type="button"
                        onClick={() => openGame('crash')}
                        className="crash-orange-btn text-white font-black text-xs sm:text-sm px-5 py-2.5 rounded-xl whitespace-nowrap"
                      >
                        العب Crash IQD الآن
                      </button>
                      <button
                        type="button"
                        onClick={() => navigate('online')}
                        className="bg-amber-400/18 hover:bg-amber-400/28 border border-amber-400/45 text-amber-300 font-black text-xs sm:text-sm px-4 py-2.5 rounded-xl inline-flex items-center gap-1.5 whitespace-nowrap transition-colors"
                      >
                        <Swords className="w-4 h-4 shrink-0" />
                        <span>أونلاين</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => navigate('matches')}
                        className="bg-navy-950/80 hover:bg-navy-800 border border-white/15 text-slate-100 font-bold text-xs sm:text-sm px-4 py-2.5 rounded-xl whitespace-nowrap transition-colors"
                      >
                        المباريات
                      </button>
                      <button
                        type="button"
                        onClick={() => navigate('trading')}
                        className="bg-navy-950/80 hover:bg-navy-800 border border-emerald-400/30 text-emerald-300 font-bold text-xs sm:text-sm px-4 py-2.5 rounded-xl inline-flex items-center gap-1.5 whitespace-nowrap transition-colors"
                      >
                        <TrendingUp className="w-4 h-4 shrink-0" />
                        <span>التداول</span>
                      </button>
                      <InstallAppButton variant="compact" label="تحميل التطبيق" onToast={addToast} />
                    </div>
                  </div>
                  <div className="md:col-span-5 relative min-h-[150px] md:min-h-[210px] bg-navy-950">
                    {!imgErrors['hero'] ? (
                      <img
                        src="/src/assets/images/game_crash_jet_1798458977243.jpg"
                        alt="Crash IQD"
                        referrerPolicy="no-referrer"
                        onError={() => setImgErrors((prev) => ({ ...prev, hero: true }))}
                        className="w-full h-full object-cover md:absolute md:inset-0"
                      />
                    ) : (
                      <FallbackCardArt gameId="crash" />
                    )}
                    <div className="absolute inset-0 bg-gradient-to-l from-[#0f2947]/85 via-[#0f2947]/20 to-transparent md:block hidden" />
                    <div className="absolute inset-x-0 bottom-0 h-12 bg-gradient-to-t from-[#0b1e36]/80 to-transparent md:hidden" />
                  </div>
                </div>

                {/* Clean Unified Toolbar: Filter Segmented Control + Quiet Account Actions */}
                <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3 pb-3 border-b border-white/10">
                  <div className="flex items-center gap-1 p-1 bg-navy-950/80 border border-white/10 rounded-xl overflow-x-auto no-scrollbar text-xs">
                    {CATEGORIES.map((cat) => {
                      const isDemoBtn = cat.id === 'demo';
                      const isActive = category === cat.id;
                      return (
                        <button
                          key={cat.id}
                          type="button"
                          onClick={() => {
                            if (isDemoBtn) {
                              handleEnterDemo();
                            } else {
                              sfx.click();
                              setCategory(cat.id);
                            }
                          }}
                          className={`px-3.5 py-2 rounded-lg font-bold whitespace-nowrap shrink-0 transition-colors inline-flex items-center gap-1.5 ${
                            isDemoBtn && demoMode
                              ? 'bg-amber-400 text-navy-950'
                              : isActive
                                ? 'bg-sky-400 text-navy-950'
                                : isDemoBtn
                                  ? 'text-amber-300 hover:bg-amber-500/15'
                                  : 'text-slate-300 hover:text-white hover:bg-white/5'
                          }`}
                        >
                          {isDemoBtn && <FlaskConical className="w-3.5 h-3.5 shrink-0" />}
                          <span>{cat.label}</span>
                        </button>
                      );
                    })}
                  </div>

                  <div className="flex items-center justify-between lg:justify-end gap-3 text-xs text-slate-400">
                    <div className="flex items-center gap-2 min-w-0">
                      <span className="font-bold text-slate-200 truncate">{account.name}</span>
                      <span aria-hidden="true">·</span>
                      <span className="font-mono text-emerald-400 shrink-0">{account.refCode}</span>
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        onClick={handleToggleMute}
                        className="w-8 h-8 rounded-lg bg-navy-900 border border-white/10 text-slate-200 hover:border-sky-400/40 flex items-center justify-center transition-colors"
                        title={muted ? 'تشغيل الصوت' : 'كتم الصوت'}
                        aria-label={muted ? 'تشغيل الصوت' : 'كتم الصوت'}
                      >
                        {muted ? <VolumeX className="w-4 h-4" /> : <Volume2 className="w-4 h-4" />}
                      </button>
                      <button
                        type="button"
                        onClick={() => setHistoryOpen(true)}
                        className="h-8 px-2.5 rounded-lg bg-navy-900 border border-white/10 text-slate-200 hover:border-sky-400/40 inline-flex items-center gap-1 whitespace-nowrap transition-colors"
                      >
                        <History className="w-3.5 h-3.5 shrink-0" />
                        <span>السجل</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleLogout()}
                        className="h-8 px-2.5 rounded-lg bg-rose-500/12 border border-rose-400/25 text-rose-200 hover:bg-rose-500/22 inline-flex items-center gap-1 whitespace-nowrap transition-colors"
                      >
                        <LogOut className="w-3.5 h-3.5 shrink-0" />
                        <span>خروج</span>
                      </button>
                    </div>
                  </div>
                </div>

                {/* 8-Game Grid */}
                <section className="space-y-3.5">
                  <div className="flex items-center justify-between gap-2 flex-wrap">
                    <div className="flex items-baseline gap-2.5">
                      <h2 className="text-base sm:text-lg font-black text-white">صالة الألعاب</h2>
                      <span className="text-xs text-slate-400 font-mono tabular-nums">
                        {filteredGames.length} / {GAMES.length}
                      </span>
                    </div>
                    {category !== 'all' && (
                      <button
                        type="button"
                        onClick={() => {
                          sfx.click();
                          setCategory('all');
                        }}
                        className="text-xs font-bold text-sky-300 hover:text-sky-200 bg-sky-500/15 hover:bg-sky-500/25 border border-sky-400/35 px-3 py-1.5 rounded-lg whitespace-nowrap transition-colors"
                      >
                        عرض جميع الألعاب ({GAMES.length})
                      </button>
                    )}
                  </div>

                  <div className="grid grid-cols-2 md:grid-cols-4 gap-3.5 sm:gap-4">
                    {filteredGames.map((game) => {
                      const isDisabled = settings.disabledGames.includes(game.id);
                      return (
                        <button
                          key={game.id}
                          type="button"
                          onClick={() => openGame(game.id)}
                          className={`game-card rounded-xl overflow-hidden text-right flex flex-col focus-visible:outline-2 focus-visible:outline-sky-400 ${
                            isDisabled ? 'opacity-55' : ''
                          }`}
                        >
                          <div className="relative aspect-[4/3] w-full bg-navy-950 overflow-hidden">
                            {game.image && !imgErrors[game.id] ? (
                              <img
                                src={game.image}
                                alt={game.title}
                                referrerPolicy="no-referrer"
                                onError={() =>
                                  setImgErrors((prev) => ({ ...prev, [game.id]: true }))
                                }
                                className="w-full h-full object-cover transition-transform duration-200"
                              />
                            ) : (
                              <FallbackCardArt gameId={game.id} />
                            )}
                            <div className="absolute inset-x-0 bottom-0 h-12 bg-gradient-to-t from-[#0b1e36]/85 to-transparent" />
                            {isDisabled && (
                              <div className="absolute inset-0 bg-navy-950/70 flex items-center justify-center text-xs font-black text-rose-300">
                                متوقفة مؤقتاً
                              </div>
                            )}
                          </div>
                          <div className="p-3 sm:p-3.5 bg-[#122e52] flex flex-col gap-1 flex-1 justify-between">
                            <div className="flex items-center justify-between gap-2">
                              <strong className="text-sm font-black text-white truncate">
                                {game.title}
                              </strong>
                              <span
                                dir="ltr"
                                className="text-[11px] font-mono font-bold text-amber-300 shrink-0 tabular-nums"
                              >
                                {game.maxWin}
                              </span>
                            </div>
                            <div className="text-[11px] text-slate-300/90 truncate">
                              {game.featuredTag} · {game.subtitle}
                            </div>
                          </div>
                        </button>
                      );
                    })}
                  </div>
                </section>
              </div>
            )}

            {section === 'online' && (
              <OnlineGamesView
                phone={account.phone}
                userName={account.name}
                userAvatar={userAvatar}
                userRefCode={account.refCode}
                balance={balance}
                isAdmin={isAdmin}
                onDeduct={onDeduct}
                onSettleWin={onSettleWin}
                onRecordLoss={onRecordLoss}
                onOpenProfile={() => setReferralOpen(true)}
                onBack={() => navigate('lobby')}
                onToast={addToast}
              />
            )}

            {section === 'matches' && (
              <MatchesView
                phone={account.phone}
                userName={account.name}
                matches={matches}
                matchBets={matchBets}
                savedTickets={savedTickets}
                onBack={() => navigate('lobby')}
                onUpdated={() => refreshAccountData(account.phone)}
                onToast={addToast}
              />
            )}

            {section === 'trading' && (
              <TradingView
                phone={account.phone}
                balance={balance}
                onDeduct={onDeduct}
                onSettleWin={onSettleWin}
                onRecordLoss={onRecordLoss}
                onToast={addToast}
              />
            )}

            {section === 'installments' && (
              <InstallmentsView
                phone={account.phone}
                userName={account.name}
                plans={plans}
                ratePct={settings.weeklyPlanRatePct}
                onUpdated={() => refreshAccountData(account.phone)}
                onToast={addToast}
              />
            )}

            {section === 'admin' && isAdmin && (
              <AdminPanel
                settings={settings}
                matches={matches}
                onSaveSettings={handleSaveSettings}
                onSaveMatch={handleSaveMatch}
                onDeleteMatch={handleDeleteMatch}
                onReplaceAllMatches={handleReplaceAllMatches}
                onBack={() => navigate('lobby')}
                onUpdated={() => refreshAccountData(account.phone)}
                onToast={addToast}
              />
            )}

            {section === 'game' && activeGame && activeGameMeta && (
              <section className="space-y-4">
                <div className="studio-frame rounded-2xl px-4 py-3 flex items-center justify-between gap-3 flex-wrap">
                  <div className="flex items-center gap-3 min-w-0">
                    <button
                      type="button"
                      onClick={() => navigate('lobby')}
                      className="h-9 bg-navy-950 hover:bg-navy-800 border border-white/15 text-sky-300 font-black text-xs px-3 rounded-xl inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors"
                    >
                      <ArrowRight className="w-3.5 h-3.5" />
                      <span>رجوع</span>
                    </button>
                    <div className="min-w-0">
                      <h2 className="font-black text-base text-white truncate">
                        {activeGameMeta.title}
                      </h2>
                      <p className="text-[11px] text-slate-300 truncate">
                        {activeGameMeta.subtitle}
                      </p>
                    </div>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    {isAdmin && (
                      <button
                        type="button"
                        onClick={() => navigate('admin')}
                        className="h-9 bg-amber-400/15 hover:bg-amber-400/25 border border-amber-400/45 text-amber-300 font-black text-xs px-3 rounded-xl inline-flex items-center gap-1.5 whitespace-nowrap transition-colors"
                        title="الانتقال إلى لوحة التحكم"
                      >
                        <SlidersHorizontal className="w-3.5 h-3.5" />
                        <span>لوحة التحكم</span>
                      </button>
                    )}
                    <div
                      className={`h-9 px-3.5 rounded-xl font-black text-xs font-mono tabular-nums inline-flex items-center gap-1.5 border whitespace-nowrap ${
                        demoMode
                          ? 'bg-amber-500/15 border-amber-400/40 text-amber-300'
                          : 'bg-navy-950 border-emerald-400/30 text-emerald-400'
                      }`}
                    >
                      {demoMode && <span className="font-cairo font-bold text-[11px]">تجريبي</span>}
                      <span dir="ltr">{fmtIQD(gameBalance)}</span>
                    </div>
                  </div>
                </div>

                {activeGame === 'crash' && (
                  <CrashGame
                    key={demoMode ? 'crash-demo' : 'crash-real'}
                    balance={gameBalance}
                    maxCap={settings.crashMaxCap}
                    rigMode={settings.crashRigMode}
                    demoMode={demoMode}
                    onDeduct={gameOnDeduct}
                    onSettleWin={gameOnSettleWin}
                    onRecordLoss={gameOnRecordLoss}
                    onToast={addToast}
                  />
                )}
                {activeGame === 'roulette' && (
                  <RouletteGame
                    balance={gameBalance}
                    demoMode={demoMode}
                    onDeduct={gameOnDeduct}
                    onSettleWin={gameOnSettleWin}
                    onRecordLoss={gameOnRecordLoss}
                    onToast={addToast}
                  />
                )}
                {activeGame === 'blackjack' && (
                  <BlackjackGame
                    balance={gameBalance}
                    demoMode={demoMode}
                    onDeduct={gameOnDeduct}
                    onSettleWin={gameOnSettleWin}
                    onRecordLoss={gameOnRecordLoss}
                    onToast={addToast}
                  />
                )}
                {activeGame === 'mines' && (
                  <MinesGame
                    balance={gameBalance}
                    demoMode={demoMode}
                    onDeduct={gameOnDeduct}
                    onSettleWin={gameOnSettleWin}
                    onRecordLoss={gameOnRecordLoss}
                    onToast={addToast}
                  />
                )}
                {activeGame === 'dice' && (
                  <DiceGame
                    balance={gameBalance}
                    demoMode={demoMode}
                    onDeduct={gameOnDeduct}
                    onSettleWin={gameOnSettleWin}
                    onRecordLoss={gameOnRecordLoss}
                    onToast={addToast}
                  />
                )}
                {activeGame === 'slots' && (
                  <SlotsGame
                    balance={gameBalance}
                    demoMode={demoMode}
                    onDeduct={gameOnDeduct}
                    onSettleWin={gameOnSettleWin}
                    onRecordLoss={gameOnRecordLoss}
                    onToast={addToast}
                  />
                )}
                {activeGame === 'baccarat' && (
                  <BaccaratGame
                    balance={gameBalance}
                    demoMode={demoMode}
                    onDeduct={gameOnDeduct}
                    onSettleWin={gameOnSettleWin}
                    onRecordLoss={gameOnRecordLoss}
                    onToast={addToast}
                  />
                )}
                {activeGame === 'hilo' && (
                  <HiloGame
                    balance={gameBalance}
                    demoMode={demoMode}
                    onDeduct={gameOnDeduct}
                    onSettleWin={gameOnSettleWin}
                    onRecordLoss={gameOnRecordLoss}
                    onToast={addToast}
                  />
                )}
              </section>
            )}
          </main>

          {/* Compact Mobile Bottom Nav */}
          <nav className="md:hidden fixed bottom-0 inset-x-0 z-30 bg-[#102b4d]/95 backdrop-blur border-t border-sky-400/20 px-1.5 py-1.5 text-[10px]">
            <div className="grid grid-cols-6 gap-0.5 text-center font-bold">
              <button
                type="button"
                onClick={() => navigate('matches')}
                className={`py-1.5 rounded-xl flex flex-col items-center gap-0.5 ${
                  section === 'matches' ? 'text-sky-300 bg-white/10' : 'text-slate-300'
                }`}
              >
                <Trophy className="w-4 h-4" />
                <span>الرياضة</span>
              </button>
              <button
                type="button"
                onClick={() => navigate('lobby')}
                className={`py-1.5 rounded-xl flex flex-col items-center gap-0.5 ${
                  section === 'lobby' || section === 'game'
                    ? 'text-sky-300 bg-white/10'
                    : 'text-slate-300'
                }`}
              >
                <Gamepad2 className="w-4 h-4" />
                <span>كازينو</span>
              </button>
              <button
                type="button"
                onClick={() => navigate('online')}
                className={`py-1.5 rounded-xl flex flex-col items-center gap-0.5 ${
                  section === 'online'
                    ? 'text-amber-300 bg-white/10'
                    : 'text-amber-200/85'
                }`}
              >
                <Swords className="w-4 h-4" />
                <span>أونلاين</span>
              </button>
              <button
                type="button"
                onClick={() => navigate('installments')}
                className={`py-1.5 rounded-xl flex flex-col items-center gap-0.5 ${
                  section === 'installments' ? 'text-sky-300 bg-white/10' : 'text-slate-300'
                }`}
              >
                <CalendarClock className="w-4 h-4" />
                <span>الأقساط</span>
              </button>
              <button
                type="button"
                onClick={() => navigate('trading')}
                className={`py-1.5 rounded-xl flex flex-col items-center gap-0.5 ${
                  section === 'trading' ? 'text-emerald-300 bg-white/10' : 'text-emerald-300/80'
                }`}
              >
                <TrendingUp className="w-4 h-4" />
                <span>التداول</span>
              </button>
              <button
                type="button"
                onClick={() => setReferralOpen(true)}
                className="py-1.5 rounded-xl text-slate-300 flex flex-col items-center gap-0.5"
              >
                <Menu className="w-4 h-4" />
                <span>القائمة</span>
              </button>
            </div>
          </nav>

          {/* Modals */}
          {depositOpen && (
            <DepositModal
              phone={account.phone}
              userName={account.name}
              minDeposit={settings.minDeposit}
              referralBonusPct={settings.referralBonusPct}
              onClose={() => setDepositOpen(false)}
              onUpdated={() => refreshAccountData(account.phone)}
              onToast={addToast}
            />
          )}
          {withdrawOpen && (
            <WithdrawModal
              phone={account.phone}
              userName={account.name}
              balance={balance}
              minWithdraw={settings.minWithdraw}
              feePct={settings.withdrawFeePct}
              onClose={() => setWithdrawOpen(false)}
              onUpdated={() => refreshAccountData(account.phone)}
              onToast={addToast}
            />
          )}
          {referralOpen && (
            <ReferralModal
              account={account}
              userAvatar={userAvatar}
              onAvatarChange={setUserAvatar}
              refCount={refCount}
              refEarnings={refEarnings}
              refList={refList}
              bonusPct={settings.referralBonusPct}
              withdrawFeePct={settings.withdrawFeePct}
              onClose={() => setReferralOpen(false)}
              onOpenDeposit={() => setDepositOpen(true)}
              onOpenWithdraw={() => {
                if (demoMode) {
                  addToast('أوقف الوضع التجريبي أولاً لسحب رصيدك الحقيقي', 'info');
                  return;
                }
                setWithdrawOpen(true);
              }}
              onOpenHistory={() => setHistoryOpen(true)}
              onLogout={() => void handleLogout()}
              onToast={addToast}
            />
          )}
          {historyOpen && (
            <HistoryModal
              transactions={transactions}
              paymentRequests={paymentRequests}
              onRefreshRequests={async () => {
                await smartRestoreUserIfNeeded(account.phone, null);
                await refreshAccountData(account.phone);
              }}
              onClose={() => setHistoryOpen(false)}
            />
          )}
        </div>
      )}
    </div>
  );
}
