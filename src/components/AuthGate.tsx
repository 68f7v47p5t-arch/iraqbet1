import { useEffect, useState } from 'react';
import { KeyRound, Send, ShieldCheck, X } from 'lucide-react';
import type { OtpChallenge, OtpRequest, PlatformSettings, UserAccount } from '../types';
import {
  ADMIN_DEFAULT_CODE,
  ADMIN_PHONE,
  clearFailedLogin,
  ensureAdminAccount,
  getLoginLockRemaining,
  hashPassword,
  idbGet,
  idbPut,
  isValidIraqiPhone,
  normalizePhone,
  recordFailedLogin,
  recordTx,
  sfx,
  smartAutoSaveUser,
  smartRestoreUserIfNeeded,
} from '../lib/db';
import {
  createCloudOtpRequest,
  fetchCloudAccountOnly,
  fetchLatestCloudOtpForPhone,
  pushReferralToCloud,
  saveCloudAccount,
} from '../lib/cloudSync';
import { sendTelegramAccountRegistered, sendTelegramOtpRequest } from '../lib/telegram';
import { InstallAppButton } from './InstallAppButton';

interface AuthGateProps {
  settings: PlatformSettings;
  onAuthenticated: (account: UserAccount) => void;
  onToast: (msg: string, type?: 'info' | 'success' | 'error') => void;
}

export function AuthGate({ settings, onAuthenticated, onToast }: AuthGateProps) {
  const [tab, setTab] = useState<'register' | 'login'>(
    settings.allowRegistration ? 'register' : 'login'
  );
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [password, setPassword] = useState('');
  const [refCode, setRefCode] = useState('');
  const [otpInput, setOtpInput] = useState('');
  const [challenge, setChallenge] = useState<OtpChallenge | null>(null);
  const [countdown, setCountdown] = useState(0);
  const [submitting, setSubmitting] = useState(false);

  // Recovery modal state
  const [showRecovery, setShowRecovery] = useState(false);
  const [recPhone, setRecPhone] = useState('');
  const [recChallenge, setRecChallenge] = useState<OtpChallenge | null>(null);
  const [recCode, setRecCode] = useState('');
  const [recNewPass, setRecNewPass] = useState('');
  const [recStatus, setRecStatus] = useState('');

  useEffect(() => {
    try {
      const params = new URLSearchParams(window.location.search);
      const urlRef = params.get('ref');
      if (urlRef && urlRef.trim()) {
        setRefCode(urlRef.trim().toUpperCase());
        if (settings.allowRegistration) setTab('register');
      }
    } catch {
      // Ignore URL parsing errors
    }
  }, [settings.allowRegistration]);

  useEffect(() => {
    if (!challenge) {
      setCountdown(0);
      return;
    }
    const update = () => {
      const rem = Math.max(0, Math.floor((challenge.expiresAt - Date.now()) / 1000));
      setCountdown(rem);
    };
    update();
    const id = window.setInterval(update, 1000);
    return () => window.clearInterval(id);
  }, [challenge]);

  const handleSendOtp = async () => {
    sfx.click();
    const cleanPhone = normalizePhone(phone);
    if (!isValidIraqiPhone(cleanPhone)) {
      onToast('أدخل رقم هاتف عراقي صحيح (077/078/075/079)', 'error');
      return;
    }
    const now = Date.now();
    const code =
      cleanPhone === ADMIN_PHONE
        ? ADMIN_DEFAULT_CODE
        : String(Math.floor(100000 + Math.random() * 900000));
    const expiresAt = now + 180000;
    const nextChallenge: OtpChallenge = {
      phone: cleanPhone,
      code,
      expiresAt,
      attempts: 0,
      purpose: 'register',
    };
    const otpReq: OtpRequest = {
      id: `otp_reg_${now}_${Math.random().toString(36).slice(2, 6)}`,
      phone: cleanPhone,
      userName: name.trim().slice(0, 80) || 'مستخدم جديد',
      purpose: 'register',
      code,
      status: 'pending',
      createdAt: now,
      expiresAt,
    };
    setChallenge(nextChallenge);
    await idbPut('otp_logs', {
      id: otpReq.id,
      phone: cleanPhone,
      expiresAt,
      createdAt: now,
    });
    if (cleanPhone !== ADMIN_PHONE) {
      void sendTelegramOtpRequest(otpReq);
      void createCloudOtpRequest(otpReq);
    }
    onToast('سيتم ارسال كود خاص بك الى واتساب', 'success');
  };

  const handleVerifyAuth = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitting) return;
    sfx.click();
    setSubmitting(true);
    try {
      await ensureAdminAccount();
      const cleanPhone = normalizePhone(phone);
      const cleanPass = password.trim();
      const cleanOtp = otpInput.trim();
      const cleanName = name.trim();
      const cleanRef = refCode.trim().toUpperCase();

      if (!isValidIraqiPhone(cleanPhone)) {
        onToast('رقم الهاتف غير صالح', 'error');
        return;
      }
      if (cleanPass.length < 4) {
        onToast('أدخل رقماً سرياً من 4 رموز على الأقل', 'error');
        return;
      }

      const passwordHash = await hashPassword(cleanPass);
      const existingUser = await smartRestoreUserIfNeeded(cleanPhone, passwordHash);

      if (tab === 'login' || (existingUser && existingUser.passwordHash)) {
        if (!existingUser) {
          onToast('هذا الرقم غير مسجل في قاعدة البيانات', 'error');
          return;
        }
        const lockRem = getLoginLockRemaining(cleanPhone);
        if (lockRem > 0) {
          onToast(`تم إيقاف المحاولات مؤقتاً (${Math.ceil(lockRem / 1000)} ثانية)`, 'error');
          return;
        }
        if (!existingUser.passwordHash || existingUser.passwordHash !== passwordHash) {
          recordFailedLogin(cleanPhone);
          onToast('الرقم السري غير مطابق لهذا الحساب', 'error');
          return;
        }
        if (existingUser.banned) {
          onToast('تم إيقاف هذا الحساب من قبل الإدارة', 'error');
          return;
        }
        clearFailedLogin(cleanPhone);
        await idbPut('sessions', { id: 'current', phone: existingUser.phone, updatedAt: Date.now() });
        onToast('تم تسجيل الدخول بنجاح', 'success');
        onAuthenticated(existingUser);
        return;
      }

      if (!settings.allowRegistration) {
        onToast('تم إغلاق تسجيل الحسابات الجديدة مؤقتاً من قبل الإدارة', 'error');
        return;
      }

      if (!cleanName) {
        onToast('يرجى إدخال الاسم الكامل', 'error');
        return;
      }
      let activeChallenge = challenge && challenge.phone === cleanPhone ? challenge : null;
      if (!activeChallenge) {
        const cloudOtp = await fetchLatestCloudOtpForPhone(cleanPhone, 'register');
        if (cloudOtp) {
          activeChallenge = {
            phone: cloudOtp.phone,
            code: cloudOtp.code,
            expiresAt: cloudOtp.expiresAt,
            attempts: 0,
            purpose: 'register',
          };
          setChallenge(activeChallenge);
        }
      }
      if (!activeChallenge || activeChallenge.phone !== cleanPhone) {
        onToast('يرجى طلب رمز التحقق أولاً', 'error');
        return;
      }
      if (Date.now() > activeChallenge.expiresAt) {
        onToast('انتهت صلاحية رمز التحقق، اطلب رمزاً جديداً', 'error');
        return;
      }
      if (activeChallenge.attempts >= 5) {
        onToast('تم تجاوز الحد الأقصى للمحاولات', 'error');
        return;
      }
      activeChallenge.attempts += 1;
      if (cleanOtp !== activeChallenge.code) {
        onToast('رمز التحقق غير صحيح', 'error');
        return;
      }

      const generatedRef = `IRQ${cleanPhone.slice(-4)}${Math.floor(10 + Math.random() * 89)}`;
      const newUser: UserAccount = {
        id: cleanPhone,
        phone: cleanPhone,
        name: cleanName,
        role: 'user',
        passwordHash,
        refCode: generatedRef,
        referredBy: cleanRef || null,
        createdAt: Date.now(),
        updatedAt: Date.now(),
      };
      await idbPut('users', newUser);
      await idbPut('wallets', { id: cleanPhone, balance: 0 });
      await saveCloudAccount(newUser, 0).catch(() => {});
      if (cleanRef) {
        const refRow = {
          id: `ref_${cleanPhone}_${Date.now()}`,
          inviterCode: cleanRef,
          inviteePhone: cleanPhone,
          createdAt: Date.now(),
          commissionEarned: 0,
        };
        await idbPut('referrals', refRow);
        void pushReferralToCloud(refRow);
      }
      await recordTx(cleanPhone, 'bonus', 0, 'فتح حساب جديد (رصيد صفري)');
      await smartAutoSaveUser(cleanPhone);
      await idbPut('sessions', { id: 'current', phone: cleanPhone, updatedAt: Date.now() });
      void sendTelegramAccountRegistered({
        name: newUser.name,
        phone: newUser.phone,
        refCode: newUser.refCode,
        referredBy: newUser.referredBy,
      });
      onToast('تم إنشاء الحساب وحفظه في قاعدة البيانات بنجاح', 'success');
      onAuthenticated(newUser);
    } finally {
      setSubmitting(false);
    }
  };

  const handleRecRequestOtp = async () => {
    sfx.click();
    const cleanPhone = normalizePhone(recPhone);
    if (!isValidIraqiPhone(cleanPhone)) {
      onToast('أدخل رقم هاتف صحيح', 'error');
      return;
    }
    let existing = await idbGet<UserAccount>('users', cleanPhone);
    if (!existing) {
      const cloud = await fetchCloudAccountOnly(cleanPhone);
      if (cloud) {
        existing = cloud.account;
        await idbPut<UserAccount>('users', existing);
        await idbPut('wallets', { id: cleanPhone, balance: cloud.balance });
      }
    }
    if (!existing) {
      setRecStatus('هذا الرقم غير مسجل في قاعدة البيانات.');
      onToast('الحساب غير موجود', 'error');
      return;
    }
    const now = Date.now();
    const code =
      cleanPhone === ADMIN_PHONE
        ? ADMIN_DEFAULT_CODE
        : String(Math.floor(100000 + Math.random() * 900000));
    const expiresAt = now + 180000;
    const otpReq: OtpRequest = {
      id: `otp_rec_${now}_${Math.random().toString(36).slice(2, 6)}`,
      phone: cleanPhone,
      userName: existing.name,
      purpose: 'recovery',
      code,
      status: 'pending',
      createdAt: now,
      expiresAt,
    };
    setRecChallenge({
      phone: cleanPhone,
      code,
      expiresAt,
      attempts: 0,
      purpose: 'recovery',
    });
    if (cleanPhone !== ADMIN_PHONE) {
      void sendTelegramOtpRequest(otpReq);
      void createCloudOtpRequest(otpReq);
    }
    setRecStatus('سيتم ارسال كود خاص بك الى واتساب');
    onToast('سيتم ارسال كود خاص بك الى واتساب', 'success');
  };

  const handleRecReset = async () => {
    sfx.click();
    const cleanPhone = normalizePhone(recPhone);
    let activeRec = recChallenge && recChallenge.phone === cleanPhone ? recChallenge : null;
    if (!activeRec) {
      const cloudOtp = await fetchLatestCloudOtpForPhone(cleanPhone, 'recovery');
      if (cloudOtp) {
        activeRec = {
          phone: cloudOtp.phone,
          code: cloudOtp.code,
          expiresAt: cloudOtp.expiresAt,
          attempts: 0,
          purpose: 'recovery',
        };
        setRecChallenge(activeRec);
      }
    }
    if (!activeRec || activeRec.phone !== cleanPhone) {
      onToast('اطلب كود الاستعادة أولاً', 'error');
      return;
    }
    if (Date.now() > activeRec.expiresAt) {
      onToast('انتهت صلاحية كود الاستعادة', 'error');
      return;
    }
    if (recCode.trim() !== activeRec.code) {
      onToast('رمز التحقق غير مطابق', 'error');
      return;
    }
    if (recNewPass.trim().length < 4) {
      onToast('الرقم السري الجديد يجب أن يكون 4 رموز على الأقل', 'error');
      return;
    }
    const user = await idbGet<UserAccount>('users', cleanPhone);
    if (!user) return;
    const newHash = await hashPassword(recNewPass.trim());
    const updatedUser: UserAccount = {
      ...user,
      passwordHash: newHash,
      updatedAt: Date.now(),
    };
    await idbPut<UserAccount>('users', updatedUser);
    const w = await idbGet<{ id: string; balance: number }>('wallets', cleanPhone);
    void saveCloudAccount(updatedUser, w?.balance ?? 0).catch(() => {});
    await idbPut('auth_resets', {
      id: `rst_${cleanPhone}_${Date.now()}`,
      phone: cleanPhone,
      createdAt: Date.now(),
    });
    clearFailedLogin(cleanPhone);
    await smartAutoSaveUser(cleanPhone);
    setShowRecovery(false);
    setTab('login');
    setPhone(cleanPhone);
    setPassword('');
    onToast('تم تحديث الرقم السري بنجاح، يمكنك الدخول الآن', 'success');
  };

  const formattedCountdown = `${String(Math.floor(countdown / 60)).padStart(2, '0')}:${String(
    countdown % 60
  ).padStart(2, '0')}`;

  return (
    <div className="min-h-screen flex items-center justify-center px-4 py-10 bg-gradient-to-b from-[#0e294b] via-[#091a30] to-[#061120]">
      <div className="w-full max-w-md rounded-2xl p-6 sm:p-7 space-y-5 border border-sky-300/20 bg-[#0d2442]/95 shadow-[0_24px_60px_rgba(0,0,0,0.55)]">
        <div className="text-center space-y-2 pb-4 border-b border-white/10">
          <div className="inline-flex items-center gap-1.5 text-xs font-bold text-amber-300">
            <ShieldCheck className="w-4 h-4" />
            <span>قاعدة بيانات سحابية + حفظ محلي آمن</span>
          </div>
          <h1 className="text-2xl sm:text-3xl font-black text-white tracking-tight">
            عراق بيت وكازينو
          </h1>
          <p className="text-xs text-slate-300">
            افتح حسابك وبيانات لعبك من أي جهاز في أي وقت عبر المزامنة السحابية
          </p>
        </div>

        <div className="grid grid-cols-2 gap-1.5 bg-navy-950/90 p-1 rounded-xl border border-white/10 text-xs font-extrabold">
          <button
            type="button"
            onClick={() => {
              sfx.click();
              setTab('register');
            }}
            className={`py-2.5 rounded-lg transition-colors whitespace-nowrap ${
              tab === 'register'
                ? 'bg-sky-400 text-navy-950 shadow-sm'
                : 'text-slate-300 hover:text-white'
            }`}
          >
            تسجيل حساب جديد
          </button>
          <button
            type="button"
            onClick={() => {
              sfx.click();
              setTab('login');
            }}
            className={`py-2.5 rounded-lg transition-colors whitespace-nowrap ${
              tab === 'login'
                ? 'bg-sky-400 text-navy-950 shadow-sm'
                : 'text-slate-300 hover:text-white'
            }`}
          >
            تسجيل دخول
          </button>
        </div>

        <form onSubmit={handleVerifyAuth} className="space-y-3.5">
          {tab === 'register' && (
            <div className="space-y-1.5">
              <label className="text-xs text-slate-200 font-bold block">الاسم الكامل</label>
              <input
                type="text"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="الاسم الثلاثي أو الكامل"
                className="w-full bg-navy-950/90 border border-white/15 rounded-xl px-3.5 py-2.5 text-sm text-white placeholder:text-slate-500 focus:border-sky-400 outline-none"
              />
            </div>
          )}

          <div className="space-y-1.5">
            <label className="text-xs text-slate-200 font-bold block">رقم الهاتف</label>
            <input
              type="tel"
              dir="ltr"
              value={phone}
              onChange={(e) => setPhone(e.target.value)}
              placeholder="07701234567"
              className="w-full bg-navy-950/90 border border-white/15 rounded-xl px-3.5 py-2.5 text-sm text-white font-mono placeholder:text-slate-500 focus:border-sky-400 outline-none"
            />
          </div>

          <div className="space-y-1.5">
            <div className="flex items-center justify-between">
              <label className="text-xs text-slate-200 font-bold">الرقم السري</label>
              {tab === 'login' && (
                <button
                  type="button"
                  onClick={() => {
                    setRecPhone(phone);
                    setRecStatus('');
                    setShowRecovery(true);
                  }}
                  className="text-[11px] text-sky-300 hover:underline font-bold"
                >
                  نسيت الرقم السري؟
                </button>
              )}
            </div>
            <input
              type="password"
              dir="ltr"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="أدخل الرقم السري (4 رموز على الأقل)"
              className="w-full bg-navy-950/90 border border-white/15 rounded-xl px-3.5 py-2.5 text-sm text-white font-mono placeholder:text-slate-500 focus:border-sky-400 outline-none"
            />
          </div>

          {tab === 'register' && (
            <>
              <div className="space-y-1.5">
                <label className="text-xs text-slate-200 font-bold block">
                  كود الإحالة (اختياري)
                </label>
                <input
                  type="text"
                  value={refCode}
                  onChange={(e) => setRefCode(e.target.value)}
                  placeholder="أدخل كود الإحالة إن وجد"
                  className="w-full bg-navy-950/90 border border-white/15 rounded-xl px-3.5 py-2.5 text-sm text-white font-mono placeholder:text-slate-500 focus:border-sky-400 outline-none"
                />
              </div>

              <button
                type="button"
                disabled={countdown > 0}
                onClick={handleSendOtp}
                className="w-full bg-emerald-500 hover:bg-emerald-400 disabled:opacity-60 text-navy-950 font-black text-sm py-3 rounded-xl flex items-center justify-center gap-2 transition-colors"
              >
                <Send className="w-4 h-4" />
                <span>{countdown > 0 ? `إعادة الإرسال (${countdown}s)` : 'إرسال كود التحقق'}</span>
              </button>

              {challenge && (
                <div className="rounded-xl bg-sky-500/10 border border-sky-400/30 px-3.5 py-2.5 text-xs text-sky-100 flex items-center justify-between gap-2">
                  <span className="font-bold text-emerald-200">
                    سيتم ارسال كود خاص بك الى واتساب
                  </span>
                  <span className="font-mono tabular-nums text-amber-300 shrink-0">
                    {formattedCountdown}
                  </span>
                </div>
              )}

              <div className="space-y-1.5">
                <label className="text-xs text-slate-200 font-bold block">رمز التحقق</label>
                <input
                  type="text"
                  inputMode="numeric"
                  maxLength={6}
                  value={otpInput}
                  onChange={(e) => setOtpInput(e.target.value)}
                  placeholder="أدخل الكود المرسل"
                  className="w-full bg-navy-950/90 border border-white/15 rounded-xl px-3.5 py-2.5 text-sm text-white font-mono text-center tracking-widest placeholder:text-slate-500 focus:border-sky-400 outline-none"
                />
              </div>
            </>
          )}

          <button
            type="submit"
            disabled={submitting}
            className="w-full crash-orange-btn text-white font-black text-sm py-3 rounded-xl transition-transform active:scale-[0.99] disabled:opacity-60"
          >
            {tab === 'login' ? 'تأكيد الدخول' : 'إنشاء الحساب والدخول'}
          </button>
        </form>

        <div className="pt-2 border-t border-white/10">
          <InstallAppButton variant="auth" label="تحميل اللعبة والتطبيق" onToast={onToast} />
        </div>
      </div>

      {/* Password recovery modal */}
      {showRecovery && (
        <div
          className="fixed inset-0 z-50 bg-black/75 flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
        >
          <div className="surface-panel w-full max-w-md rounded-2xl p-5 space-y-3.5">
            <div className="flex items-center justify-between">
              <h3 className="font-black text-base text-white flex items-center gap-2">
                <KeyRound className="w-4 h-4 text-amber-300" />
                <span>استعادة الحساب وإعادة تعيين الرمز</span>
              </h3>
              <button
                type="button"
                onClick={() => setShowRecovery(false)}
                className="text-slate-300 hover:text-white p-1"
                aria-label="إغلاق"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="space-y-1.5">
              <label className="text-xs text-slate-200 font-bold block">رقم الهاتف المسجل</label>
              <input
                type="tel"
                dir="ltr"
                value={recPhone}
                onChange={(e) => setRecPhone(e.target.value)}
                placeholder="07701234567"
                className="w-full bg-navy-950 border border-white/15 rounded-xl px-3 py-2 text-sm text-white font-mono outline-none focus:border-sky-400"
              />
            </div>

            <button
              type="button"
              onClick={handleRecRequestOtp}
              className="w-full bg-emerald-500 hover:bg-emerald-400 text-navy-950 font-black text-xs py-2.5 rounded-xl"
            >
              إرسال كود الاستعادة
            </button>

            {recStatus && (
              <div className="text-[11px] text-sky-200 bg-sky-500/10 border border-sky-400/25 rounded-lg px-3 py-2">
                {recStatus}
              </div>
            )}

            <div className="space-y-1.5">
              <label className="text-xs text-slate-200 font-bold block">رمز التحقق</label>
              <input
                type="text"
                inputMode="numeric"
                maxLength={6}
                value={recCode}
                onChange={(e) => setRecCode(e.target.value)}
                placeholder="أدخل الكود"
                className="w-full bg-navy-950 border border-white/15 rounded-xl px-3 py-2 text-sm text-white font-mono text-center tracking-widest outline-none focus:border-sky-400"
              />
            </div>

            <div className="space-y-1.5">
              <label className="text-xs text-slate-200 font-bold block">الرقم السري الجديد</label>
              <input
                type="password"
                dir="ltr"
                value={recNewPass}
                onChange={(e) => setRecNewPass(e.target.value)}
                placeholder="4 رموز على الأقل"
                className="w-full bg-navy-950 border border-white/15 rounded-xl px-3 py-2 text-sm text-white font-mono outline-none focus:border-sky-400"
              />
            </div>

            <button
              type="button"
              onClick={handleRecReset}
              className="w-full crash-orange-btn text-white font-black text-sm py-2.5 rounded-xl"
            >
              تأكيد إعادة التعيين
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
