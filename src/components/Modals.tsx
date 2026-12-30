import { useRef, useState } from 'react';
import {
  ArrowDownToLine,
  Camera,
  CheckCircle2,
  Clock,
  Copy,
  Gift,
  Link2,
  Plus,
  RefreshCw,
  Trash2,
  X,
} from 'lucide-react';
import type { CarrierType, PaymentRequest, Referral, Transaction, UserAccount } from '../types';
import {
  MIN_WITHDRAW,
  WITHDRAW_FEE_RATE,
  fmtIQD,
  getWallet,
  idbGetAll,
  idbPut,
  setWalletBalance,
  sfx,
  validateVoucherAlgorithm,
} from '../lib/db';
import {
  adjustCloudBalanceAtomic,
  createCloudPaymentRequest,
  loadCloudPaymentRequests,
} from '../lib/cloudSync';
import {
  sendTelegramDepositRequest,
  sendTelegramWithdrawRequest,
} from '../lib/telegram';
import { compressAvatarFile, saveProfileAvatar } from '../lib/avatar';
import { PlayerAvatar } from './PlayerAvatar';

interface DepositModalProps {
  phone: string;
  userName: string;
  minDeposit?: number;
  referralBonusPct?: number;
  onClose: () => void;
  onUpdated: () => Promise<void>;
  onToast: (msg: string, type?: 'info' | 'success' | 'error') => void;
}

export function DepositModal({
  phone,
  userName,
  minDeposit = 1000,
  referralBonusPct = 5,
  onClose,
  onUpdated,
  onToast,
}: DepositModalProps) {
  const [carrier, setCarrier] = useState<CarrierType>('Asiacell');
  const [voucher, setVoucher] = useState('');
  const [amount, setAmount] = useState(Math.max(10000, minDeposit));
  const [busy, setBusy] = useState(false);
  const [submittedReq, setSubmittedReq] = useState<PaymentRequest | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy) return;
    sfx.click();
    const rawVoucher = voucher.trim().replace(/\s+/g, '');
    const parsedAmount = Math.floor(Number(amount) || 0);
    if (parsedAmount < minDeposit || parsedAmount > 5000000) {
      onToast(`مبلغ الشحن يجب أن يكون بين ${fmtIQD(minDeposit)} و 5,000,000 IQD`, 'error');
      return;
    }
    const check = validateVoucherAlgorithm(carrier, rawVoucher);
    if (!check.ok) {
      onToast(check.reason, 'error');
      return;
    }
    setBusy(true);
    try {
      const [txs, localReqs, cloudReqs] = await Promise.all([
        idbGetAll<Transaction>('transactions'),
        idbGetAll<PaymentRequest>('payment_requests'),
        loadCloudPaymentRequests(),
      ]);
      const alreadyCompleted = txs.some(
        (t) =>
          t.type === 'deposit' && (t.voucher === check.voucher || t.rawVoucher === rawVoucher)
      );
      const allReqs = [...localReqs, ...cloudReqs];
      const alreadyRequested = allReqs.some(
        (r) =>
          r.kind === 'deposit' &&
          r.status !== 'rejected' &&
          (r.voucher === check.voucher || r.rawVoucher === rawVoucher)
      );
      if (alreadyCompleted || alreadyRequested) {
        onToast('هذا الكرت مستخدم أو قيد المراجعة مسبقاً', 'error');
        return;
      }

      const req: PaymentRequest = {
        id: `req_dep_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
        phone,
        userName: userName.trim().slice(0, 80) || 'لاعب',
        kind: 'deposit',
        status: 'pending',
        amount: parsedAmount,
        fee: 0,
        netAmount: parsedAmount,
        carrier,
        voucher: check.voucher,
        rawVoucher,
        createdAt: Date.now(),
      };
      await idbPut<PaymentRequest>('payment_requests', req);
      void sendTelegramDepositRequest(req);
      await createCloudPaymentRequest(req).catch((err) => {
        console.warn('Cloud deposit request skipped:', err);
      });
      await onUpdated();
      sfx.win();
      setSubmittedReq(req);
      onToast('سيتم موافقه على طلب قريبا', 'success');
    } catch {
      onToast('تعذر إرسال طلب الإيداع، يرجى المحاولة مجدداً', 'error');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-black/75 flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      onClick={onClose}
    >
      <div
        className="surface-panel w-full max-w-md rounded-2xl p-5 space-y-4"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between">
          <h3 className="font-black text-base text-white">شحن الرصيد (IQD)</h3>
          <button
            type="button"
            onClick={onClose}
            className="text-slate-300 hover:text-white p-1"
            aria-label="إغلاق"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {submittedReq ? (
          <div className="space-y-4">
            <div className="rounded-xl bg-emerald-500/10 border border-emerald-400/30 p-4 text-center space-y-1.5">
              <CheckCircle2 className="w-8 h-8 text-emerald-400 mx-auto" />
              <div className="font-black text-sm text-white">تم تسجيل طلب الإيداع بنجاح</div>
              <div className="text-xs text-slate-300">
                المبلغ:{' '}
                <strong className="font-mono text-emerald-300">
                  {fmtIQD(submittedReq.amount)}
                </strong>{' '}
                · {submittedReq.carrier}
              </div>
              <div className="text-[11px] text-sky-200">
                سيتم موافقه على طلب قريبا
              </div>
              <div className="text-[11px] text-slate-400 font-mono">{submittedReq.id}</div>
            </div>

            <button
              type="button"
              onClick={onClose}
              className="w-full py-2.5 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-navy-950 font-black text-sm"
            >
              تم / إغلاق
            </button>
          </div>
        ) : (
          <>
            <div className="rounded-xl bg-amber-400/10 border border-amber-300/30 px-3.5 py-2.5 text-[11px] text-amber-100 leading-relaxed flex items-start gap-2">
              <Clock className="w-4 h-4 text-amber-300 shrink-0 mt-0.5" />
              <span>
                تتم إضافة الرصيد (ومكافأة الدعوة {referralBonusPct}%) بعد مراجعة وموافقة الإدارة
                على رقم الكرت.
              </span>
            </div>

            <form onSubmit={handleSubmit} className="space-y-3.5">
          <div className="grid grid-cols-2 gap-2 text-xs font-black">
            <button
              type="button"
              onClick={() => setCarrier('Asiacell')}
              className={`py-2.5 rounded-xl transition-colors ${
                carrier === 'Asiacell'
                  ? 'bg-rose-600 text-white'
                  : 'bg-navy-950 text-slate-300 border border-white/10'
              }`}
            >
              آسياسيل
            </button>
            <button
              type="button"
              onClick={() => setCarrier('Zain Iraq')}
              className={`py-2.5 rounded-xl transition-colors ${
                carrier === 'Zain Iraq'
                  ? 'bg-sky-500 text-navy-950'
                  : 'bg-navy-950 text-slate-300 border border-white/10'
              }`}
            >
              زين العراق
            </button>
          </div>

          <div className="space-y-1">
            <label className="text-xs text-slate-300 font-bold block">
              رقم الكرت (10 إلى 16 رقماً)
            </label>
            <input
              type="text"
              dir="ltr"
              value={voucher}
              onChange={(e) => setVoucher(e.target.value)}
              placeholder="98765432101234"
              className="w-full bg-navy-950 border border-white/15 rounded-xl px-3 py-2.5 text-sm text-white font-mono outline-none focus:border-sky-400"
            />
          </div>

          <div className="space-y-1.5">
            <label className="text-xs text-slate-300 font-bold block">مبلغ الشحن (د.ع)</label>
            <input
              type="number"
              min={1000}
              max={5000000}
              step={1000}
              value={amount}
              onChange={(e) => setAmount(Number(e.target.value))}
              className="w-full bg-navy-950 border border-white/15 rounded-xl px-3 py-2.5 text-sm text-white font-mono tabular-nums outline-none focus:border-sky-400"
            />
            <div className="grid grid-cols-4 gap-1.5 text-[11px] font-mono">
              {[5000, 10000, 25000, 50000].map((preset) => (
                <button
                  key={preset}
                  type="button"
                  onClick={() => setAmount(preset)}
                  className="bg-navy-800 hover:bg-navy-700 border border-white/10 rounded-lg py-1.5 text-slate-200 tabular-nums"
                >
                  {preset.toLocaleString('en-US')}
                </button>
              ))}
            </div>
          </div>

          <button
            type="submit"
            disabled={busy}
            className="w-full bg-emerald-500 hover:bg-emerald-400 disabled:opacity-60 text-navy-950 font-black text-sm py-2.5 rounded-xl transition-colors"
          >
            {busy ? 'جارٍ الإرسال...' : 'إرسال طلب الإيداع'}
          </button>
        </form>
          </>
        )}
      </div>
    </div>
  );
}

interface WithdrawModalProps {
  phone: string;
  userName: string;
  balance: number;
  minWithdraw?: number;
  feePct?: number;
  onClose: () => void;
  onUpdated: () => Promise<void>;
  onToast: (msg: string, type?: 'info' | 'success' | 'error') => void;
}

const WITHDRAW_METHODS = ['زين كاش', 'آسيا حوالة', 'ماستر كارد', 'فاست باي'] as const;
const QUICK_WITHDRAW_AMOUNTS = [5000, 10000, 25000, 50000];

function fmtDinar(n: number): string {
  return `${Math.max(0, Math.floor(Number(n) || 0)).toLocaleString('en-US')} د.ع`;
}

export function WithdrawModal({
  phone,
  userName,
  balance,
  minWithdraw = MIN_WITHDRAW,
  feePct = Math.round(WITHDRAW_FEE_RATE * 100),
  onClose,
  onUpdated,
  onToast,
}: WithdrawModalProps) {
  const [method, setMethod] = useState<(typeof WITHDRAW_METHODS)[number]>('زين كاش');
  const [dest, setDest] = useState('');
  const [amount, setAmount] = useState(Math.max(5000, minWithdraw));
  const [busy, setBusy] = useState(false);
  const [submittedReq, setSubmittedReq] = useState<PaymentRequest | null>(null);

  const effectiveFeePct = Math.max(0, Math.min(50, Number.isFinite(feePct) ? feePct : 5));
  const parsed = Math.max(0, Math.floor(Number(amount) || 0));
  const fee = Math.floor(parsed * (effectiveFeePct / 100));
  const net = Math.max(0, parsed - fee);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy) return;
    sfx.click();
    const cleanDest = dest.trim();
    if (!cleanDest) {
      onToast('أدخل رقم المحفظة أو البطاقة المستلمة', 'error');
      return;
    }
    if (parsed < minWithdraw) {
      onToast(`الحد الأدنى للسحب ${fmtDinar(minWithdraw)}`, 'error');
      return;
    }
    if (parsed > balance) {
      onToast('الرصيد غير كافٍ', 'error');
      return;
    }
    setBusy(true);
    try {
      const wallet = await getWallet(phone);
      if (wallet.balance < parsed) {
        onToast('الرصيد غير كافٍ', 'error');
        return;
      }
      const combinedDestination = `${method} · ${cleanDest}`.slice(0, 60);
      const req: PaymentRequest = {
        id: `req_wdr_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
        phone,
        userName: userName.trim().slice(0, 80) || 'لاعب',
        kind: 'withdraw',
        status: 'pending',
        amount: parsed,
        fee,
        netAmount: net,
        destination: combinedDestination,
        createdAt: Date.now(),
      };
      // Reserve requested balance atomically on the unified server so concurrent/stale devices cannot double-spend
      const holdRes = await adjustCloudBalanceAtomic(phone, -parsed, { requireSufficient: true });
      if (holdRes.ok) {
        await idbPut('wallets', { id: phone, balance: holdRes.balance });
      } else if (holdRes.reason === 'insufficient_funds') {
        await idbPut('wallets', { id: phone, balance: holdRes.balance });
        onToast('الرصيد غير كافٍ', 'error');
        return;
      } else {
        await setWalletBalance(phone, wallet.balance - parsed);
      }

      const savedToCloud = await createCloudPaymentRequest(req)
        .then(() => true)
        .catch((err) => {
          console.warn('Cloud withdraw request failed:', err);
          return false;
        });

      if (holdRes.ok && !savedToCloud) {
        // Refund held balance immediately if the request failed to save in Firestore
        const refundRes = await adjustCloudBalanceAtomic(phone, parsed);
        if (refundRes.ok) {
          await idbPut('wallets', { id: phone, balance: refundRes.balance });
        }
        onToast('تعذر إرسال طلب السحب، تم إرجاع المبلغ لحسابك', 'error');
        return;
      }

      await idbPut<PaymentRequest>('payment_requests', req);
      void sendTelegramWithdrawRequest(req);
      await onUpdated();
      sfx.win();
      setSubmittedReq(req);
      onToast('سيتم موافقه على طلب قريبا', 'success');
    } catch {
      onToast('تعذر إرسال طلب السحب، يرجى المحاولة مجدداً', 'error');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-black/75 flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      onClick={onClose}
    >
      <div
        className="surface-panel w-full max-w-md rounded-2xl p-5 space-y-4 max-h-[92vh] overflow-y-auto"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between">
          <h3 className="font-black text-base text-white flex items-center gap-2">
            <ArrowDownToLine className="w-4 h-4 text-amber-300" />
            <span>سحب الأرباح (استقطاع {effectiveFeePct}%)</span>
          </h3>
          <button
            type="button"
            onClick={onClose}
            className="text-slate-300 hover:text-white p-1"
            aria-label="إغلاق"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {submittedReq ? (
          <div className="space-y-4">
            <div className="rounded-xl bg-emerald-500/10 border border-emerald-400/30 p-4 text-center space-y-2">
              <CheckCircle2 className="w-8 h-8 text-emerald-400 mx-auto" />
              <div className="font-black text-sm text-white">تم تسجيل طلب السحب وحجز المبلغ</div>
              <div className="rounded-lg bg-navy-950/80 border border-white/10 p-2.5 text-xs space-y-1">
                <div className="flex justify-between">
                  <span className="text-slate-400">المبلغ المطلوب</span>
                  <span className="font-mono text-white">{fmtDinar(submittedReq.amount)}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-400">استقطاع {effectiveFeePct}%</span>
                  <span className="font-mono text-rose-300">-{fmtDinar(submittedReq.fee)}</span>
                </div>
                <div className="flex justify-between pt-1 border-t border-white/10 font-black">
                  <span className="text-slate-200">الصافي للتحويل</span>
                  <span className="font-mono text-emerald-400">{fmtDinar(submittedReq.netAmount)}</span>
                </div>
              </div>
              <div className="text-xs text-slate-300">
                إلى: <span className="font-mono text-white">{submittedReq.destination}</span>
              </div>
              <div className="text-[11px] text-sky-200">
                سيتم موافقه على طلب قريبا
              </div>
              <div className="text-[10px] text-slate-500 font-mono">{submittedReq.id}</div>
            </div>

            <button
              type="button"
              onClick={onClose}
              className="w-full crash-orange-btn text-white font-black text-sm py-2.5 rounded-xl"
            >
              تم / إغلاق
            </button>
          </div>
        ) : (
          <>
            <div className="bg-navy-950 rounded-xl px-3.5 py-2.5 flex items-center justify-between text-xs border border-white/5">
              <span className="text-slate-400">الرصيد المتاح للسحب</span>
              <strong className="font-mono tabular-nums text-emerald-400">
                {fmtDinar(balance)}
              </strong>
            </div>

            <div className="rounded-xl bg-amber-400/10 border border-amber-300/30 px-3.5 py-2.5 text-[11px] text-amber-100 leading-relaxed flex items-start gap-2">
              <Clock className="w-4 h-4 text-amber-300 shrink-0 mt-0.5" />
              <span>
                يُستقطع <strong>{effectiveFeePct}%</strong> عمولة تحويل عند كل عملية سحب، ويُحجز المبلغ لحين موافقة الإدارة. في حال الرفض يُرجع كاملاً لرصيدك.
              </span>
            </div>

            <form onSubmit={handleSubmit} className="space-y-3.5">
              <div className="space-y-1.5">
                <label className="text-xs text-slate-300 font-bold block">طريقة الاستلام</label>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5">
                  {WITHDRAW_METHODS.map((m) => (
                    <button
                      key={m}
                      type="button"
                      onClick={() => {
                        sfx.click();
                        setMethod(m);
                      }}
                      className={`py-2 px-2 rounded-xl text-[11px] font-bold border transition ${
                        method === m
                          ? 'bg-amber-400 text-navy-950 border-amber-300'
                          : 'bg-navy-950 text-slate-300 border-white/10 hover:border-white/25'
                      }`}
                    >
                      {m}
                    </button>
                  ))}
                </div>
              </div>

              <div className="space-y-1">
                <label className="text-xs text-slate-300 font-bold block">
                  رقم المحفظة أو البطاقة ({method})
                </label>
                <input
                  type="text"
                  dir="ltr"
                  value={dest}
                  onChange={(e) => setDest(e.target.value)}
                  placeholder="07701234567"
                  className="w-full bg-navy-950 border border-white/15 rounded-xl px-3 py-2.5 text-sm text-white font-mono outline-none focus:border-amber-400"
                />
              </div>

              <div className="space-y-1.5">
                <label className="text-xs text-slate-300 font-bold block">
                  مبلغ السحب (الحد الأدنى {fmtDinar(minWithdraw)})
                </label>
                <input
                  type="number"
                  min={minWithdraw}
                  step={250}
                  value={amount}
                  onChange={(e) => setAmount(Number(e.target.value))}
                  className="w-full bg-navy-950 border border-white/15 rounded-xl px-3 py-2.5 text-sm text-white font-mono tabular-nums outline-none focus:border-amber-400"
                />
                <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pt-0.5">
                  {QUICK_WITHDRAW_AMOUNTS.map((q) => (
                    <button
                      key={q}
                      type="button"
                      onClick={() => {
                        sfx.click();
                        setAmount(q);
                      }}
                      className={`shrink-0 px-2.5 py-1.5 rounded-lg text-[11px] font-bold border whitespace-nowrap transition ${
                        parsed === q
                          ? 'bg-sky-400 text-navy-950 border-sky-300'
                          : 'bg-navy-950 text-slate-300 border-white/10 hover:border-white/25'
                      }`}
                    >
                      {fmtDinar(q)}
                    </button>
                  ))}
                  {balance >= minWithdraw && (
                    <button
                      type="button"
                      onClick={() => {
                        sfx.click();
                        setAmount(Math.floor(balance));
                      }}
                      className="shrink-0 px-2.5 py-1.5 rounded-lg text-[11px] font-black border border-emerald-400/40 bg-emerald-500/15 text-emerald-300 hover:bg-emerald-500/25 whitespace-nowrap"
                    >
                      الكل
                    </button>
                  )}
                </div>
              </div>

              <div className="bg-navy-950/90 rounded-xl px-3.5 py-3 text-xs space-y-1.5 border border-white/10">
                <div className="flex items-center justify-between">
                  <span className="text-slate-400">المبلغ المطلوب</span>
                  <span className="font-mono font-bold text-white tabular-nums">{fmtDinar(parsed)}</span>
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-rose-300 font-bold">استقطاع العمولة ({effectiveFeePct}%)</span>
                  <span className="font-mono font-bold text-rose-400 tabular-nums">-{fmtDinar(fee)}</span>
                </div>
                <div className="flex items-center justify-between pt-1.5 border-t border-white/10">
                  <span className="text-slate-200 font-black">الصافي الذي سيصلك</span>
                  <span className="text-emerald-400 font-black text-sm font-mono tabular-nums">
                    {fmtDinar(net)}
                  </span>
                </div>
              </div>

              <button
                type="submit"
                disabled={busy}
                className="w-full crash-orange-btn text-white font-black text-sm py-3 rounded-xl flex items-center justify-center gap-2 disabled:opacity-60 shadow-lg"
              >
                <ArrowDownToLine className="w-4 h-4" />
                <span>{busy ? 'جارٍ إرسال الطلب...' : `تأكيد سحب ${fmtDinar(net)} (صافي)`}</span>
              </button>
            </form>
          </>
        )}
      </div>
    </div>
  );
}

interface ReferralModalProps {
  account: UserAccount;
  userAvatar?: string;
  onAvatarChange?: (nextAvatar: string) => void;
  refCount: number;
  refEarnings: number;
  refList: Referral[];
  bonusPct?: number;
  withdrawFeePct?: number;
  onClose: () => void;
  onOpenDeposit?: () => void;
  onOpenWithdraw?: () => void;
  onOpenHistory: () => void;
  onLogout: () => void;
  onToast: (msg: string, type?: 'info' | 'success' | 'error') => void;
}

export function ReferralModal({
  account,
  userAvatar = '',
  onAvatarChange,
  refCount,
  refEarnings,
  refList,
  bonusPct = 5,
  withdrawFeePct = 5,
  onClose,
  onOpenDeposit,
  onOpenWithdraw,
  onOpenHistory,
  onLogout,
  onToast,
}: ReferralModalProps) {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [savingAvatar, setSavingAvatar] = useState(false);

  const handleAvatarSelected = async (file: File | undefined) => {
    if (!file || savingAvatar) return;
    setSavingAvatar(true);
    try {
      const compressed = await compressAvatarFile(file);
      const res = await saveProfileAvatar(account.phone, compressed);
      onAvatarChange?.(res.ok ? res.avatar : compressed);
      sfx.click();
      onToast(res.ok ? 'تم تحديث صورة البروفايل بنجاح' : 'تم حفظ الصورة محلياً', res.ok ? 'success' : 'info');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'تعذر تحميل الصورة', 'error');
    } finally {
      setSavingAvatar(false);
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  const handleRemoveAvatar = async () => {
    if (savingAvatar) return;
    setSavingAvatar(true);
    try {
      await saveProfileAvatar(account.phone, '');
      onAvatarChange?.('');
      sfx.click();
      onToast('تم حذف صورة البروفايل', 'info');
    } finally {
      setSavingAvatar(false);
    }
  };

  const inviteLink =
    typeof window !== 'undefined'
      ? `${window.location.origin}/?ref=${account.refCode}`
      : `/?ref=${account.refCode}`;

  const copyText = async (value: string, label: string) => {
    sfx.click();
    try {
      await navigator.clipboard.writeText(value);
      onToast(`تم نسخ ${label}`, 'success');
    } catch {
      onToast('تعذر النسخ التلقائي، يرجى النسخ يدوياً', 'info');
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-black/75 flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      onClick={onClose}
    >
      <div
        className="surface-panel w-full max-w-md rounded-2xl p-5 space-y-4 max-h-[90vh] overflow-y-auto"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between">
          <h3 className="font-black text-base text-white flex items-center gap-2">
            <Gift className="w-4 h-4 text-amber-300" />
            <span>الحساب ودعوة الأصدقاء</span>
          </h3>
          <button
            type="button"
            onClick={onClose}
            className="text-slate-300 hover:text-white p-1"
            aria-label="إغلاق"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="flex items-center gap-3.5 pb-3 border-b border-white/10">
          <div className="relative shrink-0">
            <PlayerAvatar name={account.name} avatar={userAvatar} size="lg" />
            <button
              type="button"
              disabled={savingAvatar}
              onClick={() => fileInputRef.current?.click()}
              className="absolute -bottom-1 -left-1 w-7 h-7 rounded-full bg-amber-400 hover:bg-amber-300 text-navy-950 border-2 border-[#0e223d] flex items-center justify-center shadow-md transition-colors disabled:opacity-60"
              aria-label="تغيير صورة البروفايل"
              title="تغيير الصورة"
            >
              <Camera className="w-3.5 h-3.5" />
            </button>
            <input
              ref={fileInputRef}
              type="file"
              accept="image/jpeg,image/png,image/webp"
              className="hidden"
              onChange={(e) => void handleAvatarSelected(e.target.files?.[0])}
            />
          </div>
          <div className="min-w-0 flex-1 space-y-1 text-xs">
            <div className="text-sm font-black text-white truncate">{account.name}</div>
            <div className="text-slate-400 font-mono tabular-nums">{account.phone}</div>
            <div className="flex items-center gap-2 flex-wrap pt-0.5">
              <button
                type="button"
                disabled={savingAvatar}
                onClick={() => fileInputRef.current?.click()}
                className="text-[11px] font-bold text-amber-300 hover:text-amber-200 underline underline-offset-2 disabled:opacity-60"
              >
                {savingAvatar ? 'جارٍ الحفظ...' : userAvatar ? 'تغيير الصورة' : 'إضافة صورة بروفايل'}
              </button>
              {userAvatar && (
                <button
                  type="button"
                  disabled={savingAvatar}
                  onClick={() => void handleRemoveAvatar()}
                  className="text-[11px] font-bold text-rose-300 hover:text-rose-200 inline-flex items-center gap-1 disabled:opacity-60"
                >
                  <Trash2 className="w-3 h-3" />
                  <span>حذف</span>
                </button>
              )}
            </div>
          </div>
        </div>

        <div className="rounded-xl bg-emerald-500/10 border border-emerald-400/25 p-3.5 text-xs text-emerald-100 leading-relaxed">
          شارك رابط الدعوة أو الكود الخاص بك مع أصدقائك واربح{' '}
          <strong className="text-amber-300 font-mono">{bonusPct}%</strong> من قيمة كل عملية إيداع
          يقومون بها مباشرة في رصيدك.
        </div>

        <div className="grid grid-cols-2 gap-2.5 text-center">
          <div className="bg-navy-950 rounded-xl p-3 border border-white/5">
            <div className="text-[11px] text-slate-400">الأصدقاء المدعوون</div>
            <div className="text-xl font-black text-white font-mono tabular-nums mt-0.5">
              {refCount}
            </div>
          </div>
          <div className="bg-navy-950 rounded-xl p-3 border border-white/5">
            <div className="text-[11px] text-slate-400">أرباح الدعوات ({bonusPct}%)</div>
            <div className="text-sm font-black text-emerald-400 font-mono tabular-nums mt-1.5 truncate">
              {fmtIQD(refEarnings)}
            </div>
          </div>
        </div>

        {/* Invite Code */}
        <div className="bg-navy-950 rounded-xl p-3.5 space-y-2 border border-white/10">
          <div className="text-[11px] text-slate-400">كود الدعوة الخاص بك</div>
          <div className="flex items-center justify-between gap-2">
            <span className="text-lg font-black text-emerald-400 font-mono tracking-wider">
              {account.refCode}
            </span>
            <button
              type="button"
              onClick={() => void copyText(account.refCode, 'كود الدعوة')}
              className="px-3 py-1.5 rounded-lg bg-sky-400 hover:bg-sky-300 text-navy-950 font-black text-xs inline-flex items-center gap-1"
            >
              <Copy className="w-3.5 h-3.5" />
              <span>نسخ</span>
            </button>
          </div>
        </div>

        {/* Shareable Invite Link */}
        <div className="bg-navy-950 rounded-xl p-3.5 space-y-2 border border-white/10">
          <div className="text-[11px] text-slate-400 flex items-center gap-1">
            <Link2 className="w-3.5 h-3.5 text-sky-300" />
            <span>رابط الدعوة المباشر</span>
          </div>
          <div
            dir="ltr"
            className="text-[11px] font-mono text-slate-200 bg-navy-900 rounded-lg px-2.5 py-2 truncate border border-white/5"
          >
            {inviteLink}
          </div>
          <button
            type="button"
            onClick={() => void copyText(inviteLink, 'رابط الدعوة')}
            className="w-full bg-emerald-500 hover:bg-emerald-400 text-navy-950 font-black text-xs py-2.5 rounded-xl flex items-center justify-center gap-1.5 transition-colors"
          >
            <Link2 className="w-4 h-4" />
            <span>نسخ رابط الدعوة</span>
          </button>
        </div>

        {refList.length > 0 && (
          <div className="space-y-1.5">
            <div className="text-[11px] font-bold text-slate-300">قائمة المدعوين</div>
            <div className="bg-navy-950 rounded-xl divide-y divide-white/5 border border-white/10 max-h-32 overflow-y-auto text-xs">
              {refList.map((r) => (
                <div
                  key={r.id}
                  className="px-3 py-2 flex items-center justify-between gap-2"
                >
                  <span className="font-mono text-slate-200">{r.inviteePhone}</span>
                  <span className="font-mono font-bold text-emerald-400 tabular-nums">
                    +{fmtIQD(r.commissionEarned || 0)}
                  </span>
                </div>
              ))}
            </div>
          </div>
        )}

        {(onOpenDeposit || onOpenWithdraw) && (
          <div className="grid grid-cols-2 gap-2 text-xs font-black">
            {onOpenDeposit && (
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onOpenDeposit();
                }}
                className="py-2.5 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-navy-950 flex items-center justify-center gap-1.5"
              >
                <Plus className="w-4 h-4 stroke-[2.5]" />
                <span>إيداع رصيد</span>
              </button>
            )}
            {onOpenWithdraw && (
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onOpenWithdraw();
                }}
                className="py-2.5 rounded-xl bg-amber-400 hover:bg-amber-300 text-navy-950 flex items-center justify-center gap-1.5"
              >
                <ArrowDownToLine className="w-4 h-4 stroke-[2.5]" />
                <span>سحب ({withdrawFeePct}%)</span>
              </button>
            )}
          </div>
        )}

        <div className="grid grid-cols-2 gap-2 text-xs font-bold pt-1">
          <button
            type="button"
            onClick={() => {
              onClose();
              onOpenHistory();
            }}
            className="py-2.5 rounded-xl bg-navy-800 hover:bg-navy-700 text-slate-100 border border-white/10"
          >
            سجل العمليات
          </button>
          <button
            type="button"
            onClick={() => {
              onClose();
              onLogout();
            }}
            className="py-2.5 rounded-xl bg-rose-500/20 hover:bg-rose-500/30 text-rose-200 border border-rose-400/30"
          >
            تسجيل خروج
          </button>
        </div>
      </div>
    </div>
  );
}

interface HistoryModalProps {
  transactions: Transaction[];
  paymentRequests: PaymentRequest[];
  onRefreshRequests?: () => Promise<void>;
  onClose: () => void;
}

const REQUEST_STATUS_META: Record<
  PaymentRequest['status'],
  { label: string; className: string }
> = {
  pending: { label: 'قيد الانتظار', className: 'text-amber-300' },
  approved: { label: 'تمت الموافقة', className: 'text-emerald-400' },
  rejected: { label: 'مرفوض', className: 'text-rose-400' },
};

export function HistoryModal({
  transactions,
  paymentRequests,
  onRefreshRequests,
  onClose,
}: HistoryModalProps) {
  const [view, setView] = useState<'requests' | 'ledger'>('requests');
  const [refreshing, setRefreshing] = useState(false);

  const pendingCount = paymentRequests.filter((r) => r.status === 'pending').length;

  const handleRefresh = async () => {
    if (!onRefreshRequests || refreshing) return;
    setRefreshing(true);
    try {
      await onRefreshRequests();
    } finally {
      setRefreshing(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-black/75 flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      onClick={onClose}
    >
      <div
        className="surface-panel w-full max-w-lg rounded-2xl p-5 space-y-3 max-h-[84vh] flex flex-col"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between gap-2">
          <h3 className="font-black text-base text-white">السجل وطلبات الدفع</h3>
          <div className="flex items-center gap-1.5">
            {onRefreshRequests && view === 'requests' && (
              <button
                type="button"
                onClick={() => void handleRefresh()}
                disabled={refreshing}
                className="text-sky-300 hover:text-white p-1.5 rounded-lg bg-navy-950 border border-white/10 disabled:opacity-50"
                title="تحديث حالة الطلبات"
                aria-label="تحديث حالة الطلبات"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin' : ''}`} />
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              className="text-slate-300 hover:text-white p-1"
              aria-label="إغلاق"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        <div className="grid grid-cols-2 gap-1.5 text-xs font-bold">
          <button
            type="button"
            onClick={() => setView('requests')}
            className={`py-2 rounded-xl transition-colors ${
              view === 'requests'
                ? 'bg-amber-400 text-navy-950'
                : 'bg-navy-950 text-slate-300 border border-white/10'
            }`}
          >
            طلبات الإيداع والسحب{pendingCount > 0 ? ` (${pendingCount})` : ''}
          </button>
          <button
            type="button"
            onClick={() => setView('ledger')}
            className={`py-2 rounded-xl transition-colors ${
              view === 'ledger'
                ? 'bg-sky-400 text-navy-950'
                : 'bg-navy-950 text-slate-300 border border-white/10'
            }`}
          >
            سجل العمليات ({transactions.length})
          </button>
        </div>

        <div className="overflow-y-auto space-y-2 text-xs flex-1 pl-1">
          {view === 'requests' ? (
            paymentRequests.length === 0 ? (
              <div className="text-slate-400 py-8 text-center">
                لا توجد طلبات إيداع أو سحب بعد.
              </div>
            ) : (
              paymentRequests.map((r) => {
                const statusMeta = REQUEST_STATUS_META[r.status];
                return (
                  <div
                    key={r.id}
                    className="bg-navy-950 rounded-xl px-3.5 py-3 space-y-1.5 border border-white/5"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2 min-w-0">
                        <strong className="text-white">
                          {r.kind === 'deposit' ? 'طلب إيداع' : 'طلب سحب'}
                        </strong>
                        <span aria-hidden="true" className="text-slate-600">
                          ·
                        </span>
                        <span className={`font-black ${statusMeta.className}`}>
                          {statusMeta.label}
                        </span>
                      </div>
                      <span
                        dir="ltr"
                        className={`font-mono font-black tabular-nums shrink-0 ${
                          r.kind === 'deposit' ? 'text-emerald-400' : 'text-amber-300'
                        }`}
                      >
                        {fmtIQD(r.kind === 'deposit' ? r.amount : r.netAmount)}
                      </span>
                    </div>
                    <div className="text-[11px] text-slate-400 flex items-center justify-between gap-2 flex-wrap">
                      <span className="truncate">
                        {r.kind === 'deposit'
                          ? `${r.carrier || ''} ${r.rawVoucher ? `· ${r.rawVoucher}` : ''}`
                          : `إلى ${r.destination || '-'} (إجمالي ${fmtIQD(r.amount)})`}
                      </span>
                      <span className="tabular-nums shrink-0">
                        {new Date(r.createdAt).toLocaleString('ar-IQ')}
                      </span>
                    </div>
                    {r.adminNote && (
                      <div className="text-[11px] text-sky-200 pt-1 border-t border-white/5">
                        ملاحظة الإدارة: {r.adminNote}
                      </div>
                    )}
                  </div>
                );
              })
            )
          ) : transactions.length === 0 ? (
            <div className="text-slate-400 py-8 text-center">لا توجد عمليات مسجلة بعد.</div>
          ) : (
            transactions.map((t) => (
              <div
                key={t.id}
                className="bg-navy-950 rounded-xl px-3.5 py-3 flex items-center justify-between gap-3 border border-white/5"
              >
                <div className="min-w-0">
                  <div className="font-bold text-white truncate">{t.note}</div>
                  <div className="text-[11px] text-slate-400 tabular-nums">
                    {new Date(t.createdAt).toLocaleString('ar-IQ')}
                  </div>
                </div>
                <div
                  dir="ltr"
                  className={`font-mono font-bold tabular-nums shrink-0 ${
                    t.amount > 0
                      ? 'text-emerald-400'
                      : t.amount < 0
                        ? 'text-rose-400'
                        : 'text-slate-300'
                  }`}
                >
                  {t.amount > 0 ? '+' : ''}
                  {fmtIQD(t.amount)}
                </div>
              </div>
            ))
          )}
        </div>
      </div>
    </div>
  );
}

