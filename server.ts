import crypto from 'crypto';
import dotenv from 'dotenv';
import express, { type Request, type Response } from 'express';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { createServer as createViteServer } from 'vite';

dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PORT = Number(process.env.PORT) || 3000;
const IS_PROD = process.env.NODE_ENV === 'production';
const SERVER_BUILD_ID = process.env.APP_BUILD_ID || String(Date.now());
process.env.APP_BUILD_ID = SERVER_BUILD_ID;

const cleanText = (value: unknown, max = 160): string =>
  String(value ?? '')
    .replace(/[\r\n\t]+/g, ' ')
    .trim()
    .slice(0, max);

const cleanDigits = (value: unknown, max = 24): string =>
  String(value ?? '')
    .replace(/\D+/g, '')
    .slice(0, max);

const cleanNumber = (value: unknown, min = 0, max = 1_000_000_000): number => {
  const num = Number(value);
  if (!Number.isFinite(num)) return min;
  return Math.min(max, Math.max(min, Math.floor(num)));
};

const fmtIQD = (n: number): string => `${Math.floor(n).toLocaleString('en-US')} IQD`;

// Light in-memory per-IP rate limit to protect the notification route
const rateMap = new Map<string, number[]>();
const RATE_WINDOW_MS = 60_000;
const RATE_MAX_REQUESTS = 30;

function isRateLimited(ip: string): boolean {
  const now = Date.now();
  const timestamps = (rateMap.get(ip) || []).filter((t) => now - t < RATE_WINDOW_MS);
  if (timestamps.length >= RATE_MAX_REQUESTS) {
    rateMap.set(ip, timestamps);
    return true;
  }
  timestamps.push(now);
  rateMap.set(ip, timestamps);
  return false;
}

const TOKEN_RE = /^\d{6,15}:[A-Za-z0-9_-]{25,}$/;
const CHAT_ID_RE = /^-?\d{5,20}$/;
const RUNTIME_TG_PATH = path.resolve(__dirname, '.telegram-runtime.json');

interface RuntimeTelegramConfig {
  token?: string;
  chatId?: string;
  botUsername?: string;
  adminPinHash?: string;
  updatedAt?: number;
}

const configRateMap = new Map<string, number[]>();
function isConfigRateLimited(ip: string): boolean {
  const now = Date.now();
  const timestamps = (configRateMap.get(ip) || []).filter((t) => now - t < 60_000);
  if (timestamps.length >= 6) {
    configRateMap.set(ip, timestamps);
    return true;
  }
  timestamps.push(now);
  configRateMap.set(ip, timestamps);
  return false;
}

function hashAdminPin(pin: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(pin, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

function verifyAdminPin(pin: string, storedHash: string): boolean {
  const parts = String(storedHash || '').split(':');
  if (parts.length !== 2) return false;
  const [salt, hex] = parts;
  if (!salt || !hex) return false;
  try {
    const expected = Buffer.from(hex, 'hex');
    const actual = crypto.scryptSync(pin, salt, expected.length);
    return expected.length === actual.length && crypto.timingSafeEqual(expected, actual);
  } catch {
    return false;
  }
}

function verifyEnvPasscode(pin: string): boolean {
  const envPass = String(process.env.ADMIN_PANEL_PASSCODE || '').trim();
  if (!envPass) return false;
  const a = Buffer.from(pin, 'utf8');
  const b = Buffer.from(envPass, 'utf8');
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

function readRuntimeTelegramConfig(): RuntimeTelegramConfig {
  try {
    if (!fs.existsSync(RUNTIME_TG_PATH)) return {};
    const raw = fs.readFileSync(RUNTIME_TG_PATH, 'utf8');
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== 'object') return {};
    return parsed as RuntimeTelegramConfig;
  } catch {
    return {};
  }
}

function writeRuntimeTelegramConfig(cfg: RuntimeTelegramConfig): void {
  fs.writeFileSync(RUNTIME_TG_PATH, JSON.stringify(cfg, null, 2), {
    encoding: 'utf8',
    mode: 0o600,
  });
}

function maskToken(token: string): string {
  if (!token) return '';
  if (token.length <= 10) return '••••';
  return `${token.slice(0, 6)}••••${token.slice(-4)}`;
}

function maskChatId(chatId: string): string {
  if (!chatId) return '';
  if (chatId.length <= 4) return '••••';
  const sign = chatId.startsWith('-') ? '-' : '';
  const digits = sign ? chatId.slice(1) : chatId;
  return `${sign}••••${digits.slice(-4)}`;
}

function getDotenvFallback(): Record<string, string> {
  const candidates = [
    path.resolve(__dirname, '.env'),
    path.resolve(process.cwd(), '.env'),
  ];
  for (const envPath of candidates) {
    try {
      if (fs.existsSync(envPath)) {
        return dotenv.parse(fs.readFileSync(envPath, 'utf8'));
      }
    } catch {
      // Try next candidate
    }
  }
  return {};
}

function getTelegramConfig(): {
  token: string;
  chatId: string;
  hasValidToken: boolean;
  hasValidChatId: boolean;
  source: 'admin' | 'env' | 'dotenv' | 'mixed' | 'none';
  maskedToken: string;
  maskedChatId: string;
  botUsername: string;
  hasOverride: boolean;
  pinConfigured: boolean;
  pinFromEnv: boolean;
} {
  const runtime = readRuntimeTelegramConfig();
  const rtToken = String(runtime.token || '').trim();
  const rtChatId = String(runtime.chatId || '').trim();
  const rtTokenOk = TOKEN_RE.test(rtToken);
  const rtChatOk = CHAT_ID_RE.test(rtChatId);

  const rawToken = String(process.env.TELEGRAM_BOT_TOKEN || '').trim();
  const rawChatId = String(process.env.TELEGRAM_ADMIN_CHAT_ID || '').trim();
  const fallback = getDotenvFallback();
  const fbToken = String(fallback.TELEGRAM_BOT_TOKEN || '').trim();
  const fbChatId = String(fallback.TELEGRAM_ADMIN_CHAT_ID || '').trim();

  const envTokenOk = TOKEN_RE.test(rawToken);
  const envChatOk = CHAT_ID_RE.test(rawChatId);
  const fbTokenOk = TOKEN_RE.test(fbToken);
  const fbChatOk = CHAT_ID_RE.test(fbChatId);

  const token = rtTokenOk ? rtToken : envTokenOk ? rawToken : fbTokenOk ? fbToken : '';
  const chatId = rtChatOk ? rtChatId : envChatOk ? rawChatId : fbChatOk ? fbChatId : '';

  const tokenFrom = rtTokenOk ? 'admin' : envTokenOk ? 'env' : fbTokenOk ? 'dotenv' : 'none';
  const chatFrom = rtChatOk ? 'admin' : envChatOk ? 'env' : fbChatOk ? 'dotenv' : 'none';
  let source: 'admin' | 'env' | 'dotenv' | 'mixed' | 'none' = 'none';
  if (token && chatId) {
    if (tokenFrom === 'admin' && chatFrom === 'admin') source = 'admin';
    else if (tokenFrom === 'env' && chatFrom === 'env') source = 'env';
    else if (tokenFrom === 'dotenv' && chatFrom === 'dotenv') source = 'dotenv';
    else source = 'mixed';
  }

  const pinFromEnv = Boolean(String(process.env.ADMIN_PANEL_PASSCODE || '').trim());
  const pinConfigured = pinFromEnv || Boolean(runtime.adminPinHash);

  return {
    token,
    chatId,
    hasValidToken: Boolean(token),
    hasValidChatId: Boolean(chatId),
    source,
    maskedToken: maskToken(token),
    maskedChatId: maskChatId(chatId),
    botUsername: rtTokenOk ? cleanText(runtime.botUsername || '', 64) : '',
    hasOverride: rtTokenOk || rtChatOk,
    pinConfigured,
    pinFromEnv,
  };
}

function buildMessageFromPayload(body: Record<string, unknown>): string | null {
  const event = cleanText(body.event, 40);
  const data =
    body.data && typeof body.data === 'object' ? (body.data as Record<string, unknown>) : {};
  const timestamp = new Date().toLocaleString('ar-IQ');

  if (event === 'otp_request') {
    const phone = cleanDigits(data.phone, 24);
    const code = cleanDigits(data.code, 8);
    if (!phone || !code) return null;
    const purpose = data.purpose === 'recovery' ? 'استعادة الرقم السري' : 'تسجيل حساب جديد';
    return [
      'كود تحقق جديد - عراق بيت',
      `نوع الطلب: ${purpose}`,
      `الاسم: ${cleanText(data.userName, 80) || 'مستخدم'}`,
      `الهاتف: ${phone}`,
      `الكود: ${code}`,
      `الوقت: ${timestamp}`,
    ].join('\n');
  }

  if (event === 'account_registered') {
    const phone = cleanDigits(data.phone, 24);
    if (!phone) return null;
    const lines = [
      'تسجيل حساب جديد - عراق بيت',
      `الاسم: ${cleanText(data.name, 80) || 'لاعب'}`,
      `الهاتف: ${phone}`,
      `كود الدعوة: ${cleanText(data.refCode, 24) || '-'}`,
    ];
    const referredBy = cleanText(data.referredBy, 24);
    if (referredBy) lines.push(`مسجل عبر كود: ${referredBy}`);
    lines.push(`الوقت: ${timestamp}`);
    return lines.join('\n');
  }

  if (event === 'deposit_request') {
    const phone = cleanDigits(data.phone, 24);
    const reqId = cleanText(data.id, 128);
    if (!phone || !reqId) return null;
    return [
      'طلب إيداع جديد (بانتظار الموافقة) - عراق بيت',
      `رقم الطلب: ${reqId}`,
      `الاسم: ${cleanText(data.userName, 80) || 'لاعب'}`,
      `الهاتف: ${phone}`,
      `الشركة: ${cleanText(data.carrier, 24) || '-'}`,
      `رقم الكرت: ${cleanText(data.rawVoucher || data.voucher, 40) || '-'}`,
      `المبلغ: ${fmtIQD(cleanNumber(data.amount))}`,
      `الوقت: ${timestamp}`,
    ].join('\n');
  }

  if (event === 'withdraw_request') {
    const phone = cleanDigits(data.phone, 24);
    const reqId = cleanText(data.id, 128);
    if (!phone || !reqId) return null;
    return [
      'طلب سحب جديد (بانتظار الموافقة) - عراق بيت',
      `رقم الطلب: ${reqId}`,
      `الاسم: ${cleanText(data.userName, 80) || 'لاعب'}`,
      `الهاتف: ${phone}`,
      `المحفظة المستلمة: ${cleanText(data.destination, 60) || '-'}`,
      `المبلغ المحجوز: ${fmtIQD(cleanNumber(data.amount))}`,
      `العمولة: ${fmtIQD(cleanNumber(data.fee))}`,
      `الصافي للتحويل: ${fmtIQD(cleanNumber(data.netAmount))}`,
      `الوقت: ${timestamp}`,
    ].join('\n');
  }

  if (event === 'installment_request') {
    const phone = cleanDigits(data.phone, 24);
    const planId = cleanText(data.id, 128);
    if (!phone || !planId) return null;
    const dueMs = cleanNumber(data.dueAt);
    const dueStr = dueMs > 0 ? new Date(dueMs).toLocaleDateString('ar-IQ') : '-';
    return [
      'خطة أقساط جديدة - عراق بيت',
      `رقم الخطة: ${planId}`,
      `الاسم: ${cleanText(data.userName, 80) || 'لاعب'}`,
      `الهاتف: ${phone}`,
      `أصل المبلغ: ${fmtIQD(cleanNumber(data.principal))}`,
      `نسبة العائد: ${cleanNumber(data.ratePct)}%`,
      `العائد المتوقع: ${fmtIQD(cleanNumber(data.profit))}`,
      `المستحق الكلي: ${fmtIQD(cleanNumber(data.totalAmount))}`,
      `تاريخ الاستحقاق: ${dueStr}`,
      `الوقت: ${timestamp}`,
    ].join('\n');
  }

  if (event === 'payment_decision') {
    const phone = cleanDigits(data.phone, 24);
    const reqId = cleanText(data.id, 128);
    if (!phone || !reqId) return null;
    const kindLabel = data.kind === 'withdraw' ? 'سحب' : 'إيداع';
    const statusLabel = data.status === 'approved' ? 'تمت الموافقة' : 'مرفوض';
    const amountVal =
      data.kind === 'withdraw' ? cleanNumber(data.netAmount) : cleanNumber(data.amount);
    const lines = [
      `قرار الإدارة على طلب ${kindLabel} - عراق بيت`,
      `رقم الطلب: ${reqId}`,
      `الحالة: ${statusLabel}`,
      `الاسم: ${cleanText(data.userName, 80) || 'لاعب'}`,
      `الهاتف: ${phone}`,
      `المبلغ: ${fmtIQD(amountVal)}`,
    ];
    const adminNote = cleanText(data.adminNote, 200);
    if (adminNote) lines.push(`ملاحظة: ${adminNote}`);
    lines.push(`الوقت: ${timestamp}`);
    return lines.join('\n');
  }

  if (event === 'account_info') {
    const phone = cleanDigits(data.phone, 24);
    if (!phone) return null;
    const lines = [
      'بيانات حساب مسجل - عراق بيت',
      `الاسم: ${cleanText(data.name, 80) || 'لاعب'}`,
      `الهاتف: ${phone}`,
      `كود الدعوة: ${cleanText(data.refCode, 24) || '-'}`,
      `الرصيد الحالي: ${fmtIQD(cleanNumber(data.balance))}`,
      `الحالة: ${data.banned ? 'محظور' : 'نشط'}`,
    ];
    const referredBy = cleanText(data.referredBy, 24);
    if (referredBy) lines.push(`مسجل عبر كود: ${referredBy}`);
    lines.push(`الوقت: ${timestamp}`);
    return lines.join('\n');
  }

  if (event === 'test') {
    return [
      'اختبار اتصال البوت - عراق بيت',
      'الإرسال إلى بوت تلغرام يعمل بنجاح.',
      `الوقت: ${timestamp}`,
    ].join('\n');
  }

  return null;
}

async function sendTelegramMessage(
  text: string
): Promise<{ delivered: boolean; reason?: string; detail?: string }> {
  const { token, chatId } = getTelegramConfig();
  if (!token || !chatId) {
    return { delivered: false, reason: 'not_configured' };
  }
  const url = `https://api.telegram.org/bot${token}/sendMessage`;
  const response = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    signal: AbortSignal.timeout(8000),
    body: JSON.stringify({
      chat_id: chatId,
      text,
      disable_web_page_preview: true,
    }),
  });
  let body: { ok?: boolean; description?: string } | null = null;
  try {
    body = (await response.json()) as { ok?: boolean; description?: string };
  } catch {
    body = null;
  }
  if (!response.ok || (body && body.ok === false)) {
    const detail = cleanText(body?.description || '', 120);
    console.warn(`Telegram send failed: http=${response.status} detail=${detail}`);
    return {
      delivered: false,
      reason: `telegram_http_${response.status}`,
      ...(detail ? { detail } : {}),
    };
  }
  return { delivered: true };
}

async function bootstrap() {
  const app = express();
  app.set('trust proxy', 1);
  app.use(express.json({ limit: '256kb' }));

  app.get('/api/version', (_req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
    res.setHeader('Pragma', 'no-cache');
    res.setHeader('Expires', '0');
    let buildId = SERVER_BUILD_ID;
    if (IS_PROD) {
      try {
        const versionPath = path.resolve(__dirname, 'dist', 'version.json');
        if (fs.existsSync(versionPath)) {
          const parsed = JSON.parse(fs.readFileSync(versionPath, 'utf8')) as { buildId?: string };
          if (parsed?.buildId) buildId = String(parsed.buildId);
        }
      } catch {
        // Fallback to SERVER_BUILD_ID
      }
    }
    res.json({ ok: true, buildId });
  });

  app.get('/api/telegram/status', (_req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'no-store');
    const info = getTelegramConfig();
    res.json({
      configured: info.hasValidToken && info.hasValidChatId,
      hasValidToken: info.hasValidToken,
      hasValidChatId: info.hasValidChatId,
      source: info.source,
      maskedToken: info.maskedToken,
      maskedChatId: info.maskedChatId,
      botUsername: info.botUsername,
      hasOverride: info.hasOverride,
      pinConfigured: info.pinConfigured,
      pinFromEnv: info.pinFromEnv,
    });
  });

  app.post('/api/telegram/config', async (req: Request, res: Response) => {
    const ip = req.ip || req.socket.remoteAddress || 'unknown';
    if (isConfigRateLimited(ip)) {
      res.status(429).json({ ok: false, reason: 'rate_limited' });
      return;
    }
    const body =
      req.body && typeof req.body === 'object' ? (req.body as Record<string, unknown>) : {};
    const adminPin = String(body.adminPin || '').trim();
    const rawToken = String(body.token || '').trim();
    const rawChatId = String(body.chatId || '').trim();

    if (adminPin.length < 4 || adminPin.length > 64) {
      res.status(400).json({ ok: false, reason: 'invalid_pin_length' });
      return;
    }

    const runtime = readRuntimeTelegramConfig();
    const pinFromEnv = Boolean(String(process.env.ADMIN_PANEL_PASSCODE || '').trim());
    if (pinFromEnv) {
      if (!verifyEnvPasscode(adminPin)) {
        res.status(403).json({ ok: false, reason: 'invalid_pin' });
        return;
      }
    } else if (runtime.adminPinHash) {
      if (!verifyAdminPin(adminPin, runtime.adminPinHash)) {
        res.status(403).json({ ok: false, reason: 'invalid_pin' });
        return;
      }
    }

    const current = getTelegramConfig();
    const nextToken = rawToken || runtime.token || current.token;
    const nextChatId = rawChatId || runtime.chatId || current.chatId;

    if (!TOKEN_RE.test(nextToken)) {
      res.status(400).json({ ok: false, reason: 'invalid_token_format' });
      return;
    }
    if (!CHAT_ID_RE.test(nextChatId)) {
      res.status(400).json({ ok: false, reason: 'invalid_chat_id_format' });
      return;
    }

    // Optional live check of bot token with Telegram getMe (never fails save on timeout)
    let botUsername = runtime.botUsername || '';
    let verified = false;
    try {
      const meRes = await fetch(`https://api.telegram.org/bot${nextToken}/getMe`, {
        signal: AbortSignal.timeout(6000),
      });
      const meJson = (await meRes.json().catch(() => null)) as {
        ok?: boolean;
        result?: { username?: string };
        description?: string;
      } | null;
      if (!meRes.ok || meJson?.ok === false) {
        res.status(400).json({
          ok: false,
          reason: 'telegram_token_rejected',
          detail: cleanText(meJson?.description || `HTTP ${meRes.status}`, 120),
        });
        return;
      }
      if (meJson?.result?.username) {
        botUsername = cleanText(meJson.result.username, 64);
      }
      verified = true;
    } catch {
      // Network timeout to api.telegram.org — still allow saving valid-format credentials
    }

    const nextCfg: RuntimeTelegramConfig = {
      token: nextToken,
      chatId: nextChatId,
      botUsername,
      adminPinHash: pinFromEnv ? runtime.adminPinHash : runtime.adminPinHash || hashAdminPin(adminPin),
      updatedAt: Date.now(),
    };
    try {
      writeRuntimeTelegramConfig(nextCfg);
    } catch {
      res.status(500).json({ ok: false, reason: 'write_failed' });
      return;
    }

    const info = getTelegramConfig();
    res.json({
      ok: true,
      verified,
      status: {
        configured: info.hasValidToken && info.hasValidChatId,
        hasValidToken: info.hasValidToken,
        hasValidChatId: info.hasValidChatId,
        source: info.source,
        maskedToken: info.maskedToken,
        maskedChatId: info.maskedChatId,
        botUsername: info.botUsername,
        hasOverride: info.hasOverride,
        pinConfigured: info.pinConfigured,
        pinFromEnv: info.pinFromEnv,
      },
    });
  });

  app.post('/api/telegram/config/reset', (req: Request, res: Response) => {
    const ip = req.ip || req.socket.remoteAddress || 'unknown';
    if (isConfigRateLimited(ip)) {
      res.status(429).json({ ok: false, reason: 'rate_limited' });
      return;
    }
    const body =
      req.body && typeof req.body === 'object' ? (req.body as Record<string, unknown>) : {};
    const adminPin = String(body.adminPin || '').trim();
    if (adminPin.length < 4 || adminPin.length > 64) {
      res.status(400).json({ ok: false, reason: 'invalid_pin_length' });
      return;
    }
    const runtime = readRuntimeTelegramConfig();
    const pinFromEnv = Boolean(String(process.env.ADMIN_PANEL_PASSCODE || '').trim());

    if (pinFromEnv) {
      if (!verifyEnvPasscode(adminPin)) {
        res.status(403).json({ ok: false, reason: 'invalid_pin' });
        return;
      }
    } else if (runtime.adminPinHash) {
      if (!verifyAdminPin(adminPin, runtime.adminPinHash)) {
        res.status(403).json({ ok: false, reason: 'invalid_pin' });
        return;
      }
    } else {
      res.status(400).json({ ok: false, reason: 'no_override' });
      return;
    }

    try {
      writeRuntimeTelegramConfig({
        ...(runtime.adminPinHash ? { adminPinHash: runtime.adminPinHash } : {}),
        updatedAt: Date.now(),
      });
    } catch {
      res.status(500).json({ ok: false, reason: 'write_failed' });
      return;
    }

    const info = getTelegramConfig();
    res.json({
      ok: true,
      status: {
        configured: info.hasValidToken && info.hasValidChatId,
        hasValidToken: info.hasValidToken,
        hasValidChatId: info.hasValidChatId,
        source: info.source,
        maskedToken: info.maskedToken,
        maskedChatId: info.maskedChatId,
        botUsername: info.botUsername,
        hasOverride: info.hasOverride,
        pinConfigured: info.pinConfigured,
        pinFromEnv: info.pinFromEnv,
      },
    });
  });

  app.post('/api/telegram/notify', async (req: Request, res: Response) => {
    const ip = req.ip || req.socket.remoteAddress || 'unknown';
    if (isRateLimited(ip)) {
      res.status(429).json({ ok: false, delivered: false, reason: 'rate_limited' });
      return;
    }
    const body =
      req.body && typeof req.body === 'object' ? (req.body as Record<string, unknown>) : {};
    const message = buildMessageFromPayload(body);
    if (!message) {
      res.status(400).json({ ok: false, delivered: false, reason: 'invalid_payload' });
      return;
    }
    try {
      const result = await sendTelegramMessage(message);
      res.json({ ok: result.delivered, ...result });
    } catch (err) {
      const msg = err instanceof Error ? err.name : 'network_error';
      console.warn(`Telegram send error: ${msg}`);
      res.status(502).json({ ok: false, delivered: false, reason: 'network_error' });
    }
  });

  // --- Live Currency & Crypto Trading Market Proxy (Binance Public API, Allowlisted + Cached) ---
  const ALLOWED_SYMBOLS = ['BTCUSDT', 'ETHUSDT', 'SOLUSDT', 'BNBUSDT', 'XRPUSDT', 'EURUSDT'] as const;
  const ALLOWED_INTERVALS = new Set(['1m', '5m', '15m', '1h']);
  const SYMBOL_META: Record<string, { label: string; base: string; nameAr: string; decimals: number }> = {
    BTCUSDT: { label: 'BTC/USDT', base: 'BTC', nameAr: 'بيتكوين', decimals: 2 },
    ETHUSDT: { label: 'ETH/USDT', base: 'ETH', nameAr: 'إيثريوم', decimals: 2 },
    SOLUSDT: { label: 'SOL/USDT', base: 'SOL', nameAr: 'سولانا', decimals: 2 },
    BNBUSDT: { label: 'BNB/USDT', base: 'BNB', nameAr: 'بينانس كوين', decimals: 2 },
    XRPUSDT: { label: 'XRP/USDT', base: 'XRP', nameAr: 'ريبل', decimals: 4 },
    EURUSDT: { label: 'EUR/USDT', base: 'EUR', nameAr: 'يورو / دولار', decimals: 4 },
  };

  let marketsCache: { at: number; data: unknown[] } | null = null;
  const klinesCache = new Map<string, { at: number; data: unknown[] }>();

  app.get('/api/trading/markets', async (_req: Request, res: Response) => {
    const now = Date.now();
    if (marketsCache && now - marketsCache.at < 3000) {
      res.json({ ok: true, markets: marketsCache.data, updatedAt: marketsCache.at });
      return;
    }
    try {
      const encoded = encodeURIComponent(JSON.stringify(ALLOWED_SYMBOLS));
      const upstream = await fetch(`https://api.binance.com/api/v3/ticker/24hr?symbols=${encoded}`, {
        signal: AbortSignal.timeout(5000),
      });
      if (!upstream.ok) {
        res.status(502).json({ ok: false, reason: `upstream_${upstream.status}` });
        return;
      }
      const raw = (await upstream.json()) as Record<string, string>[];
      const bySymbol = new Map<string, Record<string, string>>();
      for (const item of raw) {
        if (item?.symbol) bySymbol.set(item.symbol, item);
      }
      const markets = ALLOWED_SYMBOLS.map((sym) => {
        const row = bySymbol.get(sym);
        const meta = SYMBOL_META[sym];
        return {
          symbol: sym,
          label: meta.label,
          base: meta.base,
          nameAr: meta.nameAr,
          decimals: meta.decimals,
          price: Number(row?.lastPrice) || 0,
          changePct: Number(row?.priceChangePercent) || 0,
          high24h: Number(row?.highPrice) || 0,
          low24h: Number(row?.lowPrice) || 0,
          volume: Number(row?.quoteVolume) || 0,
        };
      }).filter((m) => m.price > 0);
      marketsCache = { at: now, data: markets };
      res.json({ ok: true, markets, updatedAt: now });
    } catch {
      if (marketsCache) {
        res.json({ ok: true, markets: marketsCache.data, updatedAt: marketsCache.at, stale: true });
        return;
      }
      res.status(502).json({ ok: false, reason: 'market_feed_unavailable' });
    }
  });

  app.get('/api/trading/klines', async (req: Request, res: Response) => {
    const symbol = String(req.query.symbol || 'BTCUSDT').toUpperCase();
    const interval = String(req.query.interval || '1m');
    if (!ALLOWED_SYMBOLS.includes(symbol as (typeof ALLOWED_SYMBOLS)[number])) {
      res.status(400).json({ ok: false, reason: 'invalid_symbol' });
      return;
    }
    if (!ALLOWED_INTERVALS.has(interval)) {
      res.status(400).json({ ok: false, reason: 'invalid_interval' });
      return;
    }
    const cacheKey = `${symbol}_${interval}`;
    const now = Date.now();
    const cached = klinesCache.get(cacheKey);
    if (cached && now - cached.at < 4000) {
      res.json({ ok: true, candles: cached.data, symbol, interval });
      return;
    }
    try {
      const url = `https://api.binance.com/api/v3/klines?symbol=${symbol}&interval=${interval}&limit=48`;
      const upstream = await fetch(url, { signal: AbortSignal.timeout(5000) });
      if (!upstream.ok) {
        res.status(502).json({ ok: false, reason: `upstream_${upstream.status}` });
        return;
      }
      const raw = (await upstream.json()) as (string | number)[][];
      const candles = raw.map((c) => ({
        time: Number(c[0]) || 0,
        open: Number(c[1]) || 0,
        high: Number(c[2]) || 0,
        low: Number(c[3]) || 0,
        close: Number(c[4]) || 0,
        volume: Number(c[5]) || 0,
      }));
      klinesCache.set(cacheKey, { at: now, data: candles });
      res.json({ ok: true, candles, symbol, interval });
    } catch {
      if (cached) {
        res.json({ ok: true, candles: cached.data, symbol, interval, stale: true });
        return;
      }
      res.status(502).json({ ok: false, reason: 'klines_unavailable' });
    }
  });

  // --- Real-Time Online Games Matchmaking Engine (Fixed 500 IQD, 25% Commission, Real Accounts) ---
  const ONLINE_FIXED_BET = 500;
  const ONLINE_COMMISSION_PCT = 25;
  const ONLINE_TOTAL_POT = ONLINE_FIXED_BET * 2; // 1000 IQD
  const ONLINE_COMMISSION_IQD = Math.round((ONLINE_TOTAL_POT * ONLINE_COMMISSION_PCT) / 100); // 250 IQD
  const ONLINE_WINNER_PAYOUT = ONLINE_TOTAL_POT - ONLINE_COMMISSION_IQD; // 750 IQD
  const ONLINE_XO_TURN_TIMEOUT_MS = 20_000;
  const ONLINE_BG_TURN_TIMEOUT_MS = 45_000;
  const ONLINE_CONFIRM_TIMEOUT_MS = 25_000;
  const ONLINE_HEARTBEAT_TTL_MS = 90_000;

  type OnlineGameKey = 'xo_duel' | 'backgammon_3d';
  type CellMark = 'X' | 'O' | null;
  type BgColor = 'white' | 'black';

  interface BgMove {
    from: number | 'bar';
    to: number | 'off';
    die: number;
  }

  interface BackgammonState {
    points: number[]; // length 24; >0 white count, <0 black count
    bar: { white: number; black: number };
    borneOff: { white: number; black: number };
    dice: [number, number] | null;
    remainingDice: number[];
    needsRoll: boolean;
    validMoves: BgMove[];
    rollId: number;
    lastMove: { from: number | 'bar'; to: number | 'off'; hit: boolean; color: BgColor } | null;
    statusText: string | null;
    canUndo?: boolean;
    openingRoll?: {
      white: number;
      black: number;
      winner: BgColor;
      rerolls: number;
      active: boolean;
      at: number;
    } | null;
  }

  interface BgTurnSnapshot {
    points: number[];
    bar: { white: number; black: number };
    borneOff: { white: number; black: number };
    remainingDice: number[];
    validMoves: BgMove[];
    lastMove: { from: number | 'bar'; to: number | 'off'; hit: boolean; color: BgColor } | null;
    statusText: string | null;
  }

  interface OnlinePresence {
    phone: string;
    name: string;
    avatar?: string;
    gameId: OnlineGameKey;
    lastSeen: number;
  }

  interface QueueEntry {
    phone: string;
    clientId?: string;
    name: string;
    avatar?: string;
    gameId: OnlineGameKey;
    rating: number;
    joinedAt: number;
    lastSeen: number;
    duplicateAccountDetected?: boolean;
  }

  interface MatchPlayer {
    phone: string;
    name: string;
    avatar?: string;
    symbol: 'X' | 'O';
    color?: BgColor;
    ratingBefore: number;
    ratingDelta: number;
    confirmed: boolean;
    aborted: boolean;
    payoutClaimed: boolean;
  }

  // Persistent avatar store (data/avatars.json)
  const AVATARS_DIR = path.resolve(process.cwd(), 'data');
  const AVATARS_FILE = path.join(AVATARS_DIR, 'avatars.json');
  const onlineAvatars = new Map<string, string>();
  const MAX_AVATAR_LEN = 160_000;

  const sanitizeAvatarDataUrl = (raw: unknown): string => {
    const str = String(raw ?? '').trim();
    if (!str) return '';
    if (str.length > MAX_AVATAR_LEN) return '';
    if (!/^data:image\/(jpeg|jpg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(str)) {
      return '';
    }
    return str;
  };

  try {
    if (fs.existsSync(AVATARS_FILE)) {
      const parsed = JSON.parse(fs.readFileSync(AVATARS_FILE, 'utf8')) as Record<string, unknown>;
      for (const [k, v] of Object.entries(parsed)) {
        const phone = cleanDigits(k, 24);
        const av = sanitizeAvatarDataUrl(v);
        if (phone.length >= 4 && av) {
          onlineAvatars.set(phone, av);
        }
      }
    }
  } catch {
    // Non-fatal: start with empty avatar map
  }

  const persistAvatarsToDisk = (): void => {
    try {
      if (!fs.existsSync(AVATARS_DIR)) {
        fs.mkdirSync(AVATARS_DIR, { recursive: true });
      }
      const obj: Record<string, string> = {};
      for (const [k, v] of onlineAvatars.entries()) {
        obj[k] = v;
      }
      fs.writeFileSync(AVATARS_FILE, JSON.stringify(obj), 'utf8');
    } catch {
      // Non-fatal persistence warning
    }
  };

  // Persistent social store (data/social.json): refCodes, friends, pending requests
  const SOCIAL_FILE = path.join(AVATARS_DIR, 'social.json');
  const INVITE_TTL_MS = 90_000;

  interface SocialProfile {
    phone: string;
    name: string;
    refCode: string;
    avatar?: string;
    updatedAt: number;
  }

  interface FriendRequestRecord {
    id: string;
    fromPhone: string;
    toPhone: string;
    createdAt: number;
  }

  interface GameInviteRecord {
    id: string;
    gameId: OnlineGameKey;
    fromPhone: string;
    toPhone: string;
    betAmount: number;
    status: 'pending' | 'accepted' | 'declined' | 'expired';
    createdAt: number;
    expiresAt: number;
  }

  const socialProfiles = new Map<string, SocialProfile>();
  const refCodeIndex = new Map<string, string>();
  const friendEdges = new Map<string, Set<string>>();
  const friendRequests = new Map<string, FriendRequestRecord>();
  const gameInvites = new Map<string, GameInviteRecord>();

  const sanitizeRefCode = (raw: unknown): string =>
    String(raw ?? '')
      .trim()
      .toUpperCase()
      .replace(/[^A-Z0-9_-]/g, '')
      .slice(0, 24);

  const ensureFriendSet = (phone: string): Set<string> => {
    let set = friendEdges.get(phone);
    if (!set) {
      set = new Set();
      friendEdges.set(phone, set);
    }
    return set;
  };

  const addMutualFriendship = (phoneA: string, phoneB: string): void => {
    if (!phoneA || !phoneB || phoneA === phoneB) return;
    ensureFriendSet(phoneA).add(phoneB);
    ensureFriendSet(phoneB).add(phoneA);
  };

  const removeMutualFriendship = (phoneA: string, phoneB: string): void => {
    friendEdges.get(phoneA)?.delete(phoneB);
    friendEdges.get(phoneB)?.delete(phoneA);
  };

  const areFriends = (phoneA: string, phoneB: string): boolean =>
    Boolean(friendEdges.get(phoneA)?.has(phoneB));

  const getFriendRelation = (
    viewerPhone: string,
    targetPhone: string
  ): 'self' | 'friend' | 'outgoing' | 'incoming' | 'none' => {
    if (!viewerPhone || !targetPhone) return 'none';
    if (viewerPhone === targetPhone) return 'self';
    if (areFriends(viewerPhone, targetPhone)) return 'friend';
    if (friendRequests.has(`${viewerPhone}->${targetPhone}`)) return 'outgoing';
    if (friendRequests.has(`${targetPhone}->${viewerPhone}`)) return 'incoming';
    return 'none';
  };

  try {
    if (fs.existsSync(SOCIAL_FILE)) {
      const parsed = JSON.parse(fs.readFileSync(SOCIAL_FILE, 'utf8')) as {
        profiles?: Record<string, SocialProfile>;
        friends?: Record<string, string[]>;
        requests?: FriendRequestRecord[];
      };
      if (parsed.profiles && typeof parsed.profiles === 'object') {
        for (const [k, prof] of Object.entries(parsed.profiles)) {
          const phone = cleanDigits(k, 24);
          if (phone.length < 4 || !prof) continue;
          const refCode = sanitizeRefCode(prof.refCode);
          socialProfiles.set(phone, {
            phone,
            name: cleanText(prof.name, 80) || 'لاعب',
            refCode,
            avatar: prof.avatar ? sanitizeAvatarDataUrl(prof.avatar) : '',
            updatedAt: Number(prof.updatedAt) || Date.now(),
          });
          if (refCode) refCodeIndex.set(refCode, phone);
        }
      }
      if (parsed.friends && typeof parsed.friends === 'object') {
        for (const [k, list] of Object.entries(parsed.friends)) {
          const phone = cleanDigits(k, 24);
          if (phone.length < 4 || !Array.isArray(list)) continue;
          for (const target of list) {
            const tp = cleanDigits(target, 24);
            if (tp.length >= 4 && tp !== phone) addMutualFriendship(phone, tp);
          }
        }
      }
      if (Array.isArray(parsed.requests)) {
        for (const r of parsed.requests) {
          const fp = cleanDigits(r?.fromPhone, 24);
          const tp = cleanDigits(r?.toPhone, 24);
          if (fp.length >= 4 && tp.length >= 4 && fp !== tp && !areFriends(fp, tp)) {
            friendRequests.set(`${fp}->${tp}`, {
              id: cleanText(r.id, 80) || `fr_${fp}_${tp}`,
              fromPhone: fp,
              toPhone: tp,
              createdAt: Number(r.createdAt) || Date.now(),
            });
          }
        }
      }
    }
  } catch {
    // Non-fatal: start with empty social graph
  }

  const persistSocialToDisk = (): void => {
    try {
      if (!fs.existsSync(AVATARS_DIR)) {
        fs.mkdirSync(AVATARS_DIR, { recursive: true });
      }
      const profiles: Record<string, SocialProfile> = {};
      for (const [k, v] of socialProfiles.entries()) {
        profiles[k] = {
          phone: v.phone,
          name: v.name,
          refCode: v.refCode,
          updatedAt: v.updatedAt,
        };
      }
      const friends: Record<string, string[]> = {};
      for (const [k, set] of friendEdges.entries()) {
        if (set.size > 0) friends[k] = Array.from(set);
      }
      fs.writeFileSync(
        SOCIAL_FILE,
        JSON.stringify({
          profiles,
          friends,
          requests: Array.from(friendRequests.values()),
        }),
        'utf8'
      );
    } catch {
      // Non-fatal persistence warning
    }
  };

  const upsertSocialProfile = (
    phoneRaw: unknown,
    nameRaw?: unknown,
    refCodeRaw?: unknown,
    avatarRaw?: unknown
  ): SocialProfile | null => {
    const phone = cleanDigits(phoneRaw, 24);
    if (phone.length < 4) return null;
    const prev = socialProfiles.get(phone);
    const nextName = cleanText(nameRaw, 80) || prev?.name || 'لاعب';
    const nextRef = sanitizeRefCode(refCodeRaw) || prev?.refCode || '';
    const incomingAv = avatarRaw ? sanitizeAvatarDataUrl(avatarRaw) : '';
    if (incomingAv && !onlineAvatars.has(phone)) {
      onlineAvatars.set(phone, incomingAv);
      persistAvatarsToDisk();
    }
    const nextAvatar = onlineAvatars.get(phone) || incomingAv || prev?.avatar || '';
    const changed =
      !prev ||
      prev.name !== nextName ||
      prev.refCode !== nextRef;

    if (prev?.refCode && prev.refCode !== nextRef) {
      if (refCodeIndex.get(prev.refCode) === phone) {
        refCodeIndex.delete(prev.refCode);
      }
    }
    const updated: SocialProfile = {
      phone,
      name: nextName,
      refCode: nextRef,
      avatar: nextAvatar,
      updatedAt: Date.now(),
    };
    socialProfiles.set(phone, updated);
    if (nextRef) refCodeIndex.set(nextRef, phone);
    if (changed) persistSocialToDisk();
    return updated;
  };

  interface OnlineMatch {
    id: string;
    gameId: OnlineGameKey;
    status: 'confirming' | 'active' | 'finished' | 'cancelled';
    betAmount: number;
    totalPot: number;
    commissionPct: number;
    commissionAmount: number;
    winnerPayout: number;
    turnTimeoutSec: number;
    players: [MatchPlayer, MatchPlayer];
    board: CellMark[];
    backgammon?: BackgammonState;
    currentTurnPhone: string;
    turnDeadline: number;
    confirmDeadline: number;
    winnerPhone: string | null; // phone | 'draw' | null
    winLine: number[] | null;
    endReason: 'win' | 'draw' | 'forfeit' | 'timeout' | 'confirm_failed' | null;
    createdAt: number;
    finishedAt: number | null;
    commissionRecorded: boolean;
    dismissedBy?: string[];
    rematchVotes?: string[];
    rematchDeclinedBy?: string[];
    rematchMatchId?: string | null;
  }

  const ONLINE_WIN_LINES: number[][] = [
    [0, 1, 2],
    [3, 4, 5],
    [6, 7, 8],
    [0, 3, 6],
    [1, 4, 7],
    [2, 5, 8],
    [0, 4, 8],
    [2, 4, 6],
  ];

  const sanitizeGameKey = (raw: unknown): OnlineGameKey =>
    raw === 'backgammon_3d' ? 'backgammon_3d' : 'xo_duel';

  const getTurnTimeoutMs = (gameId: OnlineGameKey): number =>
    gameId === 'backgammon_3d' ? ONLINE_BG_TURN_TIMEOUT_MS : ONLINE_XO_TURN_TIMEOUT_MS;

  function createInitialBackgammonState(): BackgammonState {
    const points = Array<number>(24).fill(0);
    // Standard Backgammon setup
    // White moves 0 -> 23 (bears off > 23, home 18..23)
    points[0] = 2;
    points[11] = 5;
    points[16] = 3;
    points[18] = 5;
    // Black moves 23 -> 0 (bears off < 0, home 0..5)
    points[23] = -2;
    points[12] = -5;
    points[7] = -3;
    points[5] = -5;

    return {
      points,
      bar: { white: 0, black: 0 },
      borneOff: { white: 0, black: 0 },
      dice: null,
      remainingDice: [],
      needsRoll: true,
      validMoves: [],
      rollId: 0,
      lastMove: null,
      statusText: 'اضغط «ارمِ النرد» لبدء الجولة',
    };
  }

  function isAllInHomeBoard(bg: BackgammonState, color: BgColor): boolean {
    if (bg.bar[color] > 0) return false;
    if (color === 'white') {
      for (let i = 0; i < 18; i++) {
        if (bg.points[i] > 0) return false;
      }
      return true;
    } else {
      for (let i = 6; i < 24; i++) {
        if (bg.points[i] < 0) return false;
      }
      return true;
    }
  }

  function computeValidBgMoves(bg: BackgammonState, color: BgColor): BgMove[] {
    if (bg.remainingDice.length === 0) return [];
    const uniqueDice = Array.from(new Set(bg.remainingDice));
    const moves: BgMove[] = [];
    const dir = color === 'white' ? 1 : -1;
    const isMine = (count: number) => (color === 'white' ? count > 0 : count < 0);
    const isOpen = (idx: number) =>
      color === 'white' ? bg.points[idx] >= -1 : bg.points[idx] <= 1;

    // Rule 1: Must enter from bar first
    if (bg.bar[color] > 0) {
      for (const die of uniqueDice) {
        const target = color === 'white' ? die - 1 : 24 - die;
        if (target >= 0 && target < 24 && isOpen(target)) {
          moves.push({ from: 'bar', to: target, die });
        }
      }
      return moves;
    }

    const canBearOff = isAllInHomeBoard(bg, color);

    for (const die of uniqueDice) {
      for (let from = 0; from < 24; from++) {
        if (!isMine(bg.points[from])) continue;
        const target = from + die * dir;

        if (target >= 0 && target < 24) {
          if (isOpen(target)) {
            moves.push({ from, to: target, die });
          }
        } else if (canBearOff) {
          // Exact bear-off OR higher die allowed only if no checker sits further behind in home board
          const exact = color === 'white' ? target === 24 : target === -1;
          if (exact) {
            moves.push({ from, to: 'off', die });
          } else {
            let hasFurtherChecker = false;
            if (color === 'white') {
              for (let k = 18; k < from; k++) {
                if (bg.points[k] > 0) {
                  hasFurtherChecker = true;
                  break;
                }
              }
            } else {
              for (let k = 5; k > from; k--) {
                if (bg.points[k] < 0) {
                  hasFurtherChecker = true;
                  break;
                }
              }
            }
            if (!hasFurtherChecker) {
              moves.push({ from, to: 'off', die });
            }
          }
        }
      }
    }

    return moves;
  }

  const onlinePresence = new Map<string, OnlinePresence>();
  const onlineQueue = new Map<string, QueueEntry>();
  const onlineMatches = new Map<string, OnlineMatch>();
  const turnUndoStacks = new Map<string, BgTurnSnapshot[]>();
  const voiceSignalBuckets = new Map<string, number[]>();
  const playerRatings = new Map<string, number>();
  const playerStats = new Map<string, { wins: number; losses: number; draws: number }>();
  const sseClients = new Map<string, Set<Response>>();

  const clearTurnUndo = (matchId: string): void => {
    turnUndoStacks.delete(matchId);
  };

  let totalOnlineCommission = 0;
  let totalOnlineVolume = 0;
  let totalOnlineMatchesCompleted = 0;

  const getPlayerRating = (phone: string): number => playerRatings.get(phone) ?? 1000;
  const getPlayerRecord = (phone: string) =>
    playerStats.get(phone) ?? { wins: 0, losses: 0, draws: 0 };

  const maskPhonePublic = (phone: string): string => {
    const clean = cleanDigits(phone, 24);
    if (clean.length <= 4) return clean;
    return `${clean.slice(0, 2)}•••${clean.slice(-3)}`;
  };

  function serializeMatchForClient(match: OnlineMatch) {
    return {
      ...match,
      backgammon: match.backgammon
        ? {
            ...match.backgammon,
            canUndo:
              match.status === 'active' &&
              !match.backgammon.needsRoll &&
              (turnUndoStacks.get(match.id)?.length ?? 0) > 0,
          }
        : undefined,
      players: match.players.map((p) => ({
        ...p,
        avatar: onlineAvatars.get(p.phone) || p.avatar || '',
        maskedPhone: maskPhonePublic(p.phone),
      })),
    };
  }

  function findActiveOrRecentMatchForPhone(phone: string): OnlineMatch | null {
    let latestFinished: OnlineMatch | null = null;
    for (const m of onlineMatches.values()) {
      const inMatch = m.players[0].phone === phone || m.players[1].phone === phone;
      if (!inMatch) continue;
      if (m.status === 'confirming' || m.status === 'active') return m;
      if (m.dismissedBy?.includes(phone)) continue;
      const age = Date.now() - (m.finishedAt ?? m.createdAt);
      if (age < 120_000) {
        if (
          !latestFinished ||
          (m.finishedAt ?? m.createdAt) > (latestFinished.finishedAt ?? latestFinished.createdAt)
        ) {
          latestFinished = m;
        }
      }
    }
    return latestFinished;
  }

  function getSearchWindowForWait(waitMs: number): number {
    if (waitMs < 2000) return 200;
    if (waitMs < 5000) return 500;
    return 100_000;
  }

  function buildOnlineStats(phoneRaw?: string) {
    const now = Date.now();
    const phone = phoneRaw ? cleanDigits(phoneRaw, 24) : '';
    const queueEntry = phone ? onlineQueue.get(phone) ?? null : null;
    const activeMatch = phone ? findActiveOrRecentMatchForPhone(phone) : null;
    const waitMs = queueEntry ? Math.max(0, now - queueEntry.joinedAt) : 0;

    let xoQueue = 0;
    let bgQueue = 0;
    for (const q of onlineQueue.values()) {
      if (q.gameId === 'backgammon_3d') bgQueue += 1;
      else xoQueue += 1;
    }

    return {
      rules: {
        betAmount: ONLINE_FIXED_BET,
        totalPot: ONLINE_TOTAL_POT,
        commissionPct: ONLINE_COMMISSION_PCT,
        commissionAmount: ONLINE_COMMISSION_IQD,
        winnerPayout: ONLINE_WINNER_PAYOUT,
        turnTimeoutSec: activeMatch ? activeMatch.turnTimeoutSec : ONLINE_XO_TURN_TIMEOUT_MS / 1000,
      },
      onlineCount: onlinePresence.size,
      queueCount: onlineQueue.size,
      queueByGame: {
        xo_duel: xoQueue,
        backgammon_3d: bgQueue,
      },
      activeMatchesCount: Array.from(onlineMatches.values()).filter(
        (m) => m.status === 'confirming' || m.status === 'active'
      ).length,
      completedMatchesCount: totalOnlineMatchesCompleted,
      totalCommissionIQD: totalOnlineCommission,
      totalVolumeIQD: totalOnlineVolume,
      myRating: phone ? getPlayerRating(phone) : 1000,
      myRecord: phone ? getPlayerRecord(phone) : { wins: 0, losses: 0, draws: 0 },
      myAvatar: phone ? onlineAvatars.get(phone) || '' : '',
      queueState: queueEntry
        ? {
            gameId: queueEntry.gameId,
            joinedAt: queueEntry.joinedAt,
            waitMs,
            searchWindow: getSearchWindowForWait(waitMs),
            duplicateAccountDetected: Boolean(queueEntry.duplicateAccountDetected),
          }
        : null,
      activeMatch: activeMatch ? serializeMatchForClient(activeMatch) : null,
      serverTime: now,
    };
  }

  function sendSseEvent(phone: string, event: string, payload: unknown): void {
    const set = sseClients.get(phone);
    if (!set || set.size === 0) return;
    const line = `event: ${event}\ndata: ${JSON.stringify(payload)}\n\n`;
    for (const res of set) {
      try {
        res.write(line);
      } catch {
        // Ignore broken sockets; cleanup happens on close
      }
    }
  }

  function broadcastOnlineStatsToAll(): void {
    for (const phone of sseClients.keys()) {
      sendSseEvent(phone, 'state', buildOnlineStats(phone));
    }
  }

  function isPlayerOnlineNow(phone: string): boolean {
    const pres = onlinePresence.get(phone);
    if (pres && Date.now() - pres.lastSeen <= ONLINE_HEARTBEAT_TTL_MS) return true;
    const set = sseClients.get(phone);
    return Boolean(set && set.size > 0);
  }

  function isPlayerInActiveMatch(phone: string): boolean {
    for (const m of onlineMatches.values()) {
      if (m.status !== 'confirming' && m.status !== 'active') continue;
      if (m.players[0].phone === phone || m.players[1].phone === phone) return true;
    }
    return false;
  }

  function serializeSocialUser(phone: string) {
    const prof = socialProfiles.get(phone);
    const pres = onlinePresence.get(phone);
    return {
      phone,
      maskedPhone: maskPhonePublic(phone),
      name: pres?.name || prof?.name || 'لاعب',
      refCode: prof?.refCode || '',
      avatar: onlineAvatars.get(phone) || pres?.avatar || prof?.avatar || '',
      rating: getPlayerRating(phone),
      online: isPlayerOnlineNow(phone),
      inMatch: isPlayerInActiveMatch(phone),
      gameId: pres?.gameId || 'backgammon_3d',
    };
  }

  function buildSocialSnapshot(phone: string) {
    const now = Date.now();
    const myProf = socialProfiles.get(phone);
    const friendsList = Array.from(friendEdges.get(phone) ?? [])
      .map((fp) => serializeSocialUser(fp))
      .sort((a, b) => {
        if (a.online !== b.online) return a.online ? -1 : 1;
        return b.rating - a.rating;
      });

    const incomingRequests = Array.from(friendRequests.values())
      .filter((r) => r.toPhone === phone)
      .sort((a, b) => b.createdAt - a.createdAt)
      .map((r) => ({
        id: r.id,
        createdAt: r.createdAt,
        ...serializeSocialUser(r.fromPhone),
      }));

    const outgoingRequests = Array.from(friendRequests.values())
      .filter((r) => r.fromPhone === phone)
      .sort((a, b) => b.createdAt - a.createdAt)
      .map((r) => ({
        id: r.id,
        createdAt: r.createdAt,
        ...serializeSocialUser(r.toPhone),
      }));

    const incomingInvites = Array.from(gameInvites.values())
      .filter((inv) => inv.status === 'pending' && inv.toPhone === phone && inv.expiresAt > now)
      .sort((a, b) => b.createdAt - a.createdAt)
      .map((inv) => ({
        id: inv.id,
        gameId: inv.gameId,
        betAmount: inv.betAmount,
        createdAt: inv.createdAt,
        expiresAt: inv.expiresAt,
        from: serializeSocialUser(inv.fromPhone),
      }));

    const outgoingInvites = Array.from(gameInvites.values())
      .filter((inv) => inv.status === 'pending' && inv.fromPhone === phone && inv.expiresAt > now)
      .sort((a, b) => b.createdAt - a.createdAt)
      .map((inv) => ({
        id: inv.id,
        gameId: inv.gameId,
        betAmount: inv.betAmount,
        createdAt: inv.createdAt,
        expiresAt: inv.expiresAt,
        to: serializeSocialUser(inv.toPhone),
      }));

    return {
      myRefCode: myProf?.refCode || '',
      friends: friendsList,
      incomingRequests,
      outgoingRequests,
      incomingInvites,
      outgoingInvites,
      serverTime: now,
    };
  }

  function sendSocialUpdate(phone: string): void {
    if (!phone) return;
    sendSseEvent(phone, 'social', buildSocialSnapshot(phone));
  }

  function applyEloUpdate(
    winnerPhone: string,
    loserPhone: string,
    isDraw: boolean
  ): { winnerDelta: number; loserDelta: number } {
    const rA = getPlayerRating(winnerPhone);
    const rB = getPlayerRating(loserPhone);
    const eA = 1 / (1 + Math.pow(10, (rB - rA) / 400));
    const eB = 1 - eA;
    const k = 24;
    if (isDraw) {
      const dA = Math.round(k * (0.5 - eA));
      const dB = Math.round(k * (0.5 - eB));
      playerRatings.set(winnerPhone, Math.max(400, rA + dA));
      playerRatings.set(loserPhone, Math.max(400, rB + dB));
      const sA = getPlayerRecord(winnerPhone);
      const sB = getPlayerRecord(loserPhone);
      playerStats.set(winnerPhone, { ...sA, draws: sA.draws + 1 });
      playerStats.set(loserPhone, { ...sB, draws: sB.draws + 1 });
      return { winnerDelta: dA, loserDelta: dB };
    }
    const dW = Math.max(4, Math.round(k * (1 - eA)));
    const dL = Math.min(-4, Math.round(k * (0 - eB)));
    playerRatings.set(winnerPhone, Math.max(400, rA + dW));
    playerRatings.set(loserPhone, Math.max(400, rB + dL));
    const sW = getPlayerRecord(winnerPhone);
    const sL = getPlayerRecord(loserPhone);
    playerStats.set(winnerPhone, { ...sW, wins: sW.wins + 1 });
    playerStats.set(loserPhone, { ...sL, losses: sL.losses + 1 });
    return { winnerDelta: dW, loserDelta: dL };
  }

  function finalizeMatch(
    match: OnlineMatch,
    winnerPhone: string | 'draw',
    reason: OnlineMatch['endReason'],
    winLine: number[] | null = null
  ): void {
    if (match.status === 'finished' || match.status === 'cancelled') return;
    const now = Date.now();
    match.status = reason === 'confirm_failed' ? 'cancelled' : 'finished';
    match.winnerPhone = reason === 'confirm_failed' ? null : winnerPhone;
    match.winLine = winLine;
    match.endReason = reason;
    match.finishedAt = now;

    if (match.backgammon) {
      match.backgammon.validMoves = [];
      match.backgammon.needsRoll = false;
    }
    clearTurnUndo(match.id);

    if (match.status === 'finished') {
      totalOnlineMatchesCompleted += 1;
      totalOnlineVolume += match.totalPot;

      if (winnerPhone === 'draw') {
        const [p0, p1] = match.players;
        const { winnerDelta, loserDelta } = applyEloUpdate(p0.phone, p1.phone, true);
        p0.ratingDelta = winnerDelta;
        p1.ratingDelta = loserDelta;
      } else {
        const winner = match.players.find((p) => p.phone === winnerPhone);
        const loser = match.players.find((p) => p.phone !== winnerPhone);
        if (winner && loser) {
          const { winnerDelta, loserDelta } = applyEloUpdate(winner.phone, loser.phone, false);
          winner.ratingDelta = winnerDelta;
          loser.ratingDelta = loserDelta;
        }
        if (!match.commissionRecorded) {
          match.commissionRecorded = true;
          totalOnlineCommission += match.commissionAmount;
        }
      }
    }

    for (const p of match.players) {
      if (match.gameId === 'backgammon_3d') {
        sendSseEvent(p.phone, 'voice-signal', {
          matchId: match.id,
          fromPhone: 'system',
          type: 'hangup',
          payload: null,
          at: now,
        });
      }
      sendSseEvent(p.phone, 'state', buildOnlineStats(p.phone));
    }
    broadcastOnlineStatsToAll();
  }

  function checkXoWinner(board: CellMark[]): { mark: 'X' | 'O'; line: number[] } | null {
    for (const line of ONLINE_WIN_LINES) {
      const [a, b, c] = line;
      if (board[a] && board[a] === board[b] && board[a] === board[c]) {
        return { mark: board[a]!, line };
      }
    }
    return null;
  }

  function tryMatchPlayers(gameId: OnlineGameKey): OnlineMatch | null {
    const now = Date.now();
    const candidates = Array.from(onlineQueue.values()).filter((entry) => {
      if (entry.gameId !== gameId) return false;
      if (now - entry.lastSeen > ONLINE_HEARTBEAT_TTL_MS) return false;
      const existing = findActiveOrRecentMatchForPhone(entry.phone);
      if (existing && (existing.status === 'confirming' || existing.status === 'active')) {
        return false;
      }
      return true;
    });
    if (candidates.length < 2) return null;

    let bestPair: [QueueEntry, QueueEntry] | null = null;
    let bestScore = Infinity;

    for (let i = 0; i < candidates.length; i++) {
      for (let j = i + 1; j < candidates.length; j++) {
        const a = candidates[i];
        const b = candidates[j];
        if (a.phone === b.phone) continue;

        const waitA = Math.max(0, now - a.joinedAt);
        const waitB = Math.max(0, now - b.joinedAt);
        const ratingGap = Math.abs(a.rating - b.rating);
        const allowedGap = Math.max(
          getSearchWindowForWait(waitA),
          getSearchWindowForWait(waitB)
        );
        // When only 2 players are waiting in this game, match immediately without waiting on rating window
        if (candidates.length > 2 && ratingGap > allowedGap) continue;

        const waitBonus = (waitA + waitB) * 0.025;
        const score = ratingGap - waitBonus;
        if (score < bestScore) {
          bestScore = score;
          bestPair = [a, b];
        }
      }
    }

    if (!bestPair) return null;
    const [first, second] = bestPair;
    return createMatchBetweenPlayers(gameId, first, second);
  }

  function createMatchBetweenPlayers(
    gameId: OnlineGameKey,
    first: { phone: string; name: string; avatar?: string; rating: number },
    second: { phone: string; name: string; avatar?: string; rating: number }
  ): OnlineMatch {
    const now = Date.now();
    onlineQueue.delete(first.phone);
    onlineQueue.delete(second.phone);

    const swap = Math.random() < 0.5;
    const p1 = swap ? second : first;
    const p2 = swap ? first : second;
    const turnTimeoutMs = getTurnTimeoutMs(gameId);

    const matchId = `onl_${now.toString(36)}_${crypto.randomBytes(3).toString('hex')}`;
    const match: OnlineMatch = {
      id: matchId,
      gameId,
      status: 'confirming',
      betAmount: ONLINE_FIXED_BET,
      totalPot: ONLINE_TOTAL_POT,
      commissionPct: ONLINE_COMMISSION_PCT,
      commissionAmount: ONLINE_COMMISSION_IQD,
      winnerPayout: ONLINE_WINNER_PAYOUT,
      turnTimeoutSec: turnTimeoutMs / 1000,
      players: [
        {
          phone: p1.phone,
          name: p1.name,
          avatar: onlineAvatars.get(p1.phone) || p1.avatar || '',
          symbol: 'X',
          color: gameId === 'backgammon_3d' ? 'white' : undefined,
          ratingBefore: p1.rating,
          ratingDelta: 0,
          confirmed: false,
          aborted: false,
          payoutClaimed: false,
        },
        {
          phone: p2.phone,
          name: p2.name,
          avatar: onlineAvatars.get(p2.phone) || p2.avatar || '',
          symbol: 'O',
          color: gameId === 'backgammon_3d' ? 'black' : undefined,
          ratingBefore: p2.rating,
          ratingDelta: 0,
          confirmed: false,
          aborted: false,
          payoutClaimed: false,
        },
      ],
      board: Array(9).fill(null),
      backgammon: gameId === 'backgammon_3d' ? createInitialBackgammonState() : undefined,
      currentTurnPhone: p1.phone,
      turnDeadline: now + turnTimeoutMs,
      confirmDeadline: now + ONLINE_CONFIRM_TIMEOUT_MS,
      winnerPhone: null,
      winLine: null,
      endReason: null,
      createdAt: now,
      finishedAt: null,
      commissionRecorded: false,
    };

    onlineMatches.set(matchId, match);
    sendSseEvent(p1.phone, 'matched', { match: serializeMatchForClient(match) });
    sendSseEvent(p2.phone, 'matched', { match: serializeMatchForClient(match) });
    broadcastOnlineStatsToAll();
    return match;
  }

  const onlineReaperTimer = setInterval(() => {
    const now = Date.now();
    let changed = false;

    for (const [phone, pres] of onlinePresence.entries()) {
      if (now - pres.lastSeen > ONLINE_HEARTBEAT_TTL_MS) {
        onlinePresence.delete(phone);
        changed = true;
      }
    }

    for (const [phone, entry] of onlineQueue.entries()) {
      if (now - entry.lastSeen > ONLINE_HEARTBEAT_TTL_MS) {
        onlineQueue.delete(phone);
        changed = true;
      }
    }

    for (const match of onlineMatches.values()) {
      if (match.status === 'confirming' && now > match.confirmDeadline) {
        finalizeMatch(match, 'draw', 'confirm_failed', null);
        changed = true;
      } else if (match.status === 'active' && now > match.turnDeadline) {
        const opponent = match.players.find((p) => p.phone !== match.currentTurnPhone);
        if (opponent) {
          finalizeMatch(match, opponent.phone, 'timeout', null);
          changed = true;
        }
      } else if (
        (match.status === 'finished' || match.status === 'cancelled') &&
        now - (match.finishedAt ?? match.createdAt) > 10 * 60_000
      ) {
        clearTurnUndo(match.id);
        onlineMatches.delete(match.id);
      }
    }

    // Expire stale friend game invites
    const touchedSocial = new Set<string>();
    for (const [invId, inv] of gameInvites.entries()) {
      if (inv.status === 'pending' && now >= inv.expiresAt) {
        inv.status = 'expired';
        touchedSocial.add(inv.fromPhone);
        touchedSocial.add(inv.toPhone);
      }
      if (inv.status !== 'pending' && now - inv.expiresAt > 30_000) {
        gameInvites.delete(invId);
      }
    }
    for (const ph of touchedSocial) {
      sendSocialUpdate(ph);
    }

    if (tryMatchPlayers('xo_duel')) changed = true;
    if (tryMatchPlayers('backgammon_3d')) changed = true;

    if (changed) {
      broadcastOnlineStatsToAll();
    }
  }, 1000);
  onlineReaperTimer.unref?.();

  app.get('/api/online/stream', (req: Request, res: Response) => {
    const phone = cleanDigits(req.query.phone, 24);
    if (phone.length < 4) {
      res.status(400).json({ ok: false, reason: 'invalid_phone' });
      return;
    }
    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders?.();

    let set = sseClients.get(phone);
    if (!set) {
      set = new Set();
      sseClients.set(phone, set);
    }
    set.add(res);
    res.write(`event: state\ndata: ${JSON.stringify(buildOnlineStats(phone))}\n\n`);
    res.write(`event: social\ndata: ${JSON.stringify(buildSocialSnapshot(phone))}\n\n`);

    const keepAlive = setInterval(() => {
      try {
        res.write(': ping\n\n');
      } catch {
        clearInterval(keepAlive);
      }
    }, 15_000);
    keepAlive.unref?.();

    req.on('close', () => {
      clearInterval(keepAlive);
      const current = sseClients.get(phone);
      if (current) {
        current.delete(res);
        if (current.size === 0) sseClients.delete(phone);
      }
    });
  });

  app.get('/api/profile/avatar', (req: Request, res: Response) => {
    const phone = cleanDigits(req.query.phone, 24);
    if (phone.length < 4) {
      res.status(400).json({ ok: false, avatar: '' });
      return;
    }
    res.json({ ok: true, avatar: onlineAvatars.get(phone) || '' });
  });

  app.post('/api/profile/avatar', (req: Request, res: Response) => {
    const body = (req.body || {}) as Record<string, unknown>;
    const phone = cleanDigits(body.phone, 24);
    if (phone.length < 4) {
      res.status(400).json({ ok: false, reason: 'invalid_phone' });
      return;
    }
    const rawAvatar = String(body.avatar ?? '').trim();
    const avatar = rawAvatar ? sanitizeAvatarDataUrl(rawAvatar) : '';
    if (rawAvatar && !avatar) {
      res.status(400).json({ ok: false, reason: 'invalid_avatar' });
      return;
    }
    if (avatar) {
      onlineAvatars.set(phone, avatar);
    } else {
      onlineAvatars.delete(phone);
    }
    persistAvatarsToDisk();

    const p = onlinePresence.get(phone);
    if (p) p.avatar = avatar;
    const q = onlineQueue.get(phone);
    if (q) q.avatar = avatar;
    for (const m of onlineMatches.values()) {
      for (const mp of m.players) {
        if (mp.phone === phone) mp.avatar = avatar;
      }
    }
    broadcastOnlineStatsToAll();
    res.json({ ok: true, avatar });
  });

  app.get('/api/online/stats', (req: Request, res: Response) => {
    const phone = cleanDigits(req.query.phone, 24);
    res.json({ ok: true, ...buildOnlineStats(phone) });
  });

  app.post('/api/online/heartbeat', (req: Request, res: Response) => {
    const body = (req.body || {}) as Record<string, unknown>;
    const phone = cleanDigits(body.phone, 24);
    const name = cleanText(body.name, 80) || 'لاعب';
    const gameId = sanitizeGameKey(body.gameId);
    if (phone.length < 4) {
      res.status(400).json({ ok: false, reason: 'invalid_phone' });
      return;
    }
    const incomingAvatar = body.avatar ? sanitizeAvatarDataUrl(body.avatar) : '';
    if (incomingAvatar && !onlineAvatars.has(phone)) {
      onlineAvatars.set(phone, incomingAvatar);
      persistAvatarsToDisk();
    }
    const avatar = onlineAvatars.get(phone) || incomingAvatar || '';
    const clientId = cleanText(body.clientId, 64);
    const now = Date.now();
    onlinePresence.set(phone, { phone, name, avatar, gameId, lastSeen: now });
    upsertSocialProfile(phone, name, body.refCode, avatar);
    const q = onlineQueue.get(phone);
    if (q) {
      if (clientId && q.clientId && q.clientId !== clientId) {
        q.duplicateAccountDetected = true;
      }
      q.lastSeen = now;
      q.name = name;
      q.avatar = avatar;
      tryMatchPlayers(q.gameId);
    } else if (body.searchingGameId) {
      // Automatically recover a searching player if their tab woke up or server briefly restarted
      const desiredGame = sanitizeGameKey(body.searchingGameId);
      const existingMatch = findActiveOrRecentMatchForPhone(phone);
      if (!existingMatch || (existingMatch.status !== 'confirming' && existingMatch.status !== 'active')) {
        onlineQueue.set(phone, {
          phone,
          clientId: clientId || undefined,
          name,
          avatar,
          gameId: desiredGame,
          rating: getPlayerRating(phone),
          joinedAt: now,
          lastSeen: now,
          duplicateAccountDetected: false,
        });
        tryMatchPlayers(desiredGame);
      }
    }
    res.json({ ok: true, ...buildOnlineStats(phone) });
  });

  app.post('/api/online/queue/join', (req: Request, res: Response) => {
    const body = (req.body || {}) as Record<string, unknown>;
    const phone = cleanDigits(body.phone, 24);
    const name = cleanText(body.name, 80) || 'لاعب';
    const balance = cleanNumber(body.balance, 0, 1_000_000_000);
    const gameId = sanitizeGameKey(body.gameId);
    if (phone.length < 4) {
      res.status(400).json({ ok: false, reason: 'invalid_phone' });
      return;
    }
    if (balance < ONLINE_FIXED_BET) {
      res.status(400).json({ ok: false, reason: 'insufficient_balance' });
      return;
    }
    const incomingAvatar = body.avatar ? sanitizeAvatarDataUrl(body.avatar) : '';
    if (incomingAvatar && !onlineAvatars.has(phone)) {
      onlineAvatars.set(phone, incomingAvatar);
      persistAvatarsToDisk();
    }
    const avatar = onlineAvatars.get(phone) || incomingAvatar || '';

    const now = Date.now();
    onlinePresence.set(phone, { phone, name, avatar, gameId, lastSeen: now });

    const existing = findActiveOrRecentMatchForPhone(phone);
    if (existing && (existing.status === 'confirming' || existing.status === 'active')) {
      res.json({ ok: true, status: 'matched', ...buildOnlineStats(phone) });
      return;
    }

    const clientId = cleanText(body.clientId, 64);
    const prevQ = onlineQueue.get(phone);
    const sameAccountTab = Boolean(
      prevQ && clientId && prevQ.clientId && prevQ.clientId !== clientId && now - prevQ.lastSeen <= ONLINE_HEARTBEAT_TTL_MS
    );

    onlineQueue.set(phone, {
      phone,
      clientId: clientId || prevQ?.clientId,
      name,
      avatar,
      gameId,
      rating: getPlayerRating(phone),
      joinedAt: prevQ?.gameId === gameId ? prevQ.joinedAt : now,
      lastSeen: now,
      duplicateAccountDetected: sameAccountTab,
    });

    const matched = tryMatchPlayers(gameId);
    broadcastOnlineStatsToAll();
    const afterStats = buildOnlineStats(phone);
    res.json({
      ok: true,
      sameAccountConflict: sameAccountTab,
      status:
        matched ||
        (afterStats.activeMatch &&
          (afterStats.activeMatch.status === 'confirming' ||
            afterStats.activeMatch.status === 'active'))
          ? 'matched'
          : 'searching',
      ...afterStats,
    });
  });

  app.post('/api/online/queue/leave', (req: Request, res: Response) => {
    const body = (req.body || {}) as Record<string, unknown>;
    const phone = cleanDigits(body.phone, 24);
    if (phone.length >= 4) {
      onlineQueue.delete(phone);
      broadcastOnlineStatsToAll();
    }
    res.json({ ok: true, ...buildOnlineStats(phone) });
  });

  app.post('/api/online/match/confirm', (req: Request, res: Response) => {
    const body = (req.body || {}) as Record<string, unknown>;
    const matchId = cleanText(body.matchId, 128);
    const phone = cleanDigits(body.phone, 24);
    const match = onlineMatches.get(matchId);
    if (!match) {
      res.status(404).json({ ok: false, reason: 'match_not_found' });
      return;
    }
    const player = match.players.find((p) => p.phone === phone);
    if (!player) {
      res.status(403).json({ ok: false, reason: 'not_in_match' });
      return;
    }
    if (match.status === 'confirming') {
      player.confirmed = true;
      if (match.players[0].confirmed && match.players[1].confirmed) {
        const now = Date.now();
        match.status = 'active';
        match.turnDeadline = now + getTurnTimeoutMs(match.gameId);

        if (match.gameId === 'backgammon_3d' && match.backgammon) {
          // Automatic CSPRNG opening roll: 1 die for White, 1 die for Black (re-roll ties)
          let whiteDie = 1 + crypto.randomInt(6);
          let blackDie = 1 + crypto.randomInt(6);
          let rerolls = 0;
          while (whiteDie === blackDie) {
            rerolls += 1;
            whiteDie = 1 + crypto.randomInt(6);
            blackDie = 1 + crypto.randomInt(6);
          }
          const winnerColor: BgColor = whiteDie > blackDie ? 'white' : 'black';
          const highDie = Math.max(whiteDie, blackDie);
          const lowDie = Math.min(whiteDie, blackDie);
          const winnerPlayer =
            match.players.find((p) => p.color === winnerColor) ?? match.players[0];

          const bg = match.backgammon;
          clearTurnUndo(match.id);
          bg.openingRoll = {
            white: whiteDie,
            black: blackDie,
            winner: winnerColor,
            rerolls,
            active: true,
            at: now,
          };
          bg.dice = [highDie, lowDie];
          bg.remainingDice = [highDie, lowDie];
          bg.rollId += 1;
          bg.needsRoll = false;
          match.currentTurnPhone = winnerPlayer.phone;
          bg.validMoves = computeValidBgMoves(bg, winnerColor);
          bg.statusText =
            rerolls > 0
              ? `القرعة (بعد إعادة التعادل): أبيض (${whiteDie}) × أسود (${blackDie}) — يبدأ ${winnerPlayer.name}`
              : `القرعة: أبيض (${whiteDie}) × أسود (${blackDie}) — يبدأ ${winnerPlayer.name}`;
        }
      }
      broadcastOnlineStatsToAll();
    }
    res.json({ ok: true, ...buildOnlineStats(phone) });
  });

  app.post('/api/online/match/abort', (req: Request, res: Response) => {
    const body = (req.body || {}) as Record<string, unknown>;
    const matchId = cleanText(body.matchId, 128);
    const phone = cleanDigits(body.phone, 24);
    const match = onlineMatches.get(matchId);
    if (!match) {
      res.status(404).json({ ok: false, reason: 'match_not_found' });
      return;
    }
    const player = match.players.find((p) => p.phone === phone);
    if (!player) {
      res.status(403).json({ ok: false, reason: 'not_in_match' });
      return;
    }
    if (match.status === 'confirming') {
      player.aborted = true;
      finalizeMatch(match, 'draw', 'confirm_failed', null);
    }
    res.json({ ok: true, ...buildOnlineStats(phone) });
  });

  app.post('/api/online/match/roll', (req: Request, res: Response) => {
    const body = (req.body || {}) as Record<string, unknown>;
    const matchId = cleanText(body.matchId, 128);
    const phone = cleanDigits(body.phone, 24);
    const match = onlineMatches.get(matchId);
    if (!match || !match.backgammon) {
      res.status(404).json({ ok: false, reason: 'match_not_found' });
      return;
    }
    if (match.status !== 'active') {
      res.status(409).json({ ok: false, reason: 'match_not_active' });
      return;
    }
    const player = match.players.find((p) => p.phone === phone);
    const opponent = match.players.find((p) => p.phone !== phone);
    if (!player || !opponent || !player.color) {
      res.status(403).json({ ok: false, reason: 'not_in_match' });
      return;
    }
    if (match.currentTurnPhone !== phone) {
      res.status(409).json({ ok: false, reason: 'not_your_turn' });
      return;
    }
    const bg = match.backgammon;
    if (!bg.needsRoll) {
      res.status(409).json({ ok: false, reason: 'already_rolled' });
      return;
    }

    clearTurnUndo(match.id);
    const d1 = 1 + crypto.randomInt(6);
    const d2 = 1 + crypto.randomInt(6);
    bg.openingRoll = null;
    bg.dice = [d1, d2];
    bg.remainingDice = d1 === d2 ? [d1, d1, d1, d1] : [d1, d2];
    bg.rollId += 1;
    bg.needsRoll = false;
    bg.validMoves = computeValidBgMoves(bg, player.color);
    match.turnDeadline = Date.now() + ONLINE_BG_TURN_TIMEOUT_MS;

    if (bg.validMoves.length === 0) {
      bg.remainingDice = [];
      bg.needsRoll = true;
      bg.statusText = `لا توجد نقلات متاحة (${d1}-${d2}) — انتقل الدور إلى ${opponent.name}`;
      match.currentTurnPhone = opponent.phone;
    } else {
      bg.statusText =
        d1 === d2
          ? `دبل ${d1}! لديك 4 نقلات`
          : `النرد: ${d1} و ${d2} — اختر حجراً لتحريكه`;
    }

    broadcastOnlineStatsToAll();
    res.json({ ok: true, ...buildOnlineStats(phone) });
  });

  app.post('/api/online/match/move', (req: Request, res: Response) => {
    const body = (req.body || {}) as Record<string, unknown>;
    const matchId = cleanText(body.matchId, 128);
    const phone = cleanDigits(body.phone, 24);
    const match = onlineMatches.get(matchId);
    if (!match) {
      res.status(404).json({ ok: false, reason: 'match_not_found' });
      return;
    }
    if (match.status !== 'active') {
      res.status(409).json({ ok: false, reason: 'match_not_active' });
      return;
    }
    const player = match.players.find((p) => p.phone === phone);
    const opponent = match.players.find((p) => p.phone !== phone);
    if (!player || !opponent) {
      res.status(403).json({ ok: false, reason: 'not_in_match' });
      return;
    }
    if (match.currentTurnPhone !== phone) {
      res.status(409).json({ ok: false, reason: 'not_your_turn' });
      return;
    }

    if (match.gameId === 'xo_duel') {
      const cellIndex = Number(body.cellIndex);
      if (!Number.isInteger(cellIndex) || cellIndex < 0 || cellIndex > 8) {
        res.status(400).json({ ok: false, reason: 'invalid_cell' });
        return;
      }
      if (match.board[cellIndex] !== null) {
        res.status(409).json({ ok: false, reason: 'cell_occupied' });
        return;
      }
      match.board[cellIndex] = player.symbol;
      const winResult = checkXoWinner(match.board);
      if (winResult) {
        finalizeMatch(match, player.phone, 'win', winResult.line);
      } else if (match.board.every((cell) => cell !== null)) {
        finalizeMatch(match, 'draw', 'draw', null);
      } else {
        match.currentTurnPhone = opponent.phone;
        match.turnDeadline = Date.now() + ONLINE_XO_TURN_TIMEOUT_MS;
        broadcastOnlineStatsToAll();
      }
      res.json({ ok: true, ...buildOnlineStats(phone) });
      return;
    }

    // Backgammon 3D server-authoritative move execution
    const bg = match.backgammon;
    const color = player.color;
    if (!bg || !color || bg.needsRoll) {
      res.status(409).json({ ok: false, reason: 'must_roll_first' });
      return;
    }

    const fromRaw = body.from;
    const toRaw = body.to;
    const parsePoint = (v: unknown): number | null => {
      if (typeof v === 'number' && Number.isInteger(v) && v >= 0 && v <= 23) return v;
      if (typeof v === 'string' && /^\d+$/.test(v.trim())) {
        const n = Number(v.trim());
        if (Number.isInteger(n) && n >= 0 && n <= 23) return n;
      }
      return null;
    };
    const from: number | 'bar' | null = fromRaw === 'bar' ? 'bar' : parsePoint(fromRaw);
    const to: number | 'off' | null = toRaw === 'off' ? 'off' : parsePoint(toRaw);

    const legal =
      from !== null && to !== null
        ? bg.validMoves.find((mv) => mv.from === from && mv.to === to)
        : undefined;
    if (!legal || from === null || to === null) {
      res.status(409).json({ ok: false, reason: 'illegal_move' });
      return;
    }

    // Save turn-scoped snapshot before applying move so player can undo cleanly before turn ends
    const snapshot: BgTurnSnapshot = {
      points: [...bg.points],
      bar: { ...bg.bar },
      borneOff: { ...bg.borneOff },
      remainingDice: [...bg.remainingDice],
      validMoves: bg.validMoves.map((mv) => ({ ...mv })),
      lastMove: bg.lastMove ? { ...bg.lastMove } : null,
      statusText: bg.statusText,
    };
    const undoStack = turnUndoStacks.get(match.id) ?? [];
    undoStack.push(snapshot);
    turnUndoStacks.set(match.id, undoStack);

    const sign = color === 'white' ? 1 : -1;
    const oppColor: BgColor = color === 'white' ? 'black' : 'white';
    let hit = false;

    // Remove checker from origin
    if (from === 'bar') {
      bg.bar[color] -= 1;
    } else {
      bg.points[from] -= sign;
    }

    // Place checker on destination (handling hit & bear-off)
    if (to === 'off') {
      bg.borneOff[color] += 1;
    } else {
      const destCount = bg.points[to];
      if ((color === 'white' && destCount === -1) || (color === 'black' && destCount === 1)) {
        hit = true;
        bg.points[to] = sign;
        bg.bar[oppColor] += 1;
      } else {
        bg.points[to] += sign;
      }
    }

    // Consume used die
    const dieIdx = bg.remainingDice.indexOf(legal.die);
    if (dieIdx !== -1) bg.remainingDice.splice(dieIdx, 1);
    bg.lastMove = { from, to, hit, color };

    // Check victory (all 15 checkers borne off)
    if (bg.borneOff[color] >= 15) {
      bg.statusText = `أخرج ${player.name} جميع أحجاره وفاز بالجولة!`;
      finalizeMatch(match, player.phone, 'win', null);
      res.json({ ok: true, ...buildOnlineStats(phone) });
      return;
    }

    // Recompute legal moves or pass turn
    if (bg.remainingDice.length === 0) {
      clearTurnUndo(match.id);
      if (bg.openingRoll?.active) bg.openingRoll = { ...bg.openingRoll, active: false };
      bg.needsRoll = true;
      bg.validMoves = [];
      bg.statusText = hit
        ? `ضربة! دور ${opponent.name} الآن`
        : `دور ${opponent.name} — اضغط «ارمِ النرد»`;
      match.currentTurnPhone = opponent.phone;
    } else {
      const nextMoves = computeValidBgMoves(bg, color);
      if (nextMoves.length === 0) {
        clearTurnUndo(match.id);
        if (bg.openingRoll?.active) bg.openingRoll = { ...bg.openingRoll, active: false };
        bg.remainingDice = [];
        bg.needsRoll = true;
        bg.validMoves = [];
        bg.statusText = `لا توجد نقلات متبقية — انتقل الدور إلى ${opponent.name}`;
        match.currentTurnPhone = opponent.phone;
      } else {
        bg.validMoves = nextMoves;
        bg.statusText = hit
          ? `ضربة ناجحة! متبقي ${bg.remainingDice.join(' , ')}`
          : `النقلات المتبقية: ${bg.remainingDice.join(' , ')}`;
      }
    }

    match.turnDeadline = Date.now() + ONLINE_BG_TURN_TIMEOUT_MS;
    broadcastOnlineStatsToAll();
    res.json({ ok: true, ...buildOnlineStats(phone) });
  });

  app.post('/api/online/match/undo', (req: Request, res: Response) => {
    const body = (req.body || {}) as Record<string, unknown>;
    const matchId = cleanText(body.matchId, 128);
    const phone = cleanDigits(body.phone, 24);
    const match = onlineMatches.get(matchId);
    if (!match || !match.backgammon) {
      res.status(404).json({ ok: false, reason: 'match_not_found' });
      return;
    }
    if (match.status !== 'active') {
      res.status(409).json({ ok: false, reason: 'match_not_active' });
      return;
    }
    const player = match.players.find((p) => p.phone === phone);
    if (!player) {
      res.status(403).json({ ok: false, reason: 'not_in_match' });
      return;
    }
    if (match.currentTurnPhone !== phone) {
      res.status(409).json({ ok: false, reason: 'not_your_turn' });
      return;
    }
    const bg = match.backgammon;
    if (bg.needsRoll) {
      res.status(409).json({ ok: false, reason: 'nothing_to_undo' });
      return;
    }
    const undoStack = turnUndoStacks.get(match.id);
    if (!undoStack || undoStack.length === 0) {
      res.status(409).json({ ok: false, reason: 'nothing_to_undo' });
      return;
    }

    const prev = undoStack.pop()!;
    if (undoStack.length === 0) {
      turnUndoStacks.delete(match.id);
    }

    bg.points = [...prev.points];
    bg.bar = { ...prev.bar };
    bg.borneOff = { ...prev.borneOff };
    bg.remainingDice = [...prev.remainingDice];
    bg.validMoves = prev.validMoves.map((mv) => ({ ...mv }));
    bg.lastMove = prev.lastMove ? { ...prev.lastMove } : null;
    bg.needsRoll = false;
    bg.statusText = `تم التراجع عن الخطوة — متبقي: ${bg.remainingDice.join(' , ')}`;

    match.turnDeadline = Date.now() + ONLINE_BG_TURN_TIMEOUT_MS;
    broadcastOnlineStatsToAll();
    res.json({ ok: true, ...buildOnlineStats(phone) });
  });

  app.post('/api/online/voice/signal', (req: Request, res: Response) => {
    const body = (req.body || {}) as Record<string, unknown>;
    const matchId = cleanText(body.matchId, 128);
    const phone = cleanDigits(body.phone, 24);
    const typeRaw = String(body.type ?? '').trim();
    const allowedTypes = new Set(['ready', 'offer', 'answer', 'ice', 'hangup', 'mic-state']);
    if (!allowedTypes.has(typeRaw)) {
      res.status(400).json({ ok: false, reason: 'invalid_signal_type' });
      return;
    }

    const match = onlineMatches.get(matchId);
    if (!match || match.gameId !== 'backgammon_3d') {
      res.status(404).json({ ok: false, reason: 'match_not_found' });
      return;
    }
    if (match.status !== 'active') {
      res.status(403).json({ ok: false, reason: 'voice_only_during_active_match' });
      return;
    }
    const sender = match.players.find((p) => p.phone === phone);
    const opponent = match.players.find((p) => p.phone !== phone);
    if (!sender || !opponent) {
      res.status(403).json({ ok: false, reason: 'not_in_match' });
      return;
    }

    // Simple per-sender rate cap (max 60 signals / 10 seconds)
    const now = Date.now();
    const recent = (voiceSignalBuckets.get(phone) ?? []).filter((t) => now - t < 10_000);
    if (recent.length >= 60) {
      res.status(429).json({ ok: false, reason: 'rate_limited' });
      return;
    }
    recent.push(now);
    voiceSignalBuckets.set(phone, recent);

    const payload = body.payload ?? null;
    try {
      const encoded = JSON.stringify(payload);
      if (encoded && encoded.length > 16_384) {
        res.status(413).json({ ok: false, reason: 'payload_too_large' });
        return;
      }
    } catch {
      res.status(400).json({ ok: false, reason: 'invalid_payload' });
      return;
    }

    sendSseEvent(opponent.phone, 'voice-signal', {
      matchId: match.id,
      fromPhone: phone,
      type: typeRaw,
      payload,
      at: now,
    });
    res.json({ ok: true });
  });

  app.post('/api/online/match/forfeit', (req: Request, res: Response) => {
    const body = (req.body || {}) as Record<string, unknown>;
    const matchId = cleanText(body.matchId, 128);
    const phone = cleanDigits(body.phone, 24);
    const match = onlineMatches.get(matchId);
    if (!match) {
      res.status(404).json({ ok: false, reason: 'match_not_found' });
      return;
    }
    const opponent = match.players.find((p) => p.phone !== phone);
    if (!opponent) {
      res.status(403).json({ ok: false, reason: 'not_in_match' });
      return;
    }
    if (match.status === 'active') {
      finalizeMatch(match, opponent.phone, 'forfeit', null);
    } else if (match.status === 'confirming') {
      finalizeMatch(match, 'draw', 'confirm_failed', null);
    }
    res.json({ ok: true, ...buildOnlineStats(phone) });
  });

  app.post('/api/online/match/claim', (req: Request, res: Response) => {
    const body = (req.body || {}) as Record<string, unknown>;
    const matchId = cleanText(body.matchId, 128);
    const phone = cleanDigits(body.phone, 24);
    const match = onlineMatches.get(matchId);
    if (!match) {
      res.status(404).json({ ok: false, reason: 'match_not_found' });
      return;
    }
    const player = match.players.find((p) => p.phone === phone);
    if (!player) {
      res.status(403).json({ ok: false, reason: 'not_in_match' });
      return;
    }
    if (match.status !== 'finished' && match.status !== 'cancelled') {
      res.status(409).json({ ok: false, reason: 'not_settled' });
      return;
    }
    if (player.payoutClaimed) {
      res.json({ ok: true, alreadyClaimed: true, amount: 0 });
      return;
    }

    let amount = 0;
    let kind: 'win' | 'draw_refund' | 'cancel_refund' | 'loss' = 'loss';
    if (match.status === 'cancelled') {
      if (player.confirmed && !player.aborted) {
        amount = match.betAmount;
        kind = 'cancel_refund';
      }
    } else if (match.winnerPhone === 'draw') {
      amount = match.betAmount;
      kind = 'draw_refund';
    } else if (match.winnerPhone === phone) {
      amount = match.winnerPayout; // 750 IQD (1000 - 25% commission)
      kind = 'win';
    }

    player.payoutClaimed = true;
    res.json({
      ok: true,
      alreadyClaimed: false,
      amount,
      kind,
      commissionAmount: match.commissionAmount,
    });
  });

  app.post('/api/online/match/rematch', (req: Request, res: Response) => {
    const body = (req.body || {}) as Record<string, unknown>;
    const matchId = cleanText(body.matchId, 128);
    const phone = cleanDigits(body.phone, 24);
    const match = onlineMatches.get(matchId);
    if (!match) {
      res.status(404).json({ ok: false, reason: 'match_not_found' });
      return;
    }
    if (match.status !== 'finished' && match.status !== 'cancelled') {
      res.status(409).json({ ok: false, reason: 'match_not_finished' });
      return;
    }
    const player = match.players.find((p) => p.phone === phone);
    const opponent = match.players.find((p) => p.phone !== phone);
    if (!player || !opponent) {
      res.status(403).json({ ok: false, reason: 'not_in_match' });
      return;
    }

    // If rematch was already created by the other player's simultaneous click, just return it
    if (match.rematchMatchId && onlineMatches.has(match.rematchMatchId)) {
      res.json({
        ok: true,
        status: 'started',
        rematchMatchId: match.rematchMatchId,
        ...buildOnlineStats(phone),
      });
      return;
    }

    if (match.rematchDeclinedBy?.includes(opponent.phone)) {
      res.status(409).json({ ok: false, reason: 'opponent_declined' });
      return;
    }

    if (!match.rematchVotes) match.rematchVotes = [];
    if (!match.rematchVotes.includes(phone)) {
      match.rematchVotes.push(phone);
    }
    if (match.rematchDeclinedBy) {
      match.rematchDeclinedBy = match.rematchDeclinedBy.filter((p) => p !== phone);
    }

    const bothAgreed =
      match.rematchVotes.includes(match.players[0].phone) &&
      match.rematchVotes.includes(match.players[1].phone);

    if (!bothAgreed) {
      broadcastOnlineStatsToAll();
      res.json({ ok: true, status: 'waiting', ...buildOnlineStats(phone) });
      return;
    }

    // Both players agreed! Create a fresh match with swapped colors/symbols fairly
    const now = Date.now();
    const p1 = match.players[1];
    const p2 = match.players[0];
    const turnTimeoutMs = getTurnTimeoutMs(match.gameId);
    const newMatchId = `onl_${now.toString(36)}_${crypto.randomBytes(3).toString('hex')}`;

    const rematch: OnlineMatch = {
      id: newMatchId,
      gameId: match.gameId,
      status: 'confirming',
      betAmount: ONLINE_FIXED_BET,
      totalPot: ONLINE_TOTAL_POT,
      commissionPct: ONLINE_COMMISSION_PCT,
      commissionAmount: ONLINE_COMMISSION_IQD,
      winnerPayout: ONLINE_WINNER_PAYOUT,
      turnTimeoutSec: turnTimeoutMs / 1000,
      players: [
        {
          phone: p1.phone,
          name: p1.name,
          avatar: onlineAvatars.get(p1.phone) || p1.avatar || '',
          symbol: 'X',
          color: match.gameId === 'backgammon_3d' ? 'white' : undefined,
          ratingBefore: getPlayerRating(p1.phone),
          ratingDelta: 0,
          confirmed: false,
          aborted: false,
          payoutClaimed: false,
        },
        {
          phone: p2.phone,
          name: p2.name,
          avatar: onlineAvatars.get(p2.phone) || p2.avatar || '',
          symbol: 'O',
          color: match.gameId === 'backgammon_3d' ? 'black' : undefined,
          ratingBefore: getPlayerRating(p2.phone),
          ratingDelta: 0,
          confirmed: false,
          aborted: false,
          payoutClaimed: false,
        },
      ],
      board: Array(9).fill(null),
      backgammon: match.gameId === 'backgammon_3d' ? createInitialBackgammonState() : undefined,
      currentTurnPhone: p1.phone,
      turnDeadline: now + turnTimeoutMs,
      confirmDeadline: now + ONLINE_CONFIRM_TIMEOUT_MS,
      winnerPhone: null,
      winLine: null,
      endReason: null,
      createdAt: now,
      finishedAt: null,
      commissionRecorded: false,
    };

    match.rematchMatchId = newMatchId;
    match.dismissedBy = [match.players[0].phone, match.players[1].phone];
    onlineMatches.set(newMatchId, rematch);
    // Remove either player from matchmaking queue if they were searching
    onlineQueue.delete(p1.phone);
    onlineQueue.delete(p2.phone);

    sendSseEvent(p1.phone, 'matched', { match: serializeMatchForClient(rematch) });
    sendSseEvent(p2.phone, 'matched', { match: serializeMatchForClient(rematch) });
    broadcastOnlineStatsToAll();

    res.json({
      ok: true,
      status: 'started',
      rematchMatchId: newMatchId,
      ...buildOnlineStats(phone),
    });
  });

  app.post('/api/online/match/rematch/decline', (req: Request, res: Response) => {
    const body = (req.body || {}) as Record<string, unknown>;
    const matchId = cleanText(body.matchId, 128);
    const phone = cleanDigits(body.phone, 24);
    const match = onlineMatches.get(matchId);
    if (match && (match.status === 'finished' || match.status === 'cancelled')) {
      const inMatch = match.players.some((p) => p.phone === phone);
      if (inMatch && !match.rematchMatchId) {
        if (!match.rematchDeclinedBy) match.rematchDeclinedBy = [];
        if (!match.rematchDeclinedBy.includes(phone)) {
          match.rematchDeclinedBy.push(phone);
        }
        if (match.rematchVotes) {
          match.rematchVotes = match.rematchVotes.filter((p) => p !== phone);
        }
        broadcastOnlineStatsToAll();
      }
    }
    res.json({ ok: true, ...buildOnlineStats(phone) });
  });

  app.post('/api/online/match/dismiss', (req: Request, res: Response) => {
    const body = (req.body || {}) as Record<string, unknown>;
    const matchId = cleanText(body.matchId, 128);
    const phone = cleanDigits(body.phone, 24);
    const match = onlineMatches.get(matchId);
    if (match && (match.status === 'finished' || match.status === 'cancelled')) {
      if (!match.dismissedBy) match.dismissedBy = [];
      if (phone && !match.dismissedBy.includes(phone)) {
        match.dismissedBy.push(phone);
      }
      if (phone && !match.rematchMatchId && match.players.some((p) => p.phone === phone)) {
        if (!match.rematchDeclinedBy) match.rematchDeclinedBy = [];
        if (!match.rematchDeclinedBy.includes(phone)) {
          match.rematchDeclinedBy.push(phone);
        }
      }
      const player = match.players.find((p) => p.phone === phone);
      if (player && player.payoutClaimed) {
        const other = match.players.find((p) => p.phone !== phone);
        if (other?.payoutClaimed) {
          clearTurnUndo(matchId);
          onlineMatches.delete(matchId);
        }
      }
      broadcastOnlineStatsToAll();
    }
    res.json({ ok: true, ...buildOnlineStats(phone) });
  });

  // ---- Friends, Invite Codes & Direct Play-With-Friend Invites ----
  app.post('/api/friends/sync-profile', (req: Request, res: Response) => {
    const body = (req.body || {}) as Record<string, unknown>;
    const phone = cleanDigits(body.phone, 24);
    if (phone.length < 4) {
      res.status(400).json({ ok: false, reason: 'invalid_phone' });
      return;
    }
    upsertSocialProfile(phone, body.name, body.refCode, body.avatar);
    res.json({ ok: true, ...buildSocialSnapshot(phone) });
  });

  app.get('/api/friends/state', (req: Request, res: Response) => {
    const phone = cleanDigits(req.query.phone, 24);
    if (phone.length < 4) {
      res.status(400).json({ ok: false, reason: 'invalid_phone' });
      return;
    }
    res.json({ ok: true, ...buildSocialSnapshot(phone) });
  });

  app.get('/api/friends/search', (req: Request, res: Response) => {
    const viewerPhone = cleanDigits(req.query.viewerPhone, 24);
    const code = sanitizeRefCode(req.query.code);
    if (!code || code.length < 3) {
      res.status(400).json({ ok: false, found: false, reason: 'invalid_code' });
      return;
    }
    const targetPhone = refCodeIndex.get(code) || '';
    if (!targetPhone) {
      res.json({ ok: true, found: false, player: null });
      return;
    }
    res.json({
      ok: true,
      found: true,
      player: {
        ...serializeSocialUser(targetPhone),
        relation: getFriendRelation(viewerPhone, targetPhone),
      },
    });
  });

  app.post('/api/friends/request', (req: Request, res: Response) => {
    const body = (req.body || {}) as Record<string, unknown>;
    const fromPhone = cleanDigits(body.fromPhone, 24);
    if (fromPhone.length < 4) {
      res.status(400).json({ ok: false, reason: 'invalid_phone' });
      return;
    }
    upsertSocialProfile(fromPhone, body.fromName, body.fromRefCode, body.fromAvatar);

    let toPhone = cleanDigits(body.toPhone, 24);
    const targetCode = sanitizeRefCode(body.refCode);
    if (!toPhone && targetCode) {
      toPhone = refCodeIndex.get(targetCode) || '';
    }
    if (toPhone.length < 4) {
      res.status(404).json({ ok: false, reason: 'player_not_found' });
      return;
    }
    if (toPhone === fromPhone) {
      res.status(400).json({ ok: false, reason: 'cannot_add_self' });
      return;
    }
    // Register target profile stub if supplied (e.g., discovered via Firestore fallback)
    if (body.toName || targetCode || body.toAvatar) {
      upsertSocialProfile(toPhone, body.toName, targetCode, body.toAvatar);
    }

    if (areFriends(fromPhone, toPhone)) {
      res.json({ ok: true, status: 'already_friends', ...buildSocialSnapshot(fromPhone) });
      return;
    }

    // If the target already sent us a request, accept mutually right away!
    const reverseKey = `${toPhone}->${fromPhone}`;
    if (friendRequests.has(reverseKey)) {
      friendRequests.delete(reverseKey);
      addMutualFriendship(fromPhone, toPhone);
      persistSocialToDisk();
      sendSocialUpdate(fromPhone);
      sendSocialUpdate(toPhone);
      res.json({ ok: true, status: 'accepted', ...buildSocialSnapshot(fromPhone) });
      return;
    }

    const reqKey = `${fromPhone}->${toPhone}`;
    if (!friendRequests.has(reqKey)) {
      friendRequests.set(reqKey, {
        id: `fr_${Date.now().toString(36)}_${crypto.randomBytes(3).toString('hex')}`,
        fromPhone,
        toPhone,
        createdAt: Date.now(),
      });
      persistSocialToDisk();
      sendSocialUpdate(fromPhone);
      sendSocialUpdate(toPhone);
    }
    res.json({ ok: true, status: 'sent', ...buildSocialSnapshot(fromPhone) });
  });

  app.post('/api/friends/respond', (req: Request, res: Response) => {
    const body = (req.body || {}) as Record<string, unknown>;
    const phone = cleanDigits(body.phone, 24);
    const fromPhone = cleanDigits(body.fromPhone, 24);
    const action = body.action === 'accept' ? 'accept' : 'decline';
    if (phone.length < 4 || fromPhone.length < 4) {
      res.status(400).json({ ok: false, reason: 'invalid_phone' });
      return;
    }
    const reqKey = `${fromPhone}->${phone}`;
    if (friendRequests.has(reqKey)) {
      friendRequests.delete(reqKey);
      if (action === 'accept') {
        addMutualFriendship(phone, fromPhone);
        // Clean reverse duplicate if present
        friendRequests.delete(`${phone}->${fromPhone}`);
      }
      persistSocialToDisk();
      sendSocialUpdate(phone);
      sendSocialUpdate(fromPhone);
    }
    res.json({ ok: true, action, ...buildSocialSnapshot(phone) });
  });

  app.post('/api/friends/remove', (req: Request, res: Response) => {
    const body = (req.body || {}) as Record<string, unknown>;
    const phone = cleanDigits(body.phone, 24);
    const targetPhone = cleanDigits(body.targetPhone, 24);
    if (phone.length < 4 || targetPhone.length < 4) {
      res.status(400).json({ ok: false, reason: 'invalid_phone' });
      return;
    }
    removeMutualFriendship(phone, targetPhone);
    friendRequests.delete(`${phone}->${targetPhone}`);
    friendRequests.delete(`${targetPhone}->${phone}`);
    persistSocialToDisk();
    sendSocialUpdate(phone);
    sendSocialUpdate(targetPhone);
    res.json({ ok: true, ...buildSocialSnapshot(phone) });
  });

  app.post('/api/friends/invite', (req: Request, res: Response) => {
    const body = (req.body || {}) as Record<string, unknown>;
    const fromPhone = cleanDigits(body.fromPhone, 24);
    const toPhone = cleanDigits(body.toPhone, 24);
    const gameId = sanitizeGameKey(body.gameId);
    if (fromPhone.length < 4 || toPhone.length < 4) {
      res.status(400).json({ ok: false, reason: 'invalid_phone' });
      return;
    }
    if (fromPhone === toPhone) {
      res.status(400).json({ ok: false, reason: 'cannot_invite_self' });
      return;
    }
    if (isPlayerInActiveMatch(fromPhone)) {
      res.status(409).json({ ok: false, reason: 'sender_in_match' });
      return;
    }
    if (isPlayerInActiveMatch(toPhone)) {
      res.status(409).json({ ok: false, reason: 'friend_in_match' });
      return;
    }
    upsertSocialProfile(fromPhone, body.fromName, body.fromRefCode, body.fromAvatar);

    // Replace any existing pending invite from same sender to same target for same game
    const now = Date.now();
    for (const [id, existing] of gameInvites.entries()) {
      if (
        existing.status === 'pending' &&
        existing.fromPhone === fromPhone &&
        existing.toPhone === toPhone
      ) {
        gameInvites.delete(id);
      }
    }

    const invite: GameInviteRecord = {
      id: `inv_${now.toString(36)}_${crypto.randomBytes(3).toString('hex')}`,
      gameId,
      fromPhone,
      toPhone,
      betAmount: ONLINE_FIXED_BET,
      status: 'pending',
      createdAt: now,
      expiresAt: now + INVITE_TTL_MS,
    };
    gameInvites.set(invite.id, invite);
    sendSocialUpdate(fromPhone);
    sendSocialUpdate(toPhone);
    res.json({ ok: true, inviteId: invite.id, ...buildSocialSnapshot(fromPhone) });
  });

  app.post('/api/friends/invite/respond', (req: Request, res: Response) => {
    const body = (req.body || {}) as Record<string, unknown>;
    const phone = cleanDigits(body.phone, 24);
    const inviteId = cleanText(body.inviteId, 128);
    const action = body.action === 'accept' ? 'accept' : 'decline';
    const invite = gameInvites.get(inviteId);
    if (!invite || invite.status !== 'pending' || invite.expiresAt <= Date.now()) {
      if (invite && invite.status === 'pending') invite.status = 'expired';
      res.status(404).json({ ok: false, reason: 'invite_expired' });
      return;
    }
    if (invite.toPhone !== phone && !(action === 'decline' && invite.fromPhone === phone)) {
      res.status(403).json({ ok: false, reason: 'not_recipient' });
      return;
    }

    if (action === 'decline') {
      invite.status = 'declined';
      sendSocialUpdate(invite.fromPhone);
      sendSocialUpdate(invite.toPhone);
      res.json({ ok: true, action: 'decline', ...buildSocialSnapshot(phone) });
      return;
    }

    if (isPlayerInActiveMatch(invite.fromPhone) || isPlayerInActiveMatch(invite.toPhone)) {
      invite.status = 'expired';
      sendSocialUpdate(invite.fromPhone);
      sendSocialUpdate(invite.toPhone);
      res.status(409).json({ ok: false, reason: 'player_busy' });
      return;
    }

    invite.status = 'accepted';
    const senderInfo = serializeSocialUser(invite.fromPhone);
    const recvInfo = serializeSocialUser(invite.toPhone);
    const match = createMatchBetweenPlayers(
      invite.gameId,
      {
        phone: senderInfo.phone,
        name: senderInfo.name,
        avatar: senderInfo.avatar,
        rating: senderInfo.rating,
      },
      {
        phone: recvInfo.phone,
        name: recvInfo.name,
        avatar: recvInfo.avatar,
        rating: recvInfo.rating,
      }
    );

    sendSocialUpdate(invite.fromPhone);
    sendSocialUpdate(invite.toPhone);
    res.json({
      ok: true,
      action: 'accept',
      matchId: match.id,
      ...buildOnlineStats(phone),
      social: buildSocialSnapshot(phone),
    });
  });

  if (!IS_PROD) {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    const indexPath = path.join(distDir, 'index.html');
    app.use(express.static(distDir));
    app.get('*', (_req: Request, res: Response) => {
      if (fs.existsSync(indexPath)) {
        res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
        res.sendFile(indexPath);
      } else {
        res.status(404).send('Not found');
      }
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Server running on http://localhost:${PORT}`);
  });
}

void bootstrap();
