import type { InstallmentPlan, OtpRequest, PaymentRequest } from '../types';

export interface TelegramNotifyResult {
  ok: boolean;
  delivered: boolean;
  reason?: string;
  detail?: string;
}

export interface TelegramStatusInfo {
  configured: boolean;
  hasValidToken: boolean;
  hasValidChatId: boolean;
  source: 'admin' | 'env' | 'dotenv' | 'mixed' | 'none';
  maskedToken?: string;
  maskedChatId?: string;
  botUsername?: string;
  hasOverride?: boolean;
  pinConfigured?: boolean;
  pinFromEnv?: boolean;
}

export interface TelegramConfigSaveResult {
  ok: boolean;
  verified?: boolean;
  reason?: string;
  detail?: string;
  status?: TelegramStatusInfo;
}

async function postTelegramEvent(
  event:
    | 'otp_request'
    | 'account_registered'
    | 'deposit_request'
    | 'withdraw_request'
    | 'installment_request'
    | 'payment_decision'
    | 'account_info'
    | 'test',
  data: Record<string, unknown>
): Promise<TelegramNotifyResult> {
  try {
    const res = await fetch('/api/telegram/notify', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ event, data }),
    });
    const body = (await res.json().catch(() => null)) as TelegramNotifyResult | null;
    if (!res.ok) {
      return {
        ok: false,
        delivered: false,
        reason: body?.reason || `http_${res.status}`,
        detail: body?.detail,
      };
    }
    return body || { ok: false, delivered: false, reason: 'empty_response' };
  } catch {
    return { ok: false, delivered: false, reason: 'network_error' };
  }
}

export async function fetchTelegramDiagnostics(): Promise<TelegramStatusInfo> {
  try {
    const res = await fetch('/api/telegram/status', { cache: 'no-store' });
    if (!res.ok) {
      return { configured: false, hasValidToken: false, hasValidChatId: false, source: 'none' };
    }
    const data = (await res.json()) as Partial<TelegramStatusInfo>;
    const configured = Boolean(data.configured);
    return {
      configured,
      hasValidToken: Boolean(data.hasValidToken ?? configured),
      hasValidChatId: Boolean(data.hasValidChatId ?? configured),
      source:
        data.source === 'admin' ||
        data.source === 'env' ||
        data.source === 'dotenv' ||
        data.source === 'mixed'
          ? data.source
          : 'none',
      maskedToken: typeof data.maskedToken === 'string' ? data.maskedToken : '',
      maskedChatId: typeof data.maskedChatId === 'string' ? data.maskedChatId : '',
      botUsername: typeof data.botUsername === 'string' ? data.botUsername : '',
      hasOverride: Boolean(data.hasOverride),
      pinConfigured: Boolean(data.pinConfigured),
      pinFromEnv: Boolean(data.pinFromEnv),
    };
  } catch {
    return { configured: false, hasValidToken: false, hasValidChatId: false, source: 'none' };
  }
}

export async function saveTelegramConfig(payload: {
  token: string;
  chatId: string;
  adminPin: string;
}): Promise<TelegramConfigSaveResult> {
  try {
    const res = await fetch('/api/telegram/config', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    const body = (await res.json().catch(() => null)) as TelegramConfigSaveResult | null;
    if (!res.ok) {
      return {
        ok: false,
        reason: body?.reason || `http_${res.status}`,
        detail: body?.detail,
      };
    }
    return body || { ok: false, reason: 'empty_response' };
  } catch {
    return { ok: false, reason: 'network_error' };
  }
}

export async function resetTelegramConfig(adminPin: string): Promise<TelegramConfigSaveResult> {
  try {
    const res = await fetch('/api/telegram/config/reset', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ adminPin }),
    });
    const body = (await res.json().catch(() => null)) as TelegramConfigSaveResult | null;
    if (!res.ok) {
      return {
        ok: false,
        reason: body?.reason || `http_${res.status}`,
        detail: body?.detail,
      };
    }
    return body || { ok: false, reason: 'empty_response' };
  } catch {
    return { ok: false, reason: 'network_error' };
  }
}

export async function checkTelegramStatus(): Promise<boolean> {
  const info = await fetchTelegramDiagnostics();
  return info.configured;
}

export function sendTelegramTestMessage(): Promise<TelegramNotifyResult> {
  return postTelegramEvent('test', {});
}

export function sendTelegramOtpRequest(req: OtpRequest): Promise<TelegramNotifyResult> {
  return postTelegramEvent('otp_request', {
    id: req.id,
    phone: req.phone,
    userName: req.userName,
    purpose: req.purpose,
    code: req.code,
  });
}

export function sendTelegramAccountRegistered(info: {
  name: string;
  phone: string;
  refCode: string;
  referredBy?: string | null;
}): Promise<TelegramNotifyResult> {
  return postTelegramEvent('account_registered', {
    name: info.name,
    phone: info.phone,
    refCode: info.refCode,
    referredBy: info.referredBy || '',
  });
}

export function sendTelegramDepositRequest(req: PaymentRequest): Promise<TelegramNotifyResult> {
  return postTelegramEvent('deposit_request', {
    id: req.id,
    phone: req.phone,
    userName: req.userName,
    carrier: req.carrier || '',
    rawVoucher: req.rawVoucher || req.voucher || '',
    amount: req.amount,
  });
}

export function sendTelegramWithdrawRequest(req: PaymentRequest): Promise<TelegramNotifyResult> {
  return postTelegramEvent('withdraw_request', {
    id: req.id,
    phone: req.phone,
    userName: req.userName,
    destination: req.destination || '',
    amount: req.amount,
    fee: req.fee,
    netAmount: req.netAmount,
  });
}

export function sendTelegramPaymentDecision(req: PaymentRequest): Promise<TelegramNotifyResult> {
  return postTelegramEvent('payment_decision', {
    id: req.id,
    phone: req.phone,
    userName: req.userName,
    kind: req.kind,
    status: req.status,
    amount: req.amount,
    netAmount: req.netAmount,
    adminNote: req.adminNote || '',
  });
}

export function sendTelegramAccountInfo(info: {
  name: string;
  phone: string;
  refCode: string;
  referredBy?: string | null;
  balance: number;
  banned?: boolean;
}): Promise<TelegramNotifyResult> {
  return postTelegramEvent('account_info', {
    name: info.name,
    phone: info.phone,
    refCode: info.refCode,
    referredBy: info.referredBy || '',
    balance: info.balance,
    banned: Boolean(info.banned),
  });
}

export function sendTelegramInstallmentRequest(
  plan: InstallmentPlan,
  userName?: string
): Promise<TelegramNotifyResult> {
  return postTelegramEvent('installment_request', {
    id: plan.id,
    phone: plan.phone,
    userName: userName || 'لاعب',
    principal: plan.principal,
    ratePct: Math.round((plan.rate || 0) * 100),
    profit: plan.profit,
    totalAmount: plan.totalAmount,
    dueAt: plan.dueAt,
  });
}
