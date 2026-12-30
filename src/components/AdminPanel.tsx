import { useCallback, useEffect, useState } from 'react';
import {
  ArrowRight,
  Ban,
  CheckCircle2,
  Coins,
  Eye,
  EyeOff,
  Gamepad2,
  Inbox,
  LayoutDashboard,
  Megaphone,
  ReceiptText,
  RefreshCw,
  RotateCcw,
  Save,
  Search,
  Send,
  Settings2,
  Trash2,
  Trophy,
  Users,
} from 'lucide-react';
import type {
  CrashRigMode,
  GameId,
  InstallmentPlan,
  MatchBet,
  MatchItem,
  OtpRequest,
  PaymentRequest,
  PlatformSettings,
  Transaction,
  TransactionType,
  UserAccount,
  Wallet,
} from '../types';
import { AdminMatchesManager } from './AdminMatchesManager';
import { AdminPaymentRequests } from './AdminPaymentRequests';
import {
  ADMIN_PHONE,
  fmtIQD,
  getWallet,
  hashPassword,
  idbDelete,
  idbGet,
  idbGetAll,
  idbPut,
  normalizePhone,
  recordTx,
  setWalletBalance,
  sfx,
} from '../lib/db';
import {
  adjustCloudBalanceAtomic,
  deleteCloudAccount,
  listAllCloudAccounts,
  loadAllCloudInstallments,
  loadCloudOtpRequests,
  loadCloudPaymentRequests,
  markCloudOtpSent,
  pushInstallmentToCloud,
  subscribeCloudAllAccounts,
  subscribeCloudAllMatchBets,
  subscribeCloudOtpRequests,
  subscribeCloudPaymentRequests,
  updateCloudAccountFields,
} from '../lib/cloudSync';
import {
  fetchTelegramDiagnostics,
  resetTelegramConfig,
  saveTelegramConfig,
  sendTelegramAccountInfo,
  sendTelegramTestMessage,
  type TelegramStatusInfo,
} from '../lib/telegram';

interface AdminPanelProps {
  settings: PlatformSettings;
  matches: MatchItem[];
  onSaveSettings: (next: PlatformSettings) => void;
  onSaveMatch: (match: MatchItem) => Promise<void>;
  onDeleteMatch: (matchId: string) => Promise<void>;
  onReplaceAllMatches: (next: MatchItem[]) => Promise<void>;
  onBack: () => void;
  onUpdated: () => Promise<void>;
  onToast: (msg: string, type?: 'info' | 'success' | 'error') => void;
}

type AdminTab = 'overview' | 'requests' | 'matches' | 'users' | 'transactions' | 'games' | 'finance';

const GAME_LABELS: { id: GameId; label: string }[] = [
  { id: 'crash', label: 'Crash IQD (الطائرة المباشرة)' },
  { id: 'roulette', label: 'الروليت الأوروبية' },
  { id: 'blackjack', label: 'ورق 21' },
  { id: 'mines', label: 'الألغام 5×5' },
  { id: 'dice', label: 'النرد' },
  { id: 'slots', label: 'السلوتس' },
  { id: 'baccarat', label: 'الباكارات' },
  { id: 'hilo', label: 'أعلى / أدنى' },
];

const TX_FILTER_LABELS: { id: 'all' | TransactionType; label: string }[] = [
  { id: 'all', label: 'الكل' },
  { id: 'deposit', label: 'إيداع' },
  { id: 'withdraw', label: 'سحب' },
  { id: 'win', label: 'ربح' },
  { id: 'loss', label: 'خسارة' },
  { id: 'installment_lock', label: 'حجز أقساط' },
  { id: 'installment_payout', label: 'صرف أقساط' },
  { id: 'admin_adjust', label: 'تعديل إداري' },
];

export function AdminPanel({
  settings,
  matches,
  onSaveSettings,
  onSaveMatch,
  onDeleteMatch,
  onReplaceAllMatches,
  onBack,
  onUpdated,
  onToast,
}: AdminPanelProps) {
  const [tab, setTab] = useState<AdminTab>('overview');
  const [users, setUsers] = useState<UserAccount[]>([]);
  const [wallets, setWallets] = useState<Wallet[]>([]);
  const [plans, setPlans] = useState<InstallmentPlan[]>([]);
  const [txs, setTxs] = useState<Transaction[]>([]);
  const [paymentRequests, setPaymentRequests] = useState<PaymentRequest[]>([]);
  const [otpRequests, setOtpRequests] = useState<OtpRequest[]>([]);
  const [matchBets, setMatchBets] = useState<MatchBet[]>([]);
  const [tgStatus, setTgStatus] = useState<TelegramStatusInfo | null>(null);
  const [testingTg, setTestingTg] = useState(false);
  const [savingTg, setSavingTg] = useState(false);
  const [resettingTg, setResettingTg] = useState(false);
  const [tgTokenInput, setTgTokenInput] = useState('');
  const [tgChatIdInput, setTgChatIdInput] = useState('');
  const [tgPinInput, setTgPinInput] = useState('');
  const [showTgToken, setShowTgToken] = useState(false);
  const [sendingUserPhone, setSendingUserPhone] = useState<string | null>(null);

  // Draft platform settings
  const [draft, setDraft] = useState<PlatformSettings>(settings);

  // User management
  const [userSearch, setUserSearch] = useState('');
  const [targetPhone, setTargetPhone] = useState('');
  const [adjustAmount, setAdjustAmount] = useState('');
  const [adjustReason, setAdjustReason] = useState('تعديل إداري للرصيد');
  const [confirmDeletePhone, setConfirmDeletePhone] = useState<string | null>(null);

  // Transactions filter
  const [txFilter, setTxFilter] = useState<'all' | TransactionType>('all');
  const [txSearch, setTxSearch] = useState('');

  useEffect(() => {
    setDraft(settings);
  }, [settings]);

  const loadData = useCallback(async () => {
    const [cloudAccounts, cloudReqs, cloudOtps] = await Promise.all([
      listAllCloudAccounts(),
      loadCloudPaymentRequests(),
      loadCloudOtpRequests(),
    ]);
    for (const row of cloudAccounts) {
      await idbPut<UserAccount>('users', row.account);
      await idbPut<Wallet>('wallets', { id: row.account.phone, balance: row.balance });
    }
    for (const req of cloudReqs) {
      await idbPut<PaymentRequest>('payment_requests', req);
    }
    const cloudPlans = await loadAllCloudInstallments(cloudAccounts.map((r) => r.account.phone));
    for (const plan of cloudPlans) {
      await idbPut<InstallmentPlan>('installments', plan);
    }
    const [u, w, p, t, r] = await Promise.all([
      idbGetAll<UserAccount>('users'),
      idbGetAll<Wallet>('wallets'),
      idbGetAll<InstallmentPlan>('installments'),
      idbGetAll<Transaction>('transactions'),
      idbGetAll<PaymentRequest>('payment_requests'),
    ]);
    const mergedPlansMap = new Map<string, InstallmentPlan>();
    for (const localPlan of p) mergedPlansMap.set(localPlan.id, localPlan);
    for (const cloudPlan of cloudPlans) mergedPlansMap.set(cloudPlan.id, cloudPlan);
    const mergedPlans = Array.from(mergedPlansMap.values()).sort(
      (a, b) => b.createdAt - a.createdAt
    );
    setUsers(u.sort((a, b) => b.createdAt - a.createdAt));
    setWallets(w);
    setPlans(mergedPlans);
    setTxs(t.sort((a, b) => b.createdAt - a.createdAt));
    setPaymentRequests(r.sort((a, b) => b.createdAt - a.createdAt));
    setOtpRequests(cloudOtps);
  }, []);

  const handleMarkOtpSent = async (otpId: string) => {
    await markCloudOtpSent(otpId);
    setOtpRequests((prev) =>
      prev.map((o) => (o.id === otpId ? { ...o, status: 'sent' } : o))
    );
  };

  useEffect(() => {
    void loadData();
    void fetchTelegramDiagnostics().then(setTgStatus);

    const unsubAccounts = subscribeCloudAllAccounts((rows) => {
      const nextUsers: UserAccount[] = [];
      const nextWallets: Wallet[] = [];
      for (const row of rows) {
        nextUsers.push(row.account);
        nextWallets.push({ id: row.account.phone, balance: row.balance });
        void idbPut<UserAccount>('users', row.account);
        void idbPut<Wallet>('wallets', { id: row.account.phone, balance: row.balance });
      }
      setUsers(nextUsers.sort((a, b) => b.createdAt - a.createdAt));
      setWallets(nextWallets);
    });

    const unsubReqs = subscribeCloudPaymentRequests((liveReqs) => {
      setPaymentRequests(liveReqs);
      for (const req of liveReqs) {
        void idbPut<PaymentRequest>('payment_requests', req);
      }
    });

    const unsubOtps = subscribeCloudOtpRequests((liveOtps) => {
      setOtpRequests(liveOtps);
    });

    const unsubMatchBets = subscribeCloudAllMatchBets((liveBets) => {
      setMatchBets(liveBets);
    });

    return () => {
      unsubAccounts();
      unsubReqs();
      unsubOtps();
      unsubMatchBets();
    };
  }, [loadData]);

  // Refresh cloud installments whenever admin enters the finance or requests tab
  const accountPhonesKey = users
    .map((u) => u.phone)
    .sort()
    .join(',');
  useEffect(() => {
    if (tab !== 'finance' && tab !== 'requests') return;
    if (!accountPhonesKey) return;
    const phones = accountPhonesKey.split(',').filter(Boolean);
    let cancelled = false;
    void loadAllCloudInstallments(phones).then(async (cloudPlans) => {
      if (cancelled || cloudPlans.length === 0) return;
      for (const plan of cloudPlans) {
        await idbPut<InstallmentPlan>('installments', plan);
      }
      setPlans((prev) => {
        const merged = new Map<string, InstallmentPlan>();
        for (const item of prev) merged.set(item.id, item);
        for (const item of cloudPlans) merged.set(item.id, item);
        return Array.from(merged.values()).sort((a, b) => b.createdAt - a.createdAt);
      });
    });
    return () => {
      cancelled = true;
    };
  }, [tab, accountPhonesKey]);

  const handleTestTelegram = async () => {
    if (testingTg) return;
    sfx.click();
    setTestingTg(true);
    try {
      const diag = await fetchTelegramDiagnostics();
      setTgStatus(diag);
      const res = await sendTelegramTestMessage();
      if (res.delivered) {
        onToast('تم إرسال رسالة الاختبار إلى بوت تليكرام بنجاح', 'success');
      } else if (res.reason === 'not_configured') {
        onToast('أدخل توكن البوت ومعرّف المحادثة (Chat ID) ثم اضغط حفظ وتفعيل', 'error');
      } else {
        onToast(
          `فشل الإرسال إلى تليكرام (${res.detail || res.reason || 'خطأ غير معروف'})`,
          'error'
        );
      }
    } finally {
      setTestingTg(false);
    }
  };

  const mapTgConfigError = (reason?: string, detail?: string): string => {
    switch (reason) {
      case 'invalid_pin_length':
        return 'أدخل رمز حماية لا يقل عن 4 أحرف/أرقام';
      case 'invalid_pin':
        return 'رمز حماية إعدادات البوت غير صحيح';
      case 'invalid_token_format':
        return 'صيغة توكن البوت غير صحيحة (مثال: 123456789:ABCdef...)';
      case 'invalid_chat_id_format':
        return 'صيغة معرّف المحادثة (Chat ID) غير صحيحة (أرقام فقط أو يبدأ بـ -)';
      case 'telegram_token_rejected':
        return `رفضت تليكرام التوكن: ${detail || 'تأكد من نسخه كاملاً'}`;
      case 'rate_limited':
        return 'محاولات كثيرة متتالية، انتظر دقيقة وحاول مجدداً';
      default:
        return detail || 'تعذر حفظ إعدادات البوت على الخادم';
    }
  };

  const handleSaveTelegramConfig = async (e: React.FormEvent) => {
    e.preventDefault();
    if (savingTg) return;
    sfx.click();
    const token = tgTokenInput.trim();
    const chatId = tgChatIdInput.trim();
    const adminPin = tgPinInput.trim();
    if (!token && !tgStatus?.hasValidToken) {
      onToast('أدخل توكن بوت تليكرام أولاً', 'error');
      return;
    }
    if (!chatId && !tgStatus?.hasValidChatId) {
      onToast('أدخل معرّف المحادثة (Chat ID) أولاً', 'error');
      return;
    }
    if (adminPin.length < 4) {
      onToast('أدخل رمز حماية الإعدادات (4 أحرف أو أرقام على الأقل)', 'error');
      return;
    }
    setSavingTg(true);
    try {
      const res = await saveTelegramConfig({ token, chatId, adminPin });
      if (res.ok && res.status) {
        setTgStatus(res.status);
        setTgTokenInput('');
        setTgChatIdInput('');
        setTgPinInput('');
        sfx.win();
        onToast(
          res.verified
            ? `تم التحقق وحفظ إعدادات البوت${res.status.botUsername ? ` (@${res.status.botUsername})` : ''} بنجاح`
            : 'تم حفظ التوكن ومعرّف المحادثة على الخادم بنجاح',
          'success'
        );
      } else {
        onToast(mapTgConfigError(res.reason, res.detail), 'error');
      }
    } finally {
      setSavingTg(false);
    }
  };

  const handleResetTelegramConfig = async () => {
    if (resettingTg) return;
    const adminPin = tgPinInput.trim();
    if (adminPin.length < 4) {
      onToast('أدخل رمز حماية الإعدادات لاستعادة الإعداد الافتراضي', 'error');
      return;
    }
    sfx.click();
    setResettingTg(true);
    try {
      const res = await resetTelegramConfig(adminPin);
      if (res.ok && res.status) {
        setTgStatus(res.status);
        setTgTokenInput('');
        setTgChatIdInput('');
        setTgPinInput('');
        onToast('تمت استعادة إعدادات البوت الافتراضية من الخادم', 'info');
      } else {
        onToast(mapTgConfigError(res.reason, res.detail), 'error');
      }
    } finally {
      setResettingTg(false);
    }
  };

  const handleSendUserTelegram = async (u: UserAccount, bal: number) => {
    if (sendingUserPhone) return;
    sfx.click();
    setSendingUserPhone(u.phone);
    try {
      const res = await sendTelegramAccountInfo({
        name: u.name,
        phone: u.phone,
        refCode: u.refCode,
        referredBy: u.referredBy,
        balance: bal,
        banned: u.banned,
      });
      if (res.delivered) {
        onToast(`تم إرسال بيانات حساب ${u.name} إلى بوت تليكرام`, 'success');
      } else if (res.reason === 'not_configured') {
        onToast('بوت تليكرام غير مهيأ بعد — أضف بيانات البوت في Secrets', 'info');
      } else {
        onToast(
          `تعذر إرسال بيانات الحساب إلى تليكرام (${res.detail || res.reason || 'خطأ'})`,
          'error'
        );
      }
    } finally {
      setSendingUserPhone(null);
    }
  };

  // Derived analytics
  const totalBalance = wallets.reduce((sum, w) => sum + (Number(w.balance) || 0), 0);
  const totalDeposits = txs
    .filter((t) => t.type === 'deposit')
    .reduce((sum, t) => sum + Math.max(0, t.amount), 0);
  const totalWithdrawals = txs
    .filter((t) => t.type === 'withdraw')
    .reduce((sum, t) => sum + Math.abs(t.amount), 0);
  const totalBetsWon = txs
    .filter((t) => t.type === 'win')
    .reduce((sum, t) => sum + Math.max(0, t.amount), 0);
  const totalBetsLost = txs
    .filter((t) => t.type === 'loss')
    .reduce((sum, t) => sum + Math.abs(t.amount), 0);
  const houseProfit = totalBetsLost - totalBetsWon;
  const bannedCount = users.filter((u) => u.banned).length;
  const lockedPlans = plans.filter((p) => p.status === 'locked');
  const pendingReqCount = paymentRequests.filter((r) => r.status === 'pending').length;
  const pendingOtpCount = otpRequests.filter(
    (o) => o.status === 'pending' && o.expiresAt > Date.now()
  ).length;
  const totalPendingInbox = pendingReqCount + pendingOtpCount;

  const filteredUsers = users.filter((u) => {
    const q = userSearch.trim().toLowerCase();
    if (!q) return true;
    return u.phone.toLowerCase().includes(q) || u.name.toLowerCase().includes(q);
  });

  const filteredTxs = txs.filter((t) => {
    if (txFilter !== 'all' && t.type !== txFilter) return false;
    const q = txSearch.trim().toLowerCase();
    if (!q) return true;
    return t.phone.toLowerCase().includes(q) || t.note.toLowerCase().includes(q);
  });

  const applyBalanceDelta = async (phone: string, delta: number, reason: string) => {
    sfx.click();
    const cleanPhone = normalizePhone(phone);
    if (!cleanPhone || !delta) {
      onToast('أدخل رقم الحساب ومبلغ التعديل', 'error');
      return;
    }
    const cloudRes = await adjustCloudBalanceAtomic(cleanPhone, delta);
    let finalBalance = 0;
    if (cloudRes.ok) {
      finalBalance = cloudRes.balance;
      await idbPut<Wallet>('wallets', { id: cleanPhone, balance: finalBalance });
    } else {
      const w = await getWallet(cleanPhone);
      finalBalance = Math.max(0, w.balance + delta);
      await setWalletBalance(cleanPhone, finalBalance);
    }
    await recordTx(cleanPhone, 'admin_adjust', delta, reason || 'تعديل إداري للرصيد');
    await loadData();
    await onUpdated();
    sfx.win();
    onToast(
      `تم ${delta >= 0 ? 'إضافة' : 'خصم'} ${fmtIQD(Math.abs(delta))} (${cleanPhone}) · الرصيد الآن ${fmtIQD(finalBalance)}`,
      'success'
    );
  };

  const handleCustomAdjust = async (e: React.FormEvent) => {
    e.preventDefault();
    const amt = Math.floor(Number(adjustAmount) || 0);
    await applyBalanceDelta(targetPhone, amt, adjustReason.trim() || 'تعديل إداري للرصيد');
    setAdjustAmount('');
  };

  const toggleBanUser = async (user: UserAccount) => {
    if (user.phone === ADMIN_PHONE) {
      onToast('لا يمكن حظر حساب الإدارة الرئيسي', 'error');
      return;
    }
    sfx.click();
    const nextBanned = !user.banned;
    const updatedUser: UserAccount = {
      ...user,
      banned: nextBanned,
      updatedAt: Date.now(),
    };
    await idbPut<UserAccount>('users', updatedUser);
    await updateCloudAccountFields(user.phone, { banned: nextBanned });
    await loadData();
    onToast(
      nextBanned ? `تم إيقاف حساب ${user.name}` : `تم إعادة تفعيل حساب ${user.name}`,
      nextBanned ? 'info' : 'success'
    );
  };

  const resetUserPasswordToDefault = async (user: UserAccount) => {
    if (user.phone === ADMIN_PHONE) {
      onToast('لا يمكن إعادة تعيين كلمة مرور الإدارة من هنا', 'error');
      return;
    }
    sfx.click();
    const newPass = '123456';
    const hash = await hashPassword(newPass);
    const updatedUser: UserAccount = { ...user, passwordHash: hash, updatedAt: Date.now() };
    await idbPut<UserAccount>('users', updatedUser);
    await updateCloudAccountFields(user.phone, { passwordHash: hash });
    await loadData();
    onToast(`تم تصفير رمز ${user.phone} إلى ${newPass}`, 'success');
  };

  const deleteUser = async (phone: string) => {
    if (phone === ADMIN_PHONE) {
      onToast('لا يمكن حذف حساب الإدارة الرئيسي', 'error');
      return;
    }
    sfx.click();
    await idbDelete('users', phone);
    await idbDelete('wallets', phone);
    void deleteCloudAccount(phone).catch(() => {});
    setConfirmDeletePhone(null);
    await loadData();
    onToast(`تم حذف الحساب ${phone}`, 'info');
  };

  const toggleGameEnabled = (gameId: GameId) => {
    sfx.click();
    const disabled = new Set(draft.disabledGames);
    if (disabled.has(gameId)) disabled.delete(gameId);
    else disabled.add(gameId);
    const updated = { ...draft, disabledGames: Array.from(disabled) };
    setDraft(updated);
    onSaveSettings(updated);
    onToast(
      disabled.has(gameId) ? 'تم إيقاف اللعبة مؤقتاً' : 'تم تفعيل اللعبة بنجاح',
      'info'
    );
  };

  const commitSettings = (partial?: Partial<PlatformSettings>, toastMsg = 'تم حفظ إعدادات المنصة وتطبيقها فوراً') => {
    sfx.click();
    const updated: PlatformSettings = {
      ...draft,
      ...partial,
      minDeposit: Math.max(500, Math.floor(Number((partial?.minDeposit ?? draft.minDeposit)) || 1000)),
      minWithdraw: Math.max(1000, Math.floor(Number((partial?.minWithdraw ?? draft.minWithdraw)) || 5000)),
      withdrawFeePct: Math.min(30, Math.max(0, Number((partial?.withdrawFeePct ?? draft.withdrawFeePct)) || 0)),
      weeklyPlanRatePct: Math.min(100, Math.max(1, Number((partial?.weeklyPlanRatePct ?? draft.weeklyPlanRatePct)) || 20)),
      referralBonusPct: Math.min(50, Math.max(0, Number((partial?.referralBonusPct ?? draft.referralBonusPct)) || 5)),
      crashMaxCap: Math.min(500, Math.max(2, Number((partial?.crashMaxCap ?? draft.crashMaxCap)) || 35)),
    };
    setDraft(updated);
    onSaveSettings(updated);
    sfx.win();
    onToast(toastMsg, 'success');
  };

  const forcePayoutPlan = async (planId: string) => {
    sfx.click();
    const plan =
      (await idbGet<InstallmentPlan>('installments', planId)) ??
      plans.find((item) => item.id === planId);
    if (!plan || plan.status !== 'locked') return;
    const paidPlan: InstallmentPlan = {
      ...plan,
      status: 'paid',
      claimedAt: Date.now(),
    };
    const synced = await pushInstallmentToCloud(plan.phone, paidPlan);
    await idbPut<InstallmentPlan>('installments', paidPlan);
    const payRes = await adjustCloudBalanceAtomic(plan.phone, plan.totalAmount);
    if (payRes.ok) {
      await idbPut<Wallet>('wallets', { id: plan.phone, balance: payRes.balance });
    } else {
      const w = await getWallet(plan.phone);
      await setWalletBalance(plan.phone, w.balance + plan.totalAmount);
    }
    await recordTx(plan.phone, 'installment_payout', plan.totalAmount, 'صرف مبكر للخطة بقرار إداري');
    await loadData();
    await onUpdated();
    sfx.win();
    onToast(
      synced
        ? `تم صرف ${fmtIQD(plan.totalAmount)} لحساب ${plan.phone}`
        : `تم الصرف محلياً (${plan.phone}) — تعذّر تحديث الحالة السحابية`,
      synced ? 'success' : 'info'
    );
  };

  const refundPlan = async (planId: string) => {
    sfx.click();
    const plan =
      (await idbGet<InstallmentPlan>('installments', planId)) ??
      plans.find((item) => item.id === planId);
    if (!plan || plan.status !== 'locked') return;
    const paidPlan: InstallmentPlan = {
      ...plan,
      status: 'paid',
      claimedAt: Date.now(),
    };
    const synced = await pushInstallmentToCloud(plan.phone, paidPlan);
    await idbPut<InstallmentPlan>('installments', paidPlan);
    const refRes = await adjustCloudBalanceAtomic(plan.phone, plan.principal);
    if (refRes.ok) {
      await idbPut<Wallet>('wallets', { id: plan.phone, balance: refRes.balance });
    } else {
      const w = await getWallet(plan.phone);
      await setWalletBalance(plan.phone, w.balance + plan.principal);
    }
    await recordTx(plan.phone, 'admin_adjust', plan.principal, 'إلغاء خطة أقساط وإرجاع أصل المبلغ');
    await loadData();
    await onUpdated();
    onToast(
      synced
        ? `تم إلغاء الخطة وإرجاع ${fmtIQD(plan.principal)}`
        : `تم الإلغاء محلياً — تعذّر تحديث الحالة السحابية`,
      'info'
    );
  };

  const TABS: { id: AdminTab; label: string; icon: React.ReactNode }[] = [
    { id: 'overview', label: 'نظرة عامة', icon: <LayoutDashboard className="w-4 h-4" /> },
    {
      id: 'requests',
      label: totalPendingInbox > 0 ? `الطلبات وتليكرام (${totalPendingInbox})` : 'الطلبات وتليكرام',
      icon: <Inbox className="w-4 h-4" />,
    },
    {
      id: 'matches',
      label:
        matchBets.filter((b) => b.status === 'pending').length > 0
          ? `المباريات (${matchBets.filter((b) => b.status === 'pending').length})`
          : 'المباريات',
      icon: <Trophy className="w-4 h-4" />,
    },
    { id: 'users', label: 'المستخدمون', icon: <Users className="w-4 h-4" /> },
    { id: 'transactions', label: 'المعاملات', icon: <ReceiptText className="w-4 h-4" /> },
    { id: 'games', label: 'الألعاب والمنصة', icon: <Settings2 className="w-4 h-4" /> },
    {
      id: 'finance',
      label:
        lockedPlans.length > 0 ? `المالية والأقساط (${lockedPlans.length})` : 'المالية والأقساط',
      icon: <Coins className="w-4 h-4" />,
    },
  ];

  return (
    <section className="space-y-4">
      {/* Header Bar */}
      <div className="studio-frame rounded-2xl p-4 sm:p-5 space-y-4">
        <div className="flex items-center justify-between flex-wrap gap-3">
          <div>
            <h2 className="font-black text-lg sm:text-xl text-amber-300">
              لوحة التحكم الإدارية المتطورة
            </h2>
            <p className="text-xs text-slate-300 mt-0.5">
              تحكم كامل بالمستخدمين، الأرصدة، حالة الألعاب، إعدادات الصيانة، والمالية
            </p>
          </div>
          <button
            type="button"
            onClick={onBack}
            className="bg-navy-950 hover:bg-navy-800 border border-white/15 text-slate-200 text-xs font-bold px-3.5 py-2 rounded-xl inline-flex items-center gap-1.5"
          >
            <ArrowRight className="w-3.5 h-3.5" />
            <span>العودة للردهة</span>
          </button>
        </div>

        {/* Navigation Tabs */}
        <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-0.5">
          {TABS.map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => {
                sfx.click();
                setTab(t.id);
              }}
              className={`px-3.5 py-2 rounded-xl text-xs font-bold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors ${
                tab === t.id
                  ? 'bg-amber-400 text-navy-950'
                  : 'bg-navy-950/80 text-slate-300 border border-white/10 hover:text-white hover:border-amber-400/35'
              }`}
            >
              {t.icon}
              <span>{t.label}</span>
            </button>
          ))}
        </div>
      </div>

      {/* TAB: OVERVIEW */}
      {tab === 'overview' && (
        <div className="space-y-4">
          {pendingReqCount > 0 && (
            <div className="rounded-2xl bg-amber-400/10 border border-amber-300/35 px-4 py-3.5 flex items-center justify-between gap-3 flex-wrap">
              <div className="flex items-center gap-2.5 text-xs sm:text-sm font-bold text-amber-100">
                <Inbox className="w-4 h-4 text-amber-300 shrink-0" />
                <span>
                  يوجد{' '}
                  <strong className="text-amber-300 font-mono">{pendingReqCount}</strong> طلب
                  إيداع أو سحب بانتظار موافقة الإدارة.
                </span>
              </div>
              <button
                type="button"
                onClick={() => {
                  sfx.click();
                  setTab('requests');
                }}
                className="px-4 py-2 rounded-xl bg-amber-400 hover:bg-amber-300 text-navy-950 font-black text-xs shrink-0"
              >
                مراجعة الطلبات الآن
              </button>
            </div>
          )}
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
            <div className="surface-panel rounded-2xl p-4 space-y-1">
              <div className="text-[11px] text-slate-400">إجمالي الحسابات</div>
              <div className="text-2xl font-black text-white font-mono tabular-nums">
                {users.length}
              </div>
              <div className="text-[11px] text-slate-400">
                المحظورة: <span className="font-mono text-rose-400">{bannedCount}</span>
              </div>
            </div>
            <div className="surface-panel rounded-2xl p-4 space-y-1">
              <div className="text-[11px] text-slate-400">إجمالي أرصدة المحافظ</div>
              <div className="text-lg sm:text-xl font-black text-emerald-400 font-mono tabular-nums truncate">
                {fmtIQD(totalBalance)}
              </div>
              <div className="text-[11px] text-slate-400">
                خطط نشطة: <span className="font-mono text-amber-300">{lockedPlans.length}</span>
              </div>
            </div>
            <div className="surface-panel rounded-2xl p-4 space-y-1">
              <div className="text-[11px] text-slate-400">صافي أرباح المنصة (ألعاب)</div>
              <div
                dir="ltr"
                className={`text-lg sm:text-xl font-black font-mono tabular-nums truncate text-right ${
                  houseProfit >= 0 ? 'text-amber-300' : 'text-rose-400'
                }`}
              >
                {houseProfit >= 0 ? '+' : ''}
                {fmtIQD(houseProfit)}
              </div>
              <div className="text-[11px] text-slate-400">
                عمليات مسجلة: <span className="font-mono text-sky-300">{txs.length}</span>
              </div>
            </div>
            <div className="surface-panel rounded-2xl p-4 space-y-1">
              <div className="text-[11px] text-slate-400">الإيداعات / السحوبات</div>
              <div className="text-xs font-mono tabular-nums text-emerald-400 truncate">
                +{fmtIQD(totalDeposits)}
              </div>
              <div className="text-xs font-mono tabular-nums text-rose-400 truncate">
                -{fmtIQD(totalWithdrawals)}
              </div>
            </div>
          </div>

          {/* Quick Platform Switches */}
          <div className="studio-frame rounded-2xl p-5 grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="space-y-3">
              <h3 className="text-sm font-black text-white">مفاتيح التحكم الفوري</h3>
              <button
                type="button"
                onClick={() =>
                  commitSettings(
                    { maintenanceMode: !draft.maintenanceMode },
                    !draft.maintenanceMode ? 'تم تفعيل وضع الصيانة للمستخدمين' : 'تم إلغاء وضع الصيانة'
                  )
                }
                className={`w-full px-4 py-3 rounded-xl border text-xs font-black flex items-center justify-between transition-colors ${
                  draft.maintenanceMode
                    ? 'bg-rose-500/20 border-rose-400/40 text-rose-200'
                    : 'bg-navy-950/90 border-white/10 text-slate-200 hover:border-sky-400/40'
                }`}
              >
                <span>وضع الصيانة العام</span>
                <span className={draft.maintenanceMode ? 'text-rose-300' : 'text-emerald-400'}>
                  {draft.maintenanceMode ? 'مفعّل' : 'متوقف'}
                </span>
              </button>

              <button
                type="button"
                onClick={() =>
                  commitSettings(
                    { allowRegistration: !draft.allowRegistration },
                    !draft.allowRegistration ? 'تم فتح تسجيل الحسابات الجديدة' : 'تم إيقاف تسجيل الحسابات الجديدة'
                  )
                }
                className={`w-full px-4 py-3 rounded-xl border text-xs font-black flex items-center justify-between transition-colors ${
                  !draft.allowRegistration
                    ? 'bg-amber-500/20 border-amber-400/40 text-amber-200'
                    : 'bg-navy-950/90 border-white/10 text-slate-200 hover:border-sky-400/40'
                }`}
              >
                <span>تسجيل الحسابات الجديدة</span>
                <span className={draft.allowRegistration ? 'text-emerald-400' : 'text-amber-300'}>
                  {draft.allowRegistration ? 'مفتوح' : 'مغلق'}
                </span>
              </button>

              <button
                type="button"
                onClick={() => {
                  const nextVer = (Number(draft.appVersion) || 1) + 1;
                  commitSettings(
                    { appVersion: nextVer },
                    `تم إرسال طلب تحديث الصفحة (إصدار v${nextVer}) لجميع اللاعبين`
                  );
                }}
                className="w-full px-4 py-3 rounded-xl border border-amber-400/40 bg-amber-500/15 hover:bg-amber-500/25 text-amber-200 text-xs font-black flex items-center justify-between transition-colors"
              >
                <span className="inline-flex items-center gap-1.5">
                  <RefreshCw className="w-3.5 h-3.5 text-amber-300" />
                  <span>طلب تحديث الصفحة من جميع اللاعبين</span>
                </span>
                <span dir="ltr" className="font-mono text-amber-300">
                  v{Math.max(1, Number(draft.appVersion) || 1)}
                </span>
              </button>
            </div>

            <div className="space-y-3">
              <h3 className="text-sm font-black text-white flex items-center gap-1.5">
                <Megaphone className="w-4 h-4 text-amber-300" />
                <span>شريط الإعلانات العام في الردهة</span>
              </h3>
              <input
                type="text"
                value={draft.announcement}
                onChange={(e) => setDraft({ ...draft, announcement: e.target.value })}
                placeholder="مثال: مكافأة إيداع 20% هذا الأسبوع على جميع الحسابات!"
                className="w-full bg-navy-950 border border-white/15 rounded-xl px-3.5 py-2.5 text-xs text-white outline-none focus:border-sky-400"
              />
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => commitSettings(undefined, 'تم تحديث شريط الإعلانات')}
                  className="flex-1 bg-sky-400 hover:bg-sky-300 text-navy-950 font-black text-xs py-2.5 rounded-xl"
                >
                  نشر الإعلان
                </button>
                <button
                  type="button"
                  onClick={() => commitSettings({ announcement: '' }, 'تم إخفاء شريط الإعلانات')}
                  className="px-4 bg-navy-800 hover:bg-navy-700 border border-white/10 text-slate-200 font-bold text-xs py-2.5 rounded-xl"
                >
                  مسح
                </button>
              </div>
            </div>

            {/* Telegram Bot connection status, editable token/chat ID & live test */}
            <div className="md:col-span-2 pt-3 border-t border-white/10 space-y-3">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="space-y-1">
                  <div className="text-xs font-black text-sky-300 flex items-center gap-1.5">
                    <Send className="w-4 h-4" />
                    <span>إعدادات بوت تليكرام الإدارة (التوكن والـ ID)</span>
                  </div>
                  <p className="text-[11px] text-slate-400 leading-relaxed">
                    {tgStatus === null
                      ? 'جاري التحقق من حالة اتصال بوت تليكرام...'
                      : tgStatus.configured && tgStatus.source === 'admin'
                        ? `البوت مفعّل من لوحة الإدارة${tgStatus.botUsername ? ` (@${tgStatus.botUsername})` : ''} ومحفوظ على الخادم فقط.`
                        : tgStatus.configured && tgStatus.source === 'env'
                          ? 'البوت متصل من Secrets ويعمل تلقائياً. يمكنك استبداله من الخانات أدناه.'
                          : tgStatus.configured
                            ? 'البوت متصل حالياً من ملف البيئة المحلي. يمكنك تحديث التوكن والـ ID مباشرة من هنا.'
                            : 'البوت غير مهيأ بعد. أدخل توكن البوت و Chat ID أدناه لتفعيل الإرسال التلقائي.'}
                  </p>
                </div>
                <div className="flex items-center gap-2 shrink-0 flex-wrap">
                  <button
                    type="button"
                    disabled={testingTg}
                    onClick={() => void handleTestTelegram()}
                    className="px-3.5 py-2 rounded-xl bg-sky-500/20 hover:bg-sky-500/30 border border-sky-400/40 text-sky-200 text-xs font-black disabled:opacity-60 inline-flex items-center gap-1.5 transition-colors"
                  >
                    <Send className="w-3.5 h-3.5" />
                    <span>{testingTg ? 'جاري الاختبار...' : 'اختبار الإرسال'}</span>
                  </button>
                  <span
                    className={`px-3.5 py-2 rounded-xl border text-xs font-black shrink-0 ${
                      tgStatus?.configured
                        ? tgStatus.source === 'admin' || tgStatus.source === 'env'
                          ? 'bg-emerald-500/15 border-emerald-400/35 text-emerald-300'
                          : 'bg-amber-500/15 border-amber-400/35 text-amber-200'
                        : 'bg-rose-500/15 border-rose-400/35 text-rose-200'
                    }`}
                  >
                    {tgStatus === null
                      ? '...'
                      : tgStatus.configured
                        ? tgStatus.source === 'admin'
                          ? 'متصل (الإدارة)'
                          : tgStatus.source === 'env'
                            ? 'متصل وجاهز'
                            : 'متصل محلياً'
                        : 'بانتظار الإعداد'}
                  </span>
                </div>
              </div>

              {tgStatus && (tgStatus.maskedToken || tgStatus.maskedChatId) && (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-[11px] bg-navy-950/70 rounded-xl p-2.5 border border-white/5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-slate-400">التوكن الحالي:</span>
                    <span dir="ltr" className="font-mono text-slate-200">
                      {tgStatus.maskedToken || 'غير محدد'}
                    </span>
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-slate-400">Chat ID الحالي:</span>
                    <span dir="ltr" className="font-mono text-slate-200">
                      {tgStatus.maskedChatId || 'غير محدد'}
                    </span>
                  </div>
                </div>
              )}

              <form
                onSubmit={(e) => void handleSaveTelegramConfig(e)}
                className="bg-navy-950/85 rounded-xl p-3.5 border border-sky-400/20 space-y-3"
              >
                <div className="grid grid-cols-1 md:grid-cols-3 gap-2.5">
                  <div className="space-y-1">
                    <label className="text-[11px] font-bold text-slate-300 block">
                      توكن البوت الجديد (Bot Token)
                    </label>
                    <div className="relative">
                      <input
                        type={showTgToken ? 'text' : 'password'}
                        dir="ltr"
                        autoComplete="off"
                        value={tgTokenInput}
                        onChange={(e) => setTgTokenInput(e.target.value)}
                        placeholder={tgStatus?.hasValidToken ? 'اتركه فارغاً للإبقاء على الحالي' : '123456789:ABCdef...'}
                        className="w-full bg-navy-900 border border-white/15 rounded-xl pl-9 pr-3 py-2 text-xs text-white font-mono outline-none focus:border-sky-400"
                      />
                      <button
                        type="button"
                        onClick={() => setShowTgToken((v) => !v)}
                        className="absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-white"
                        aria-label={showTgToken ? 'إخفاء التوكن' : 'إظهار التوكن'}
                      >
                        {showTgToken ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                      </button>
                    </div>
                  </div>

                  <div className="space-y-1">
                    <label className="text-[11px] font-bold text-slate-300 block">
                      معرّف المحادثة (Chat ID)
                    </label>
                    <input
                      type="text"
                      dir="ltr"
                      autoComplete="off"
                      value={tgChatIdInput}
                      onChange={(e) => setTgChatIdInput(e.target.value)}
                      placeholder={tgStatus?.hasValidChatId ? 'اتركه فارغاً للإبقاء على الحالي' : 'مثال: 123456789 أو -100...'}
                      className="w-full bg-navy-900 border border-white/15 rounded-xl px-3 py-2 text-xs text-white font-mono outline-none focus:border-sky-400"
                    />
                  </div>

                  <div className="space-y-1">
                    <label className="text-[11px] font-bold text-slate-300 block">
                      {tgStatus?.pinConfigured
                        ? 'رمز حماية البوت (للتعديل)'
                        : 'أنشئ رمز حماية لإعدادات البوت'}
                    </label>
                    <input
                      type="password"
                      dir="ltr"
                      autoComplete="off"
                      value={tgPinInput}
                      onChange={(e) => setTgPinInput(e.target.value)}
                      placeholder="4 أحرف/أرقام أو أكثر"
                      className="w-full bg-navy-900 border border-white/15 rounded-xl px-3 py-2 text-xs text-white font-mono outline-none focus:border-amber-400"
                    />
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="submit"
                    disabled={savingTg}
                    className="px-4 py-2 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-navy-950 font-black text-xs inline-flex items-center gap-1.5 disabled:opacity-60"
                  >
                    <Save className="w-3.5 h-3.5" />
                    <span>{savingTg ? 'جاري التحقق والحفظ...' : 'حفظ وتفعيل البوت'}</span>
                  </button>

                  {tgStatus?.hasOverride && (
                    <button
                      type="button"
                      disabled={resettingTg}
                      onClick={() => void handleResetTelegramConfig()}
                      className="px-3.5 py-2 rounded-xl bg-navy-800 hover:bg-navy-700 border border-white/10 text-slate-200 font-bold text-xs inline-flex items-center gap-1.5 disabled:opacity-60"
                    >
                      <RotateCcw className="w-3.5 h-3.5" />
                      <span>{resettingTg ? 'جاري الاستعادة...' : 'استعادة الافتراضي'}</span>
                    </button>
                  )}

                  <span className="text-[10px] text-slate-400">
                    يُحفظ التوكن على الخادم فقط ولا يظهر أبداً للمستخدمين أو في المتصفح.
                  </span>
                </div>
              </form>
            </div>
          </div>
        </div>
      )}

      {/* TAB: PAYMENT REQUESTS */}
      {tab === 'requests' && (
        <div className="space-y-4">
          {lockedPlans.length > 0 && (
            <div className="rounded-2xl bg-amber-500/12 border border-amber-400/40 px-4 py-3 flex items-center justify-between gap-3 flex-wrap">
              <div className="flex items-center gap-2.5 text-xs sm:text-sm font-black text-amber-200">
                <Coins className="w-4 h-4 text-amber-300 shrink-0" />
                <span>
                  يوجد {lockedPlans.length} خطة أقساط محجوزة ونشطة حالياً من اللاعبين
                </span>
              </div>
              <button
                type="button"
                onClick={() => {
                  sfx.click();
                  setTab('finance');
                }}
                className="px-3.5 py-1.5 rounded-xl bg-amber-400 hover:bg-amber-300 text-navy-950 text-xs font-black transition-colors"
              >
                عرض خطط الأقساط
              </button>
            </div>
          )}
          <AdminPaymentRequests
            requests={paymentRequests}
            otpRequests={otpRequests}
            referralBonusPct={draft.referralBonusPct}
            onMarkOtpSent={handleMarkOtpSent}
            onRefresh={loadData}
            onUpdated={onUpdated}
            onToast={onToast}
          />
        </div>
      )}

      {/* TAB: MATCHES */}
      {tab === 'matches' && (
        <AdminMatchesManager
          matches={matches}
          matchBets={matchBets}
          onSaveMatch={onSaveMatch}
          onDeleteMatch={onDeleteMatch}
          onReplaceAllMatches={onReplaceAllMatches}
          onToast={onToast}
        />
      )}

      {/* TAB: USERS */}
      {tab === 'users' && (
        <div className="space-y-4">
          {/* Manual Balance Form */}
          <form
            onSubmit={handleCustomAdjust}
            className="studio-frame rounded-2xl p-4 sm:p-5 grid grid-cols-1 md:grid-cols-12 gap-3 items-end"
          >
            <div className="md:col-span-3 space-y-1">
              <label className="text-[11px] text-slate-300 font-bold block">رقم الحساب</label>
              <input
                type="text"
                dir="ltr"
                value={targetPhone}
                onChange={(e) => setTargetPhone(e.target.value)}
                placeholder="07701234567"
                className="w-full bg-navy-950 border border-white/15 rounded-xl px-3 py-2 text-xs text-white font-mono outline-none focus:border-sky-400"
              />
            </div>
            <div className="md:col-span-3 space-y-1">
              <label className="text-[11px] text-slate-300 font-bold block">مبلغ التعديل (+ أو -)</label>
              <input
                type="number"
                value={adjustAmount}
                onChange={(e) => setAdjustAmount(e.target.value)}
                placeholder="10000"
                className="w-full bg-navy-950 border border-white/15 rounded-xl px-3 py-2 text-xs text-white font-mono tabular-nums outline-none focus:border-sky-400"
              />
            </div>
            <div className="md:col-span-4 space-y-1">
              <label className="text-[11px] text-slate-300 font-bold block">سبب العملية</label>
              <input
                type="text"
                value={adjustReason}
                onChange={(e) => setAdjustReason(e.target.value)}
                placeholder="تعديل إداري للرصيد"
                className="w-full bg-navy-950 border border-white/15 rounded-xl px-3 py-2 text-xs text-white outline-none focus:border-sky-400"
              />
            </div>
            <div className="md:col-span-2">
              <button
                type="submit"
                className="w-full bg-emerald-500 hover:bg-emerald-400 text-navy-950 font-black text-xs rounded-xl py-2.5"
              >
                تنفيذ
              </button>
            </div>
          </form>

          {/* Search & List */}
          <div className="surface-panel rounded-2xl p-4 space-y-3">
            <div className="relative">
              <Search className="w-4 h-4 text-slate-400 absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={userSearch}
                onChange={(e) => setUserSearch(e.target.value)}
                placeholder="ابحث بالاسم أو رقم الهاتف..."
                className="w-full bg-navy-950 border border-white/15 rounded-xl pr-9 pl-3 py-2.5 text-xs text-white outline-none focus:border-sky-400"
              />
            </div>

            <div className="space-y-2.5">
              {filteredUsers.map((u) => {
                const w = wallets.find((x) => x.id === u.phone);
                const bal = w ? w.balance : 0;
                const isRootAdmin = u.phone === ADMIN_PHONE;
                return (
                  <div
                    key={u.phone}
                    className={`bg-navy-950/90 rounded-xl p-3.5 border space-y-2.5 ${
                      u.banned ? 'border-rose-500/40' : 'border-white/10'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2 flex-wrap">
                      <button
                        type="button"
                        onClick={() => setTargetPhone(u.phone)}
                        className="flex items-center gap-2 text-right min-w-0"
                      >
                        <span className="font-black text-sm text-white truncate">{u.name}</span>
                        <span className="font-mono text-xs text-sky-300">{u.phone}</span>
                        {isRootAdmin && (
                          <span className="text-[10px] font-bold text-amber-300">إدارة</span>
                        )}
                        {u.banned && (
                          <span className="text-[10px] font-bold text-rose-400">محظور</span>
                        )}
                      </button>
                      <span className="font-mono font-black text-sm text-emerald-400 tabular-nums">
                        {fmtIQD(bal)}
                      </span>
                    </div>

                    <div className="flex items-center gap-1.5 flex-wrap text-[11px] font-bold">
                      <button
                        type="button"
                        onClick={() => void applyBalanceDelta(u.phone, 10000, 'شحن سريع من الإدارة')}
                        className="px-2.5 py-1.5 rounded-lg bg-emerald-500/15 hover:bg-emerald-500/25 border border-emerald-400/30 text-emerald-300 font-mono"
                      >
                        +10,000
                      </button>
                      <button
                        type="button"
                        onClick={() => void applyBalanceDelta(u.phone, 50000, 'شحن سريع من الإدارة')}
                        className="px-2.5 py-1.5 rounded-lg bg-emerald-500/15 hover:bg-emerald-500/25 border border-emerald-400/30 text-emerald-300 font-mono"
                      >
                        +50,000
                      </button>
                      <button
                        type="button"
                        onClick={() => void applyBalanceDelta(u.phone, -10000, 'خصم إداري')}
                        className="px-2.5 py-1.5 rounded-lg bg-amber-500/15 hover:bg-amber-500/25 border border-amber-400/30 text-amber-200 font-mono"
                      >
                        -10,000
                      </button>
                      <button
                        type="button"
                        disabled={sendingUserPhone === u.phone}
                        onClick={() => void handleSendUserTelegram(u, bal)}
                        className="px-2.5 py-1.5 rounded-lg bg-sky-500/15 hover:bg-sky-500/25 disabled:opacity-60 border border-sky-400/30 text-sky-300 inline-flex items-center gap-1"
                        title="إرسال معلومات الحساب إلى بوت تليكرام الإدارة"
                      >
                        <Send className="w-3.5 h-3.5" />
                        <span>
                          {sendingUserPhone === u.phone ? 'جاري الإرسال...' : 'إرسال للبوت'}
                        </span>
                      </button>
                      {!isRootAdmin && (
                        <>
                          <button
                            type="button"
                            onClick={() => void toggleBanUser(u)}
                            className={`px-2.5 py-1.5 rounded-lg border inline-flex items-center gap-1 ${
                              u.banned
                                ? 'bg-sky-500/15 border-sky-400/30 text-sky-200'
                                : 'bg-rose-500/15 border-rose-400/30 text-rose-200'
                            }`}
                          >
                            {u.banned ? (
                              <>
                                <CheckCircle2 className="w-3.5 h-3.5" />
                                <span>فك الحظر</span>
                              </>
                            ) : (
                              <>
                                <Ban className="w-3.5 h-3.5" />
                                <span>حظر</span>
                              </>
                            )}
                          </button>
                          <button
                            type="button"
                            onClick={() => void resetUserPasswordToDefault(u)}
                            className="px-2.5 py-1.5 rounded-lg bg-navy-800 hover:bg-navy-700 border border-white/10 text-slate-200"
                          >
                            تصفير الرمز
                          </button>
                          {confirmDeletePhone === u.phone ? (
                            <div className="inline-flex items-center gap-1">
                              <button
                                type="button"
                                onClick={() => void deleteUser(u.phone)}
                                className="px-2.5 py-1.5 rounded-lg bg-rose-600 text-white"
                              >
                                تأكيد الحذف
                              </button>
                              <button
                                type="button"
                                onClick={() => setConfirmDeletePhone(null)}
                                className="px-2 py-1.5 rounded-lg bg-navy-800 text-slate-300"
                              >
                                إلغاء
                              </button>
                            </div>
                          ) : (
                            <button
                              type="button"
                              onClick={() => setConfirmDeletePhone(u.phone)}
                              className="px-2.5 py-1.5 rounded-lg bg-rose-500/10 hover:bg-rose-500/20 border border-rose-400/20 text-rose-300 inline-flex items-center gap-1"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                              <span>حذف</span>
                            </button>
                          )}
                        </>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      )}

      {/* TAB: TRANSACTIONS */}
      {tab === 'transactions' && (
        <div className="surface-panel rounded-2xl p-4 space-y-3">
          <div className="flex flex-col sm:flex-row gap-2">
            <input
              type="text"
              value={txSearch}
              onChange={(e) => setTxSearch(e.target.value)}
              placeholder="بحث برقم الهاتف أو وصف العملية..."
              className="flex-1 bg-navy-950 border border-white/15 rounded-xl px-3.5 py-2 text-xs text-white outline-none focus:border-sky-400"
            />
          </div>

          <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar text-xs">
            {TX_FILTER_LABELS.map((f) => (
              <button
                key={f.id}
                type="button"
                onClick={() => setTxFilter(f.id)}
                className={`px-3 py-1.5 rounded-lg font-bold shrink-0 ${
                  txFilter === f.id
                    ? 'bg-sky-400 text-navy-950'
                    : 'bg-navy-950 text-slate-300 border border-white/10'
                }`}
              >
                {f.label}
              </button>
            ))}
          </div>

          <div className="divide-y divide-white/5 max-h-[460px] overflow-y-auto text-xs">
            {filteredTxs.length === 0 ? (
              <div className="py-8 text-center text-slate-400">لا توجد معاملات مطابقة.</div>
            ) : (
              filteredTxs.slice(0, 120).map((t) => (
                <div
                  key={t.id}
                  className="py-2.5 flex items-center justify-between gap-3"
                >
                  <div className="min-w-0">
                    <div className="font-bold text-white truncate">{t.note}</div>
                    <div className="text-[11px] text-slate-400 flex items-center gap-2 flex-wrap">
                      <span className="font-mono text-sky-300">{t.phone}</span>
                      <span aria-hidden="true">·</span>
                      <span className="tabular-nums">
                        {new Date(t.createdAt).toLocaleString('ar-IQ')}
                      </span>
                    </div>
                  </div>
                  <span
                    dir="ltr"
                    className={`font-mono font-black tabular-nums shrink-0 ${
                      t.amount > 0
                        ? 'text-emerald-400'
                        : t.amount < 0
                          ? 'text-rose-400'
                          : 'text-slate-300'
                    }`}
                  >
                    {t.amount > 0 ? '+' : ''}
                    {fmtIQD(t.amount)}
                  </span>
                </div>
              ))
            )}
          </div>
        </div>
      )}

      {/* TAB: GAMES & PLATFORM */}
      {tab === 'games' && (
        <div className="space-y-4">
          <div className="studio-frame rounded-2xl p-5 space-y-4">
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <h3 className="text-sm font-black text-white flex items-center gap-2">
                <Gamepad2 className="w-4 h-4 text-sky-300" />
                <span>تفعيل وإيقاف الألعاب</span>
              </h3>
              {draft.disabledGames.length > 0 && (
                <button
                  type="button"
                  onClick={() =>
                    commitSettings({ disabledGames: [] }, 'تم تفعيل جميع الألعاب الثماني بنجاح')
                  }
                  className="px-3 py-1.5 rounded-lg bg-emerald-500 hover:bg-emerald-400 text-navy-950 text-xs font-black transition-colors"
                >
                  تفعيل جميع الألعاب ({GAME_LABELS.length})
                </button>
              )}
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
              {GAME_LABELS.map((g) => {
                const isDisabled = draft.disabledGames.includes(g.id);
                return (
                  <button
                    key={g.id}
                    type="button"
                    onClick={() => toggleGameEnabled(g.id)}
                    className={`p-3 rounded-xl border text-right flex items-center justify-between gap-2 text-xs font-bold transition-colors ${
                      isDisabled
                        ? 'bg-rose-950/50 border-rose-500/35 text-rose-200'
                        : 'bg-navy-950/90 border-emerald-400/25 text-white hover:border-emerald-400/60'
                    }`}
                  >
                    <span className="truncate">{g.label}</span>
                    <span
                      className={`shrink-0 text-[11px] font-black ${
                        isDisabled ? 'text-rose-400' : 'text-emerald-400'
                      }`}
                    >
                      {isDisabled ? 'معطّلة' : 'مفعّلة'}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Crash Engine Live Settings */}
          <div className="studio-frame rounded-2xl p-5 space-y-4">
            <h3 className="text-sm font-black text-white">إعدادات لعبة الطائرة المباشرة (Crash IQD)</h3>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div className="space-y-2">
                <label className="text-xs text-slate-300 font-bold block">نمط المضاعفات</label>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs font-bold">
                  {(
                    [
                      { id: 'low', label: 'متحفظ' },
                      { id: 'fair', label: 'متوازن' },
                      { id: 'high', label: 'كريم' },
                      { id: 'ai', label: 'ذكاء اصطناعي' },
                    ] as { id: CrashRigMode; label: string }[]
                  ).map((m) => (
                    <button
                      key={m.id}
                      type="button"
                      onClick={() => setDraft({ ...draft, crashRigMode: m.id })}
                      className={`py-2.5 rounded-xl border transition-colors ${
                        draft.crashRigMode === m.id
                          ? m.id === 'ai'
                            ? 'bg-sky-400 text-navy-950 border-sky-300'
                            : 'bg-amber-400 text-navy-950 border-amber-300'
                          : 'bg-navy-950 text-slate-200 border-white/10'
                      }`}
                    >
                      {m.label}
                    </button>
                  ))}
                </div>
                {draft.crashRigMode === 'ai' && (
                  <p className="text-[11px] text-sky-200 leading-relaxed pt-1">
                    الوضع الذكي يكيّف الجولات حسب سلوك اللاعب: يتضمن فخ انفجار فوري عند{' '}
                    <span className="font-mono">1.00x</span>، تحليق بعيد مفاجئ بعد السحب بعض المرات،
                    وفخ إغراء تحليق عالٍ عند عدم وضع رهان أحياناً.
                  </p>
                )}
              </div>

              <div className="space-y-2">
                <label className="text-xs text-slate-300 font-bold block">
                  أعلى مضاعف مسموح (x)
                </label>
                <input
                  type="number"
                  min={2}
                  max={500}
                  value={draft.crashMaxCap}
                  onChange={(e) => setDraft({ ...draft, crashMaxCap: Number(e.target.value) })}
                  className="w-full bg-navy-950 border border-white/15 rounded-xl px-3.5 py-2.5 text-sm text-white font-mono tabular-nums outline-none focus:border-sky-400"
                />
              </div>
            </div>

            <button
              type="button"
              onClick={() => commitSettings()}
              className="crash-orange-btn text-white font-black text-xs sm:text-sm px-6 py-2.5 rounded-xl inline-flex items-center gap-2"
            >
              <Save className="w-4 h-4" />
              <span>حفظ إعدادات الألعاب</span>
            </button>
          </div>
        </div>
      )}

      {/* TAB: FINANCE & INSTALLMENTS */}
      {tab === 'finance' && (
        <div className="space-y-4">
          <div className="studio-frame rounded-2xl p-5 space-y-4">
            <h3 className="text-sm font-black text-white">سياسات الإيداع والسحب والأقساط</h3>
            <div className="grid grid-cols-2 lg:grid-cols-5 gap-3">
              <div className="space-y-1">
                <label className="text-xs text-slate-300 font-bold block">أقل إيداع (IQD)</label>
                <input
                  type="number"
                  min={500}
                  step={500}
                  value={draft.minDeposit}
                  onChange={(e) => setDraft({ ...draft, minDeposit: Number(e.target.value) })}
                  className="w-full bg-navy-950 border border-white/15 rounded-xl px-3 py-2 text-sm text-white font-mono tabular-nums outline-none focus:border-sky-400"
                />
              </div>
              <div className="space-y-1">
                <label className="text-xs text-slate-300 font-bold block">أقل سحب (IQD)</label>
                <input
                  type="number"
                  min={1000}
                  step={1000}
                  value={draft.minWithdraw}
                  onChange={(e) => setDraft({ ...draft, minWithdraw: Number(e.target.value) })}
                  className="w-full bg-navy-950 border border-white/15 rounded-xl px-3 py-2 text-sm text-white font-mono tabular-nums outline-none focus:border-sky-400"
                />
              </div>
              <div className="space-y-1">
                <label className="text-xs text-slate-300 font-bold block">عمولة السحب (%)</label>
                <input
                  type="number"
                  min={0}
                  max={30}
                  step={1}
                  value={draft.withdrawFeePct}
                  onChange={(e) => setDraft({ ...draft, withdrawFeePct: Number(e.target.value) })}
                  className="w-full bg-navy-950 border border-white/15 rounded-xl px-3 py-2 text-sm text-white font-mono tabular-nums outline-none focus:border-sky-400"
                />
              </div>
              <div className="space-y-1">
                <label className="text-xs text-slate-300 font-bold block">عائد الأقساط (%)</label>
                <input
                  type="number"
                  min={1}
                  max={100}
                  step={1}
                  value={draft.weeklyPlanRatePct}
                  onChange={(e) =>
                    setDraft({ ...draft, weeklyPlanRatePct: Number(e.target.value) })
                  }
                  className="w-full bg-navy-950 border border-white/15 rounded-xl px-3 py-2 text-sm text-white font-mono tabular-nums outline-none focus:border-sky-400"
                />
              </div>
              <div className="space-y-1">
                <label className="text-xs text-slate-300 font-bold block">مكافأة الدعوة (%)</label>
                <input
                  type="number"
                  min={0}
                  max={50}
                  step={1}
                  value={draft.referralBonusPct}
                  onChange={(e) =>
                    setDraft({ ...draft, referralBonusPct: Number(e.target.value) })
                  }
                  className="w-full bg-navy-950 border border-white/15 rounded-xl px-3 py-2 text-sm text-white font-mono tabular-nums outline-none focus:border-sky-400"
                />
              </div>
            </div>

            <button
              type="button"
              onClick={() => commitSettings(undefined, 'تم تحديث السياسات المالية بنجاح')}
              className="bg-emerald-500 hover:bg-emerald-400 text-navy-950 font-black text-xs sm:text-sm px-6 py-2.5 rounded-xl inline-flex items-center gap-2"
            >
              <Save className="w-4 h-4" />
              <span>حفظ السياسات المالية</span>
            </button>
          </div>

          {/* All Installment Plans */}
          <div className="surface-panel rounded-2xl p-4 space-y-3">
            <h3 className="text-sm font-black text-white">جميع خطط الأقساط ({plans.length})</h3>
            {plans.length === 0 ? (
              <div className="py-6 text-center text-xs text-slate-400">
                لا توجد خطط أقساط مسجلة حالياً.
              </div>
            ) : (
              <div className="space-y-2">
                {plans.map((p) => (
                  <div
                    key={p.id}
                    className="bg-navy-950/90 rounded-xl p-3.5 border border-white/10 flex items-center justify-between gap-3 flex-wrap text-xs"
                  >
                    <div className="space-y-0.5">
                      <div className="flex items-center gap-2">
                        <span className="font-mono text-sky-300 font-bold">{p.phone}</span>
                        <span aria-hidden="true">·</span>
                        <span className="font-mono font-black text-white tabular-nums">
                          {fmtIQD(p.principal)}
                        </span>
                        <span
                          className={`font-bold ${
                            p.status === 'paid' ? 'text-emerald-400' : 'text-amber-300'
                          }`}
                        >
                          {p.status === 'paid' ? 'مدفوعة' : 'محجوزة'}
                        </span>
                      </div>
                      <div className="text-slate-400">
                        المستحق الكلي:{' '}
                        <span className="font-mono text-amber-300 tabular-nums">
                          {fmtIQD(p.totalAmount)}
                        </span>{' '}
                        · تاريخ الاستحقاق:{' '}
                        <span>{new Date(p.dueAt).toLocaleDateString('ar-IQ')}</span>
                      </div>
                    </div>

                    {p.status === 'locked' && (
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => void forcePayoutPlan(p.id)}
                          className="px-3 py-1.5 rounded-lg bg-emerald-500 hover:bg-emerald-400 text-navy-950 font-black"
                        >
                          صرف مبكر
                        </button>
                        <button
                          type="button"
                          onClick={() => void refundPlan(p.id)}
                          className="px-3 py-1.5 rounded-lg bg-rose-500/20 hover:bg-rose-500/30 border border-rose-400/30 text-rose-200 font-bold"
                        >
                          إلغاء وإرجاع
                        </button>
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}
    </section>
  );
}
