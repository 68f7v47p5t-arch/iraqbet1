import type {
  CarrierType,
  InstallmentPlan,
  PlatformSettings,
  Referral,
  Transaction,
  TransactionType,
  UserAccount,
  Wallet,
} from '../types';
import {
  fetchCloudAccountBundle,
  pushTransactionToCloud,
  saveCloudAccount,
  updateCloudBalance,
} from './cloudSync';

export const DB_NAME = 'IraqBetCasinoDB_2026_Full';
export const DB_VERSION = 3;
export const WEEKLY_PLAN_RATE = 0.2;
export const WEEKLY_PLAN_MS = 7 * 24 * 60 * 60 * 1000;
export const MIN_WITHDRAW = 5000;
export const WITHDRAW_FEE_RATE = 0.05;
export const ADMIN_PHONE = '1234';
export const ADMIN_DEFAULT_CODE = '1234';
const SYNC_STORAGE_KEY = 'IraqBet_SmartCloud_v1';

const STORES = [
  'users',
  'wallets',
  'installments',
  'transactions',
  'referrals',
  'sessions',
  'otp_logs',
  'auth_resets',
  'payment_requests',
] as const;

type StoreName = (typeof STORES)[number];

let dbInstance: IDBDatabase | null = null;

export function fmtIQD(n: number): string {
  return `${Math.floor(Number(n) || 0).toLocaleString('en-US')} IQD`;
}

export function normalizePhone(raw: string): string {
  const digits = String(raw || '').replace(/\D+/g, '');
  if (digits === ADMIN_PHONE) return ADMIN_PHONE;
  if (digits.startsWith('964') && digits.length >= 12) {
    return `0${digits.slice(3)}`;
  }
  return digits;
}

export function isValidIraqiPhone(phone: string): boolean {
  return phone === ADMIN_PHONE || /^07[5789]\d{8}$/.test(phone);
}

export function isAdminAccount(account: UserAccount | null | undefined): boolean {
  return Boolean(account && account.phone === ADMIN_PHONE && account.role === 'admin');
}

export function validateVoucherAlgorithm(
  carrier: CarrierType,
  voucher: string
): { ok: true; voucher: string } | { ok: false; reason: string } {
  const digits = String(voucher || '').replace(/\D+/g, '');
  if (digits.length < 10 || digits.length > 16) {
    return { ok: false, reason: 'رقم الكرت يجب أن يتكون من 10 إلى 16 رقماً' };
  }
  if (/^(\d)\1+$/.test(digits)) {
    return { ok: false, reason: 'رقم الكرت غير صالح' };
  }
  const sum = digits.split('').reduce((acc, d, idx) => acc + Number(d) * ((idx % 3) + 1), 0);
  if (sum % 7 === 0) {
    return { ok: false, reason: 'فشل تحقق خوارزمية الكرت، جرّب رقماً آخر' };
  }
  return { ok: true, voucher: `${carrier.slice(0, 3).toUpperCase()}_${digits}` };
}

// Login lockout guard (5 attempts / 5 min)
const MAX_LOGIN_ATTEMPTS = 5;
const LOCKOUT_MS = 5 * 60 * 1000;
const loginAttempts: Record<string, { count: number; lockedUntil: number }> = {};

export function getLoginLockRemaining(phone: string): number {
  const rec = loginAttempts[phone];
  if (!rec || !rec.lockedUntil) return 0;
  return Math.max(0, rec.lockedUntil - Date.now());
}

export function recordFailedLogin(phone: string): void {
  const rec = loginAttempts[phone] || { count: 0, lockedUntil: 0 };
  rec.count += 1;
  if (rec.count >= MAX_LOGIN_ATTEMPTS) {
    rec.lockedUntil = Date.now() + LOCKOUT_MS;
    rec.count = 0;
  }
  loginAttempts[phone] = rec;
}

export function clearFailedLogin(phone: string): void {
  delete loginAttempts[phone];
}

// Lightweight Web Audio API sound effects
class SoundEngine {
  private ctx: AudioContext | null = null;
  public muted = false;

  private ensure(): AudioContext | null {
    if (this.muted || typeof window === 'undefined') return null;
    if (!this.ctx) {
      const AC =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (AC) this.ctx = new AC();
    }
    if (this.ctx && this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
    }
    return this.ctx;
  }

  public tone(freq: number, dur = 0.08, type: OscillatorType = 'sine', gainVal = 0.045): void {
    const ctx = this.ensure();
    if (!ctx) return;
    try {
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.type = type;
      osc.frequency.value = freq;
      g.gain.setValueAtTime(gainVal, ctx.currentTime);
      g.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + dur);
      osc.connect(g);
      g.connect(ctx.destination);
      osc.start();
      osc.stop(ctx.currentTime + dur);
    } catch {
      // Ignore audio errors on restricted browsers
    }
  }

  public click(): void {
    this.tone(520, 0.05, 'triangle', 0.035);
  }

  public win(): void {
    this.tone(587, 0.1, 'sine', 0.05);
    setTimeout(() => this.tone(784, 0.14, 'sine', 0.05), 80);
    setTimeout(() => this.tone(1046, 0.2, 'sine', 0.04), 160);
  }

  public lose(): void {
    this.tone(240, 0.14, 'sawtooth', 0.035);
    setTimeout(() => this.tone(175, 0.2, 'sawtooth', 0.03), 100);
  }

  public card(): void {
    this.tone(360, 0.04, 'triangle', 0.025);
  }

  public tick(): void {
    this.tone(680, 0.03, 'square', 0.018);
  }
}

export const sfx = new SoundEngine();

export async function hashPassword(password: string): Promise<string> {
  const raw = String(password || '');
  if (typeof window !== 'undefined' && window.crypto && window.crypto.subtle) {
    const buf = await window.crypto.subtle.digest('SHA-256', new TextEncoder().encode(raw));
    return Array.from(new Uint8Array(buf))
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('');
  }
  return `plain_${raw}`;
}

export function openDB(): Promise<IDBDatabase> {
  if (dbInstance) return Promise.resolve(dbInstance);
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = (e) => {
      const db = (e.target as IDBOpenDBRequest).result;
      STORES.forEach((name) => {
        if (!db.objectStoreNames.contains(name)) {
          db.createObjectStore(name, { keyPath: 'id' });
        }
      });
    };
    req.onsuccess = () => {
      dbInstance = req.result;
      resolve(dbInstance);
    };
    req.onerror = () => reject(req.error);
  });
}

export async function idbPut<T extends { id: string }>(store: StoreName, value: T): Promise<T> {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(store, 'readwrite');
    tx.objectStore(store).put(value);
    tx.oncomplete = () => resolve(value);
    tx.onerror = () => reject(tx.error);
  });
}

export async function idbGet<T>(store: StoreName, id: string): Promise<T | null> {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(store, 'readonly');
    const req = tx.objectStore(store).get(id);
    req.onsuccess = () => resolve((req.result as T) || null);
    req.onerror = () => reject(req.error);
  });
}

export async function idbGetAll<T>(store: StoreName): Promise<T[]> {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(store, 'readonly');
    const req = tx.objectStore(store).getAll();
    req.onsuccess = () => resolve((req.result as T[]) || []);
    req.onerror = () => reject(req.error);
  });
}

export async function idbDelete(store: StoreName, id: string): Promise<void> {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(store, 'readwrite');
    tx.objectStore(store).delete(id);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

const SETTINGS_STORAGE_KEY = 'IraqBet_PlatformSettings_v1';

export const DEFAULT_PLATFORM_SETTINGS: PlatformSettings = {
  maintenanceMode: false,
  allowRegistration: true,
  announcement: '',
  minDeposit: 1000,
  minWithdraw: MIN_WITHDRAW,
  withdrawFeePct: Math.round(WITHDRAW_FEE_RATE * 100),
  weeklyPlanRatePct: Math.round(WEEKLY_PLAN_RATE * 100),
  referralBonusPct: 5,
  crashMaxCap: 35,
  crashRigMode: 'ai',
  disabledGames: [],
  appVersion: 1,
};

export function loadPlatformSettings(): PlatformSettings {
  try {
    const raw = localStorage.getItem(SETTINGS_STORAGE_KEY);
    if (!raw) return { ...DEFAULT_PLATFORM_SETTINGS };
    const parsed = JSON.parse(raw) as Partial<PlatformSettings>;
    return {
      ...DEFAULT_PLATFORM_SETTINGS,
      ...parsed,
      disabledGames: Array.isArray(parsed.disabledGames) ? parsed.disabledGames : [],
    };
  } catch {
    return { ...DEFAULT_PLATFORM_SETTINGS };
  }
}

export function savePlatformSettings(next: PlatformSettings): PlatformSettings {
  try {
    localStorage.setItem(SETTINGS_STORAGE_KEY, JSON.stringify(next));
  } catch {
    // Ignore storage quota errors
  }
  return next;
}

interface SnapshotData {
  phone: string;
  updatedAt: number;
  user: UserAccount;
  wallet: Wallet;
  installments: InstallmentPlan[];
  transactions: Transaction[];
  referrals: Referral[];
}

function readLocalRegistry(): Record<string, SnapshotData> {
  try {
    const raw = localStorage.getItem(SYNC_STORAGE_KEY);
    return raw ? (JSON.parse(raw) as Record<string, SnapshotData>) : {};
  } catch {
    return {};
  }
}

function writeLocalRegistry(reg: Record<string, SnapshotData>): void {
  try {
    localStorage.setItem(SYNC_STORAGE_KEY, JSON.stringify(reg));
  } catch {
    // Ignore storage quota errors
  }
}

function mergeById<T extends { id: string }>(localArr: T[] = [], snapArr: T[] = []): T[] {
  const map = new Map<string, T>();
  for (const item of localArr) {
    if (item?.id) map.set(item.id, item);
  }
  for (const item of snapArr) {
    if (item?.id) map.set(item.id, item);
  }
  return Array.from(map.values());
}

export async function smartAutoSaveUser(phone: string): Promise<void> {
  if (!phone) return;
  try {
    const [user, wallet, plans, txs, refs] = await Promise.all([
      idbGet<UserAccount>('users', phone),
      getWallet(phone),
      idbGetAll<InstallmentPlan>('installments'),
      idbGetAll<Transaction>('transactions'),
      idbGetAll<Referral>('referrals'),
    ]);
    if (!user) return;
    const snap: SnapshotData = {
      phone,
      updatedAt: Date.now(),
      user,
      wallet,
      installments: plans.filter((p) => p.phone === phone),
      transactions: txs.filter((t) => t.phone === phone),
      referrals: refs.filter((r) => r.inviteePhone === phone || r.inviterCode === user.refCode),
    };
    const reg = readLocalRegistry();
    if (!reg[phone] || snap.updatedAt >= (reg[phone].updatedAt || 0)) {
      reg[phone] = snap;
      writeLocalRegistry(reg);
    }
  } catch {
    // Non-fatal snapshot save
  }
}

export async function smartRestoreUserIfNeeded(
  phone: string,
  passwordHash: string | null
): Promise<UserAccount | null> {
  const localUser = await idbGet<UserAccount>('users', phone);

  // 1. Pull latest saved account bundle from Firestore (works across ALL devices & times)
  const cloud = await fetchCloudAccountBundle(phone);
  if (cloud) {
    if (passwordHash && cloud.account.passwordHash && cloud.account.passwordHash !== passwordHash) {
      return cloud.account;
    }
    const localUpdated = localUser?.updatedAt || localUser?.createdAt || 0;
    const cloudUpdated = cloud.account.updatedAt || cloud.account.createdAt || 0;

    if (!localUser || cloudUpdated >= localUpdated) {
      await idbPut('users', { ...cloud.account, id: phone, phone });
      await idbPut('wallets', { id: phone, balance: cloud.balance });
    }
    for (const p of cloud.installments) {
      await idbPut('installments', { ...p, phone });
    }
    for (const t of cloud.transactions) {
      await idbPut('transactions', { ...t, phone });
    }
    for (const r of cloud.referrals) {
      await idbPut('referrals', r);
    }
    if (cloud.tickets.length > 0) {
      try {
        localStorage.setItem(`IraqBet_Tickets_${phone}`, JSON.stringify(cloud.tickets));
      } catch {
        // Ignore storage quota errors
      }
    }
    return idbGet<UserAccount>('users', phone);
  }

  // 2. Offline fallback: local snapshot registry
  const snap = readLocalRegistry()[phone] || null;
  if (!snap || !snap.user) return localUser;
  if (passwordHash && snap.user.passwordHash && snap.user.passwordHash !== passwordHash) {
    return localUser;
  }

  const localUpdated = localUser?.updatedAt || localUser?.createdAt || 0;
  const snapUpdated = snap.updatedAt || 0;
  if (localUser && localUpdated >= snapUpdated) return localUser;

  const localWallet = await getWallet(phone);
  const allPlans = await idbGetAll<InstallmentPlan>('installments');
  const allTx = await idbGetAll<Transaction>('transactions');
  const allRefs = await idbGetAll<Referral>('referrals');

  const winnerUser = snapUpdated >= localUpdated ? snap.user : localUser || snap.user;
  const winnerBalance =
    snapUpdated >= localUpdated ? snap.wallet?.balance ?? localWallet.balance : localWallet.balance;

  await idbPut('users', { ...winnerUser, id: phone, phone });
  await idbPut('wallets', { id: phone, balance: Math.max(0, Math.floor(Number(winnerBalance) || 0)) });

  for (const p of mergeById(
    allPlans.filter((x) => x.phone === phone),
    snap.installments
  )) {
    await idbPut('installments', { ...p, phone });
  }
  for (const t of mergeById(
    allTx.filter((x) => x.phone === phone),
    snap.transactions
  )) {
    await idbPut('transactions', { ...t, phone });
  }
  for (const r of mergeById(allRefs, snap.referrals)) {
    await idbPut('referrals', r);
  }
  return idbGet<UserAccount>('users', phone);
}

export async function ensureAdminAccount(): Promise<void> {
  const existing = await idbGet<UserAccount>('users', ADMIN_PHONE);
  const adminHash = await hashPassword(ADMIN_DEFAULT_CODE);
  if (!existing) {
    const cloudAdmin = await fetchCloudAccountBundle(ADMIN_PHONE);
    if (cloudAdmin) {
      await idbPut<UserAccount>('users', cloudAdmin.account);
      await idbPut<Wallet>('wallets', { id: ADMIN_PHONE, balance: cloudAdmin.balance });
      return;
    }
    const adminAcc: UserAccount = {
      id: ADMIN_PHONE,
      phone: ADMIN_PHONE,
      name: 'الإدارة',
      role: 'admin',
      passwordHash: adminHash,
      refCode: 'ADM1234',
      createdAt: Date.now(),
      updatedAt: Date.now(),
    };
    await idbPut<UserAccount>('users', adminAcc);
    await idbPut<Wallet>('wallets', { id: ADMIN_PHONE, balance: 2500000 });
    void saveCloudAccount(adminAcc, 2500000).catch(() => {});
  } else if (!existing.passwordHash) {
    const fixed = { ...existing, passwordHash: adminHash, updatedAt: Date.now() };
    await idbPut<UserAccount>('users', fixed);
    const w = await getWallet(ADMIN_PHONE);
    void saveCloudAccount(fixed, w.balance).catch(() => {});
  }
}

export async function getWallet(phone: string): Promise<Wallet> {
  const w = await idbGet<Wallet>('wallets', phone);
  return w || { id: phone, balance: 0 };
}

export async function setWalletBalance(phone: string, balance: number): Promise<Wallet> {
  const cleanBalance = Math.max(0, Math.floor(Number(balance) || 0));
  const next = await idbPut<Wallet>('wallets', {
    id: phone,
    balance: cleanBalance,
  });
  await smartAutoSaveUser(phone);
  void updateCloudBalance(phone, cleanBalance);
  return next;
}

export async function recordTx(
  phone: string,
  type: TransactionType,
  amount: number,
  note: string,
  extra?: Pick<Transaction, 'voucher' | 'rawVoucher' | 'carrier'>
): Promise<Transaction> {
  const item: Transaction = {
    id: `tx_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    phone,
    type,
    amount: Math.floor(Number(amount) || 0),
    note,
    createdAt: Date.now(),
    ...extra,
  };
  await idbPut('transactions', item);
  await smartAutoSaveUser(phone);
  void pushTransactionToCloud(phone, item);
  return item;
}
