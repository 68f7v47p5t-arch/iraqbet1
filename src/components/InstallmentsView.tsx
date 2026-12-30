import { useState } from 'react';
import type { InstallmentPlan } from '../types';
import {
  WEEKLY_PLAN_MS,
  WEEKLY_PLAN_RATE,
  fmtIQD,
  getWallet,
  idbGet,
  idbPut,
  recordTx,
  setWalletBalance,
  sfx,
} from '../lib/db';
import { adjustCloudBalanceAtomic, pushInstallmentToCloud } from '../lib/cloudSync';
import { sendTelegramInstallmentRequest } from '../lib/telegram';

interface InstallmentsViewProps {
  phone: string;
  userName?: string;
  plans: InstallmentPlan[];
  ratePct?: number;
  onUpdated: () => Promise<void>;
  onToast: (msg: string, type?: 'info' | 'success' | 'error') => void;
}

export function InstallmentsView({
  phone,
  userName,
  plans,
  ratePct = Math.round(WEEKLY_PLAN_RATE * 100),
  onUpdated,
  onToast,
}: InstallmentsViewProps) {
  const [principal, setPrincipal] = useState(10000);
  const [busy, setBusy] = useState(false);

  const effectiveRate = ratePct / 100;
  const parsed = Math.max(0, Math.floor(Number(principal) || 0));
  const profit = Math.floor(parsed * effectiveRate);
  const total = parsed + profit;

  const createPlan = async () => {
    if (busy) return;
    sfx.click();
    if (parsed < 5000) {
      onToast('الحد الأدنى لخطة الأقساط 5,000 IQD', 'error');
      return;
    }
    setBusy(true);
    try {
      const dedRes = await adjustCloudBalanceAtomic(phone, -parsed, { requireSufficient: true });
      if (dedRes.ok) {
        await idbPut('wallets', { id: phone, balance: dedRes.balance });
      } else if (dedRes.reason === 'insufficient_funds') {
        await idbPut('wallets', { id: phone, balance: dedRes.balance });
        onToast('الرصيد غير كافٍ لتفعيل الخطة', 'error');
        return;
      } else {
        const wallet = await getWallet(phone);
        if (wallet.balance < parsed) {
          onToast('الرصيد غير كافٍ لتفعيل الخطة', 'error');
          return;
        }
        await setWalletBalance(phone, wallet.balance - parsed);
      }
      const now = Date.now();
      const plan: InstallmentPlan = {
        id: `plan_${phone}_${now}`,
        phone,
        principal: parsed,
        rate: effectiveRate,
        profit,
        totalAmount: total,
        createdAt: now,
        dueAt: now + WEEKLY_PLAN_MS,
        status: 'locked',
      };
      await idbPut('installments', plan);
      let synced = await pushInstallmentToCloud(phone, plan);
      if (!synced) {
        await new Promise((r) => setTimeout(r, 450));
        synced = await pushInstallmentToCloud(phone, plan);
      }
      void sendTelegramInstallmentRequest(plan, userName);
      await recordTx(phone, 'installment_lock', -parsed, `حجز خطة أسبوعية ${ratePct}%`);
      await onUpdated();
      sfx.win();
      if (synced) {
        onToast('تم تفعيل الخطة الأسبوعية وإرسالها للإدارة بنجاح', 'success');
      } else {
        onToast('تم حفظ الخطة محلياً — تحقق من الاتصال لإرسالها للإدارة', 'info');
      }
    } finally {
      setBusy(false);
    }
  };

  const claimPlan = async (planId: string) => {
    sfx.click();
    const plan = await idbGet<InstallmentPlan>('installments', planId);
    if (!plan || plan.status !== 'locked') {
      onToast('تمت تسوية هذه الخطة مسبقاً', 'info');
      return;
    }
    if (Date.now() < plan.dueAt) {
      onToast('لم يحن موعد الاستحقاق بعد', 'info');
      return;
    }
    const paidPlan: InstallmentPlan = {
      ...plan,
      status: 'paid',
      claimedAt: Date.now(),
    };
    await idbPut<InstallmentPlan>('installments', paidPlan);
    await pushInstallmentToCloud(plan.phone, paidPlan);
    const payRes = await adjustCloudBalanceAtomic(plan.phone, plan.totalAmount);
    if (payRes.ok) {
      await idbPut('wallets', { id: plan.phone, balance: payRes.balance });
    } else {
      const wallet = await getWallet(plan.phone);
      await setWalletBalance(plan.phone, wallet.balance + plan.totalAmount);
    }
    await recordTx(
      plan.phone,
      'installment_payout',
      plan.totalAmount,
      `استحقاق خطة أسبوعية ${Math.round((plan.rate || effectiveRate) * 100)}%`
    );
    await onUpdated();
    sfx.win();
    onToast('تمت إضافة المستحقات إلى رصيدك', 'success');
  };

  return (
    <section className="space-y-4">
      <div className="studio-frame rounded-2xl p-5 space-y-4">
        <div className="flex items-start justify-between flex-wrap gap-2">
          <div>
            <h2 className="font-black text-lg text-white">الأقساط والخطة الأسبوعية</h2>
            <p className="text-xs text-slate-300 mt-0.5">
              خطة حجز أسبوعية بعائد ثابت {ratePct}% تُستحق بعد 7 أيام
            </p>
          </div>
          <span className="text-xs font-mono font-bold text-emerald-400">{ratePct}% / 7 أيام</span>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
          <div className="bg-navy-950/90 rounded-xl p-3.5 space-y-1.5 border border-white/10">
            <label className="text-xs text-slate-300 font-bold block">مبلغ الحجز (د.ع)</label>
            <input
              type="number"
              min={5000}
              step={1000}
              value={principal}
              onChange={(e) => setPrincipal(Number(e.target.value))}
              className="w-full bg-navy-900 border border-white/15 rounded-lg px-3 py-2 text-sm text-white font-mono tabular-nums outline-none focus:border-sky-400"
            />
          </div>

          <div className="bg-navy-950/90 rounded-xl p-3.5 flex flex-col justify-between border border-white/10">
            <span className="text-xs text-slate-400">العائد المتوقع ({ratePct}%)</span>
            <strong className="text-base font-black text-emerald-400 font-mono tabular-nums">
              {fmtIQD(profit)}
            </strong>
          </div>

          <div className="bg-navy-950/90 rounded-xl p-3.5 flex flex-col justify-between border border-white/10">
            <span className="text-xs text-slate-400">المجموع المستحق بعد 7 أيام</span>
            <strong className="text-base font-black text-amber-300 font-mono tabular-nums">
              {fmtIQD(total)}
            </strong>
          </div>
        </div>

        <button
          type="button"
          disabled={busy}
          onClick={() => void createPlan()}
          className="crash-orange-btn text-white font-black text-sm px-6 py-2.5 rounded-xl disabled:opacity-60"
        >
          تفعيل خطة الأقساط الأسبوعية
        </button>
      </div>

      {/* Plans list */}
      {plans.length === 0 ? (
        <div className="surface-panel rounded-xl p-6 text-center text-xs text-slate-400">
          لا توجد خطط أقساط نشطة حالياً.
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          {plans.map((p) => {
            const ready = p.status === 'locked' && Date.now() >= p.dueAt;
            const elapsed = Math.min(1, Math.max(0, (Date.now() - p.createdAt) / WEEKLY_PLAN_MS));
            const daysLeft = Math.max(
              0,
              Math.ceil((p.dueAt - Date.now()) / (24 * 60 * 60 * 1000))
            );
            return (
              <div key={p.id} className="surface-panel rounded-xl p-4 space-y-2.5 text-xs">
                <div className="flex items-center justify-between gap-2">
                  <strong className="text-sm text-white font-mono tabular-nums">
                    {fmtIQD(p.principal)}
                  </strong>
                  <span
                    className={`font-bold ${
                      p.status === 'paid' ? 'text-emerald-400' : 'text-amber-300'
                    }`}
                  >
                    {p.status === 'paid' ? 'مدفوعة' : ready ? 'جاهزة للاستلام' : 'محجوزة'}
                  </span>
                </div>

                <div className="text-slate-300 flex items-center gap-2 flex-wrap">
                  <span>
                    العائد:{' '}
                    <span className="text-emerald-400 font-mono tabular-nums">
                      {fmtIQD(p.profit)}
                    </span>
                  </span>
                  <span aria-hidden="true">·</span>
                  <span>
                    المجموع:{' '}
                    <span className="text-amber-300 font-mono tabular-nums">
                      {fmtIQD(p.totalAmount)}
                    </span>
                  </span>
                </div>

                {p.status === 'locked' && (
                  <>
                    <div className="w-full h-1.5 rounded-full bg-navy-950 overflow-hidden">
                      <div
                        className="h-full bg-emerald-400 transition-all"
                        style={{ width: `${Math.round(elapsed * 100)}%` }}
                      />
                    </div>
                    <div className="flex items-center justify-between pt-1">
                      <span className="text-[11px] text-slate-400">
                        {ready ? 'اكتملت المدة الأسبوعية' : `متبقي ${daysLeft} يوم تقريباً`}
                      </span>
                      <button
                        type="button"
                        onClick={() => void claimPlan(p.id)}
                        className={`px-3 py-1.5 rounded-lg text-xs font-black ${
                          ready
                            ? 'bg-emerald-500 text-navy-950 hover:bg-emerald-400'
                            : 'bg-navy-800 text-slate-300'
                        }`}
                      >
                        {ready ? 'استلام المستحقات' : 'قيد الانتظار'}
                      </button>
                    </div>
                  </>
                )}
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}
