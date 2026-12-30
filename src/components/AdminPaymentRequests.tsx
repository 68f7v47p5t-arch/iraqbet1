import { useState } from 'react';
import { Check, RefreshCw, Search, Send, XCircle } from 'lucide-react';
import type {
  OtpRequest,
  PaymentRequest,
  PaymentRequestStatus,
  Referral,
  UserAccount,
} from '../types';
import {
  fmtIQD,
  getWallet,
  idbGet,
  idbGetAll,
  idbPut,
  recordTx,
  setWalletBalance,
  sfx,
} from '../lib/db';
import {
  adjustCloudBalanceAtomic,
  decideCloudPaymentRequest,
  fetchCloudAccountOnly,
  fetchCloudPaymentRequest,
  findCloudInviterByCode,
  pushReferralToCloud,
} from '../lib/cloudSync';
import {
  sendTelegramDepositRequest,
  sendTelegramOtpRequest,
  sendTelegramPaymentDecision,
  sendTelegramWithdrawRequest,
} from '../lib/telegram';

interface AdminPaymentRequestsProps {
  requests: PaymentRequest[];
  otpRequests: OtpRequest[];
  referralBonusPct: number;
  onMarkOtpSent: (otpId: string) => Promise<void>;
  onRefresh: () => Promise<void>;
  onUpdated: () => Promise<void>;
  onToast: (msg: string, type?: 'info' | 'success' | 'error') => void;
}

const STATUS_TABS: { id: 'pending' | 'approved' | 'rejected' | 'all'; label: string }[] = [
  { id: 'pending', label: 'قيد الانتظار' },
  { id: 'approved', label: 'تمت الموافقة' },
  { id: 'rejected', label: 'مرفوضة' },
  { id: 'all', label: 'الكل' },
];

const STATUS_LABEL: Record<PaymentRequestStatus, { text: string; color: string }> = {
  pending: { text: 'قيد الانتظار', color: 'text-amber-300' },
  approved: { text: 'تمت الموافقة', color: 'text-emerald-400' },
  rejected: { text: 'مرفوض', color: 'text-rose-400' },
};

export function AdminPaymentRequests({
  requests,
  otpRequests,
  referralBonusPct,
  onMarkOtpSent,
  onRefresh,
  onUpdated,
  onToast,
}: AdminPaymentRequestsProps) {
  const [filter, setFilter] = useState<'pending' | 'approved' | 'rejected' | 'all'>('pending');
  const [search, setSearch] = useState('');
  const [notes, setNotes] = useState<Record<string, string>>({});
  const [busyId, setBusyId] = useState<string | null>(null);
  const [sendingId, setSendingId] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);

  const pendingCount = requests.filter((r) => r.status === 'pending').length;

  const filtered = requests.filter((r) => {
    if (filter !== 'all' && r.status !== filter) return false;
    const q = search.trim().toLowerCase();
    if (!q) return true;
    return (
      r.phone.toLowerCase().includes(q) ||
      r.userName.toLowerCase().includes(q) ||
      (r.rawVoucher || '').toLowerCase().includes(q) ||
      (r.destination || '').toLowerCase().includes(q)
    );
  });

  const handleRefreshClick = async () => {
    if (refreshing) return;
    setRefreshing(true);
    try {
      await onRefresh();
    } finally {
      setRefreshing(false);
    }
  };

  const handleSendOtpTelegram = async (otp: OtpRequest) => {
    if (sendingId) return;
    sfx.click();
    setSendingId(`otp-${otp.id}`);
    try {
      const res = await sendTelegramOtpRequest(otp);
      if (res.delivered) {
        if (otp.status === 'pending') await onMarkOtpSent(otp.id);
        onToast('تم إرسال كود التحقق إلى بوت تليكرام', 'success');
      } else if (res.reason === 'not_configured') {
        onToast('بوت تليكرام غير مهيأ بعد — أضف بيانات البوت في Secrets', 'info');
      } else {
        onToast(
          `تعذر إرسال كود التحقق إلى تليكرام (${res.detail || res.reason || 'خطأ'})`,
          'error'
        );
      }
    } finally {
      setSendingId(null);
    }
  };

  const handleSendPaymentTelegram = async (req: PaymentRequest) => {
    if (sendingId) return;
    sfx.click();
    setSendingId(`pay-${req.id}`);
    try {
      const res =
        req.status === 'pending'
          ? req.kind === 'deposit'
            ? await sendTelegramDepositRequest(req)
            : await sendTelegramWithdrawRequest(req)
          : await sendTelegramPaymentDecision(req);
      if (res.delivered) {
        onToast('تم إرسال تفاصيل الطلب إلى بوت تليكرام', 'success');
      } else if (res.reason === 'not_configured') {
        onToast('بوت تليكرام غير مهيأ بعد — أضف بيانات البوت في Secrets', 'info');
      } else {
        onToast(
          `تعذر إرسال الطلب إلى تليكرام (${res.detail || res.reason || 'خطأ'})`,
          'error'
        );
      }
    } finally {
      setSendingId(null);
    }
  };

  const awardReferralBonusIfEligible = async (depositorPhone: string, depositAmount: number) => {
    if (referralBonusPct <= 0) return;
    let depositor = await idbGet<UserAccount>('users', depositorPhone);
    if (!depositor) {
      const cloudDep = await fetchCloudAccountOnly(depositorPhone);
      if (cloudDep) {
        depositor = cloudDep.account;
        await idbPut<UserAccount>('users', depositor);
      }
    }
    if (!depositor?.referredBy) return;

    const allUsers = await idbGetAll<UserAccount>('users');
    let inviter = allUsers.find(
      (u) => u.refCode === depositor.referredBy && u.phone !== depositor.phone
    );
    let inviterBalance = inviter ? (await getWallet(inviter.phone)).balance : 0;

    const cloudInviter = await findCloudInviterByCode(depositor.referredBy);
    if (cloudInviter && cloudInviter.account.phone !== depositor.phone) {
      inviter = cloudInviter.account;
      inviterBalance = cloudInviter.balance;
      await idbPut<UserAccount>('users', inviter);
      await idbPut('wallets', { id: inviter.phone, balance: inviterBalance });
    }
    if (!inviter) return;

    const bonus = Math.floor(depositAmount * (referralBonusPct / 100));
    if (bonus <= 0) return;

    const bonusRes = await adjustCloudBalanceAtomic(inviter.phone, bonus);
    if (bonusRes.ok) {
      await idbPut('wallets', { id: inviter.phone, balance: bonusRes.balance });
    } else {
      await setWalletBalance(inviter.phone, inviterBalance + bonus);
    }
    await recordTx(
      inviter.phone,
      'bonus',
      bonus,
      `مكافأة دعوة (${referralBonusPct}%) من إيداع ${depositor.name}`
    );

    const refs = await idbGetAll<Referral>('referrals');
    const refRow = refs.find(
      (r) => r.inviteePhone === depositor.phone && r.inviterCode === inviter.refCode
    );
    if (refRow) {
      const updatedRef: Referral = {
        ...refRow,
        commissionEarned: (refRow.commissionEarned || 0) + bonus,
      };
      await idbPut<Referral>('referrals', updatedRef);
      void pushReferralToCloud(updatedRef);
    }
  };

  const handleDecision = async (req: PaymentRequest, decision: 'approved' | 'rejected') => {
    if (busyId) return;
    sfx.click();
    setBusyId(req.id);
    const note = (notes[req.id] || '').trim().slice(0, 200);
    const decidedAt = Date.now();

    try {
      // Atomic guard: check latest cloud status first so the same request cannot be processed twice
      const cloudExisting = await fetchCloudPaymentRequest(req.id);
      if (cloudExisting) {
        if (cloudExisting.status !== 'pending') {
          await idbPut<PaymentRequest>('payment_requests', cloudExisting);
          await onRefresh();
          onToast('تم البت بهذا الطلب مسبقاً', 'info');
          return;
        }
        const ok = await decideCloudPaymentRequest(req.id, decision, note, decidedAt);
        if (!ok) {
          onToast('تعذر تحديث حالة الطلب في قاعدة البيانات', 'error');
          return;
        }
      } else {
        const localExisting = await idbGet<PaymentRequest>('payment_requests', req.id);
        if (!localExisting || localExisting.status !== 'pending') {
          onToast('تم البت بهذا الطلب مسبقاً', 'info');
          return;
        }
      }

      const updatedReq: PaymentRequest = {
        ...req,
        status: decision,
        adminNote: note || undefined,
        decidedAt,
      };
      await idbPut<PaymentRequest>('payment_requests', updatedReq);

      const getLatestBalance = async (phone: string): Promise<number> => {
        const cloudAcc = await fetchCloudAccountOnly(phone);
        if (cloudAcc) {
          await idbPut<UserAccount>('users', cloudAcc.account);
          await idbPut('wallets', { id: phone, balance: cloudAcc.balance });
          return cloudAcc.balance;
        }
        return (await getWallet(phone)).balance;
      };

      if (req.kind === 'deposit') {
        if (decision === 'approved') {
          const depRes = await adjustCloudBalanceAtomic(req.phone, req.amount);
          if (depRes.ok) {
            await idbPut('wallets', { id: req.phone, balance: depRes.balance });
          } else {
            const currentBal = await getLatestBalance(req.phone);
            await setWalletBalance(req.phone, currentBal + req.amount);
          }
          await recordTx(
            req.phone,
            'deposit',
            req.amount,
            `إيداع ${req.carrier || 'كرت'} (موافقة الإدارة)${note ? ` · ${note}` : ''}`,
            {
              voucher: req.voucher,
              rawVoucher: req.rawVoucher,
              carrier: req.carrier,
            }
          );
          await awardReferralBonusIfEligible(req.phone, req.amount);
          sfx.win();
          onToast(`تمت الموافقة وإضافة ${fmtIQD(req.amount)} لحساب ${req.phone}`, 'success');
        } else {
          onToast(`تم رفض طلب الإيداع لحساب ${req.phone}`, 'info');
        }
      } else {
        // withdraw: balance was already held/reserved when the user submitted the request
        if (decision === 'approved') {
          await recordTx(
            req.phone,
            'withdraw',
            -req.amount,
            `سحب صافي ${fmtIQD(req.netAmount)} إلى ${req.destination || '-'} (موافقة الإدارة)${note ? ` · ${note}` : ''}`
          );
          sfx.win();
          onToast(`تم اعتماد سحب ${fmtIQD(req.netAmount)} لحساب ${req.phone}`, 'success');
        } else {
          const refRes = await adjustCloudBalanceAtomic(req.phone, req.amount);
          if (refRes.ok) {
            await idbPut('wallets', { id: req.phone, balance: refRes.balance });
          } else {
            const currentBal = await getLatestBalance(req.phone);
            await setWalletBalance(req.phone, currentBal + req.amount);
          }
          await recordTx(
            req.phone,
            'admin_adjust',
            req.amount,
            `إرجاع مبلغ طلب سحب مرفوض${note ? ` · ${note}` : ''}`
          );
          onToast(`تم رفض طلب السحب وإرجاع ${fmtIQD(req.amount)} لحساب ${req.phone}`, 'info');
        }
      }

      void sendTelegramPaymentDecision(updatedReq);

      setNotes((prev) => {
        const next = { ...prev };
        delete next[req.id];
        return next;
      });
      await onRefresh();
      await onUpdated();
    } catch {
      onToast('حدث خطأ أثناء معالجة الطلب', 'error');
    } finally {
      setBusyId(null);
    }
  };

  const pendingOtpCount = otpRequests.filter(
    (o) => o.status === 'pending' && o.expiresAt > Date.now()
  ).length;

  return (
    <div className="space-y-4">
      {otpRequests.length > 0 && (
        <div className="studio-frame rounded-2xl p-4 space-y-3">
          <div className="flex items-center justify-between gap-2 flex-wrap">
            <h3 className="text-sm font-black text-sky-300 flex items-center gap-1.5">
              <Send className="w-4 h-4" />
              <span>
                أكواد التحقق المطلوبة عبر تليكرام ({pendingOtpCount} نشطة)
              </span>
            </h3>
            <span className="text-[11px] text-slate-400">
              تُرسل تلقائياً لبوت تليكرام الإدارة، أو اضغط لإعادة الإرسال
            </span>
          </div>
          <div className="space-y-2">
            {otpRequests.slice(0, 12).map((otp) => {
              const expired = Date.now() > otp.expiresAt;
              return (
                <div
                  key={otp.id}
                  className="bg-navy-950/90 rounded-xl px-3.5 py-2.5 border border-white/10 flex items-center justify-between gap-3 flex-wrap text-xs"
                >
                  <div className="space-y-0.5 min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      <strong className="text-white">{otp.userName}</strong>
                      <span className="font-mono text-sky-300">{otp.phone}</span>
                      <span className="text-slate-400">
                        {otp.purpose === 'register' ? 'تسجيل جديد' : 'استعادة رمز'}
                      </span>
                      <span
                        className={`font-bold ${
                          expired
                            ? 'text-rose-400'
                            : otp.status === 'sent'
                              ? 'text-emerald-400'
                              : 'text-amber-300'
                        }`}
                      >
                        {expired ? 'منتهي' : otp.status === 'sent' ? 'تم الإرسال' : 'بانتظار الإرسال'}
                      </span>
                    </div>
                    <div className="text-[11px] text-slate-400">
                      الكود:{' '}
                      <strong className="font-mono text-amber-300 tracking-widest">
                        {otp.code}
                      </strong>{' '}
                      · {new Date(otp.createdAt).toLocaleString('ar-IQ')}
                    </div>
                  </div>
                  <button
                    type="button"
                    disabled={sendingId === `otp-${otp.id}`}
                    onClick={() => void handleSendOtpTelegram(otp)}
                    className="px-3.5 py-2 rounded-xl bg-sky-500 hover:bg-sky-400 disabled:opacity-60 text-navy-950 font-black text-xs inline-flex items-center gap-1.5 shrink-0"
                  >
                    <Send className="w-3.5 h-3.5" />
                    <span>{sendingId === `otp-${otp.id}` ? 'جاري الإرسال...' : 'إرسال للبوت'}</span>
                  </button>
                </div>
              );
            })}
          </div>
        </div>
      )}

      <div className="surface-panel rounded-2xl p-4 space-y-4">
      <div className="flex items-center justify-between gap-2 flex-wrap">
        <div>
          <h3 className="text-sm sm:text-base font-black text-white">
            طلبات الإيداع والسحب ({pendingCount} بانتظار الموافقة)
          </h3>
          <p className="text-[11px] text-slate-400 mt-0.5">
            لا يُضاف الإيداع ولا يُعتمد السحب إلا بعد موافقة الإدارة، وفي حال رفض السحب يُرجع المبلغ
            تلقائياً لحساب اللاعب.
          </p>
        </div>
        <button
          type="button"
          onClick={() => void handleRefreshClick()}
          disabled={refreshing}
          className="px-3 py-2 rounded-xl bg-navy-950 hover:bg-navy-800 border border-white/15 text-xs font-bold text-sky-300 inline-flex items-center gap-1.5 disabled:opacity-50"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin' : ''}`} />
          <span>تحديث الطلبات</span>
        </button>
      </div>

      <div className="flex flex-col sm:flex-row gap-2">
        <div className="relative flex-1">
          <Search className="w-4 h-4 text-slate-400 absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="بحث برقم الهاتف، الاسم، رقم الكرت، أو المحفظة..."
            className="w-full bg-navy-950 border border-white/15 rounded-xl pr-9 pl-3 py-2 text-xs text-white outline-none focus:border-sky-400"
          />
        </div>
        <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar text-xs">
          {STATUS_TABS.map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setFilter(t.id)}
              className={`px-3 py-2 rounded-xl font-bold whitespace-nowrap shrink-0 transition-colors ${
                filter === t.id
                  ? 'bg-amber-400 text-navy-950'
                  : 'bg-navy-950 text-slate-300 border border-white/10 hover:text-white'
              }`}
            >
              {t.label}
              {t.id === 'pending' && pendingCount > 0 ? ` (${pendingCount})` : ''}
            </button>
          ))}
        </div>
      </div>

      {filtered.length === 0 ? (
        <div className="py-10 text-center text-xs text-slate-400">
          لا توجد طلبات مطابقة في هذا القسم.
        </div>
      ) : (
        <div className="space-y-3">
          {filtered.map((req) => {
            const st = STATUS_LABEL[req.status];
            const isBusy = busyId === req.id;
            return (
              <div
                key={req.id}
                className={`bg-navy-950/90 rounded-xl p-4 border space-y-3 ${
                  req.status === 'pending' ? 'border-amber-400/35' : 'border-white/10'
                }`}
              >
                <div className="flex items-start justify-between gap-3 flex-wrap">
                  <div className="space-y-1 min-w-0">
                    <div className="flex items-center gap-2 flex-wrap text-xs">
                      <strong
                        className={`font-black ${
                          req.kind === 'deposit' ? 'text-emerald-400' : 'text-amber-300'
                        }`}
                      >
                        {req.kind === 'deposit' ? 'طلب إيداع' : 'طلب سحب'}
                      </strong>
                      <span aria-hidden="true" className="text-slate-600">
                        ·
                      </span>
                      <span className="font-bold text-white">{req.userName}</span>
                      <span className="font-mono text-sky-300">{req.phone}</span>
                      <span aria-hidden="true" className="text-slate-600">
                        ·
                      </span>
                      <span className={`font-black ${st.color}`}>{st.text}</span>
                    </div>

                    <div className="text-[11px] text-slate-300 flex items-center gap-2 flex-wrap">
                      {req.kind === 'deposit' ? (
                        <>
                          <span>الشركة: {req.carrier || '-'}</span>
                          <span aria-hidden="true">·</span>
                          <span>
                            الكرت:{' '}
                            <strong dir="ltr" className="font-mono text-white">
                              {req.rawVoucher || req.voucher || '-'}
                            </strong>
                          </span>
                        </>
                      ) : (
                        <>
                          <span>
                            المحفظة المستلمة:{' '}
                            <strong dir="ltr" className="font-mono text-white">
                              {req.destination || '-'}
                            </strong>
                          </span>
                          <span aria-hidden="true">·</span>
                          <span>
                            العمولة:{' '}
                            <span className="font-mono text-slate-200">{fmtIQD(req.fee)}</span>
                          </span>
                          <span aria-hidden="true">·</span>
                          <span>
                            الصافي للتحويل:{' '}
                            <strong className="font-mono text-amber-300">
                              {fmtIQD(req.netAmount)}
                            </strong>
                          </span>
                        </>
                      )}
                    </div>

                    <div className="text-[11px] text-slate-400 tabular-nums">
                      تاريخ الطلب: {new Date(req.createdAt).toLocaleString('ar-IQ')}
                      {req.decidedAt && (
                        <>
                          {' '}
                          · قرار الإدارة: {new Date(req.decidedAt).toLocaleString('ar-IQ')}
                        </>
                      )}
                    </div>
                  </div>

                  <div className="text-left shrink-0">
                    <div className="text-[10px] text-slate-400">
                      {req.kind === 'deposit' ? 'مبلغ الشحن' : 'المبلغ المحجوز'}
                    </div>
                    <div
                      dir="ltr"
                      className={`text-base font-black font-mono tabular-nums ${
                        req.kind === 'deposit' ? 'text-emerald-400' : 'text-amber-300'
                      }`}
                    >
                      {fmtIQD(req.amount)}
                    </div>
                  </div>
                </div>

                {req.status === 'pending' ? (
                  <div className="pt-2 border-t border-white/10 flex flex-col sm:flex-row gap-2">
                    <input
                      type="text"
                      value={notes[req.id] || ''}
                      onChange={(e) =>
                        setNotes((prev) => ({ ...prev, [req.id]: e.target.value }))
                      }
                      placeholder="ملاحظة الإدارة (اختياري، مثل سبب الرفض)"
                      maxLength={200}
                      className="flex-1 bg-navy-900 border border-white/15 rounded-xl px-3 py-2 text-xs text-white outline-none focus:border-sky-400"
                    />
                    <div className="flex items-center gap-2 shrink-0">
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => void handleDecision(req, 'approved')}
                        className="px-4 py-2 rounded-xl bg-emerald-500 hover:bg-emerald-400 disabled:opacity-60 text-navy-950 font-black text-xs inline-flex items-center gap-1"
                      >
                        <Check className="w-3.5 h-3.5" />
                        <span>
                          {req.kind === 'deposit'
                            ? 'موافقة وإضافة الرصيد'
                            : 'موافقة وتأكيد التحويل'}
                        </span>
                      </button>
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => void handleDecision(req, 'rejected')}
                        className="px-3.5 py-2 rounded-xl bg-rose-500/20 hover:bg-rose-500/30 disabled:opacity-60 border border-rose-400/35 text-rose-200 font-bold text-xs inline-flex items-center gap-1"
                      >
                        <XCircle className="w-3.5 h-3.5" />
                        <span>{req.kind === 'deposit' ? 'رفض' : 'رفض وإرجاع'}</span>
                      </button>
                      <button
                        type="button"
                        disabled={sendingId === `pay-${req.id}`}
                        onClick={() => void handleSendPaymentTelegram(req)}
                        className="px-3 py-2 rounded-xl bg-sky-500/15 hover:bg-sky-500/25 disabled:opacity-60 border border-sky-400/35 text-sky-300 font-bold text-xs inline-flex items-center gap-1"
                        title="إرسال تفاصيل الطلب إلى بوت تليكرام الإدارة"
                      >
                        <Send className="w-3.5 h-3.5" />
                        <span>إرسال للبوت</span>
                      </button>
                    </div>
                  </div>
                ) : (
                  <div className="pt-2 border-t border-white/5 flex items-center justify-between gap-2 flex-wrap">
                    <div className="text-[11px] text-sky-200">
                      {req.adminNote ? `ملاحظة الإدارة: ${req.adminNote}` : 'تم البت بالطلب'}
                    </div>
                    <button
                      type="button"
                      disabled={sendingId === `pay-${req.id}`}
                      onClick={() => void handleSendPaymentTelegram(req)}
                      className="px-3 py-1.5 rounded-lg bg-sky-500/15 hover:bg-sky-500/25 disabled:opacity-60 border border-sky-400/30 text-sky-300 font-bold text-[11px] inline-flex items-center gap-1 shrink-0"
                    >
                      <Send className="w-3.5 h-3.5" />
                      <span>إرسال للبوت</span>
                    </button>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
      </div>
    </div>
  );
}
