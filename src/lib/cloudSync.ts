import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  onSnapshot,
  orderBy,
  query,
  runTransaction,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
} from 'firebase/firestore';
import type {
  InstallmentPlan,
  MatchBet,
  MatchBetPick,
  MatchBetStatus,
  MatchItem,
  MatchResultGoals,
  MatchResultWinner,
  OtpRequest,
  PaymentRequest,
  PlatformSettings,
  Referral,
  SettledTicket,
  Transaction,
  UserAccount,
} from '../types';
import { OperationType, db, handleFirestoreError } from './firebase';
import { normalizeMatch } from './matches';

const sanitizeId = (raw: string): string =>
  String(raw || '')
    .replace(/[^a-zA-Z0-9_-]/g, '_')
    .slice(0, 128) || `id_${Date.now()}`;

const sanitizePhone = (raw: string): string =>
  String(raw || '')
    .replace(/\D+/g, '')
    .slice(0, 24);

const sanitizeRefCode = (raw: string): string =>
  String(raw || '')
    .toUpperCase()
    .replace(/[^A-Z0-9_-]/g, '')
    .slice(0, 24);

export interface CloudAccountBundle {
  account: UserAccount;
  balance: number;
  transactions: Transaction[];
  installments: InstallmentPlan[];
  tickets: SettledTicket[];
  referrals: Referral[];
}

export async function saveCloudAccount(
  account: UserAccount,
  balance: number,
): Promise<void> {
  const phone = sanitizePhone(account.phone);
  if (phone.length < 4) return;
  const path = `accounts/${phone}`;
  const ref = doc(db, 'accounts', phone);
  try {
    const snap = await getDoc(ref);
    const cleanName = String(account.name || 'لاعب').trim().slice(0, 80) || 'لاعب';
    const cleanPass = String(account.passwordHash || '').slice(0, 128);
    if (cleanPass.length < 8) return;
    const cleanRef = sanitizeRefCode(account.refCode) || `IRQ${phone.slice(-4)}11`;
    const cleanReferredBy = account.referredBy ? sanitizeRefCode(account.referredBy) : '';
    const clampedBalance = Math.min(1_000_000_000, Math.max(0, Math.floor(Number(balance) || 0)));
    const nowMs = Date.now();

    if (!snap.exists()) {
      await setDoc(ref, {
        id: phone,
        phone,
        name: cleanName,
        role: phone === '1234' ? 'admin' : 'user',
        passwordHash: cleanPass,
        refCode: cleanRef,
        referredBy: cleanReferredBy,
        balance: clampedBalance,
        banned: Boolean(account.banned),
        createdAtMs: Number(account.createdAt) || nowMs,
        updatedAtMs: nowMs,
        updatedAt: serverTimestamp(),
      });
    } else {
      await updateDoc(ref, {
        name: cleanName,
        passwordHash: cleanPass,
        referredBy: cleanReferredBy,
        balance: clampedBalance,
        banned: Boolean(account.banned),
        updatedAtMs: nowMs,
        updatedAt: serverTimestamp(),
      });
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function deleteCloudAccount(phoneRaw: string): Promise<void> {
  const phone = sanitizePhone(phoneRaw);
  if (phone.length < 4 || phone === '1234') return;
  const path = `accounts/${phone}`;
  try {
    await deleteDoc(doc(db, 'accounts', phone));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function updateCloudBalance(phoneRaw: string, balance: number): Promise<void> {
  const phone = sanitizePhone(phoneRaw);
  if (phone.length < 4) return;
  try {
    const snap = await getDoc(doc(db, 'accounts', phone));
    if (!snap.exists()) return;
    await updateDoc(doc(db, 'accounts', phone), {
      balance: Math.min(1_000_000_000, Math.max(0, Math.floor(Number(balance) || 0))),
      updatedAtMs: Date.now(),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    console.warn('Cloud balance update skipped:', error);
  }
}

export interface AtomicBalanceResult {
  ok: boolean;
  balance: number;
  reason?: 'not_found' | 'insufficient_funds' | 'network_error';
}

/**
 * Atomically adjusts a user's authoritative balance on the unified Firestore server.
 * Prevents stale local wallets across devices/countries from overwriting admin deductions or bets.
 */
export async function adjustCloudBalanceAtomic(
  phoneRaw: string,
  deltaRaw: number,
  options?: { requireSufficient?: boolean }
): Promise<AtomicBalanceResult> {
  const phone = sanitizePhone(phoneRaw);
  const delta = Math.trunc(Number(deltaRaw) || 0);
  if (phone.length < 4) return { ok: false, balance: 0, reason: 'not_found' };
  const ref = doc(db, 'accounts', phone);

  const maxAttempts = 3;
  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    try {
      return await runTransaction(db, async (tx) => {
        const snap = await tx.get(ref);
        if (!snap.exists()) {
          return { ok: false, balance: 0, reason: 'not_found' as const };
        }
        const current = Math.max(0, Math.floor(Number(snap.data()?.balance) || 0));
        if (options?.requireSufficient && delta < 0 && current < Math.abs(delta)) {
          return { ok: false, balance: current, reason: 'insufficient_funds' as const };
        }
        const next = Math.min(1_000_000_000, Math.max(0, current + delta));
        tx.update(ref, {
          balance: next,
          updatedAtMs: Date.now(),
          updatedAt: serverTimestamp(),
        });
        return { ok: true, balance: next };
      });
    } catch (error) {
      if (attempt < maxAttempts - 1) {
        await new Promise((resolve) => setTimeout(resolve, 180 * (attempt + 1)));
        continue;
      }
      console.warn('Atomic cloud balance update warning:', phone, error);
      return { ok: false, balance: 0, reason: 'network_error' };
    }
  }
  return { ok: false, balance: 0, reason: 'network_error' };
}

/**
 * Safely updates targeted account fields (e.g., banned status or passwordHash)
 * without overwriting the live authoritative balance.
 */
export async function updateCloudAccountFields(
  phoneRaw: string,
  fields: Partial<Pick<UserAccount, 'banned' | 'passwordHash' | 'name'>>
): Promise<boolean> {
  const phone = sanitizePhone(phoneRaw);
  if (phone.length < 4) return false;
  const payload: Record<string, unknown> = {
    updatedAtMs: Date.now(),
    updatedAt: serverTimestamp(),
  };
  if (typeof fields.banned === 'boolean') payload.banned = fields.banned;
  if (typeof fields.passwordHash === 'string' && fields.passwordHash.length >= 8) {
    payload.passwordHash = fields.passwordHash.slice(0, 128);
  }
  if (typeof fields.name === 'string' && fields.name.trim()) {
    payload.name = fields.name.trim().slice(0, 80);
  }
  try {
    await updateDoc(doc(db, 'accounts', phone), payload);
    return true;
  } catch (error) {
    console.warn('Cloud account field update warning:', phone, error);
    return false;
  }
}

export async function fetchCloudAccountOnly(
  phoneRaw: string,
): Promise<{ account: UserAccount; balance: number } | null> {
  const phone = sanitizePhone(phoneRaw);
  if (phone.length < 4) return null;
  const path = `accounts/${phone}`;
  try {
    const snap = await getDoc(doc(db, 'accounts', phone));
    if (!snap.exists()) return null;
    const d = snap.data() as Record<string, unknown>;
    return {
      account: {
        id: phone,
        phone,
        name: String(d.name || 'لاعب'),
        role: d.role === 'admin' ? 'admin' : 'user',
        passwordHash: String(d.passwordHash || ''),
        refCode: String(d.refCode || `IRQ${phone.slice(-4)}11`),
        referredBy: d.referredBy ? String(d.referredBy) : null,
        createdAt: Number(d.createdAtMs) || Date.now(),
        updatedAt: Number(d.updatedAtMs) || Date.now(),
        banned: Boolean(d.banned),
      },
      balance: Math.max(0, Math.floor(Number(d.balance) || 0)),
    };
  } catch (error) {
    console.warn('Cloud account fetch warning:', path, error);
    return null;
  }
}

export async function fetchCloudAccountBundle(
  phoneRaw: string,
): Promise<CloudAccountBundle | null> {
  const phone = sanitizePhone(phoneRaw);
  if (phone.length < 4) return null;
  const base = await fetchCloudAccountOnly(phone);
  if (!base) return null;

  try {
    const [txSnap, planSnap, ticketSnap, refSnap] = await Promise.all([
      getDocs(
        query(collection(db, 'accounts', phone, 'transactions'), orderBy('createdAtMs', 'desc'), limit(100)),
      ),
      getDocs(
        query(collection(db, 'accounts', phone, 'installments'), orderBy('createdAtMs', 'desc'), limit(50)),
      ),
      getDocs(
        query(collection(db, 'accounts', phone, 'tickets'), orderBy('createdAtMs', 'desc'), limit(50)),
      ),
      getDocs(query(collection(db, 'referrals'), where('inviterCode', '==', base.account.refCode), limit(60))),
    ]);

    const transactions: Transaction[] = txSnap.docs.map((item) => {
      const t = item.data() as Record<string, unknown>;
      return {
        id: String(t.id || item.id),
        phone: String(t.phone || phone),
        type: t.type as Transaction['type'],
        amount: Number(t.amount) || 0,
        note: String(t.note || ''),
        voucher: t.voucher ? String(t.voucher) : undefined,
        rawVoucher: t.rawVoucher ? String(t.rawVoucher) : undefined,
        carrier: t.carrier ? String(t.carrier) : undefined,
        createdAt: Number(t.createdAtMs) || Date.now(),
      };
    });

    const installments: InstallmentPlan[] = planSnap.docs.map((item) => {
      const p = item.data() as Record<string, unknown>;
      return {
        id: String(p.id || item.id),
        phone: String(p.phone || phone),
        principal: Number(p.principal) || 0,
        rate: Number(p.rate) || 0.2,
        profit: Number(p.profit) || 0,
        totalAmount: Number(p.totalAmount) || 0,
        createdAt: Number(p.createdAtMs) || Date.now(),
        dueAt: Number(p.dueAt) || Date.now(),
        status: p.status === 'paid' ? 'paid' : 'locked',
        claimedAt: Number(p.claimedAt) || undefined,
      };
    });

    const tickets: SettledTicket[] = ticketSnap.docs.map((item) => {
      const tk = item.data() as Record<string, unknown>;
      return {
        id: String(tk.id || item.id),
        stake: Number(tk.stake) || 0,
        totalOdd: Number(tk.totalOdd) || 1,
        won: Boolean(tk.won),
        payout: Number(tk.payout) || 0,
        time: String(tk.time || ''),
        createdAt: Number(tk.createdAtMs) || Date.now(),
        picks: String(tk.picksSummary || '')
          .split(' | ')
          .filter(Boolean)
          .map((seg, i) => ({
            matchId: `cloud_${item.id}_${i}`,
            teams: seg,
            league: '',
            market: 'home',
            marketLabel: '',
            odd: Number(tk.totalOdd) || 1,
            kickoffAt: Date.now(),
          })),
      };
    });

    const referrals: Referral[] = refSnap.docs.map((item) => {
      const r = item.data() as Record<string, unknown>;
      return {
        id: String(r.id || item.id),
        inviterCode: String(r.inviterCode || base.account.refCode),
        inviteePhone: String(r.inviteePhone || ''),
        commissionEarned: Number(r.commissionEarned) || 0,
        createdAt: Number(r.createdAtMs) || Date.now(),
      };
    });

    return {
      account: base.account,
      balance: base.balance,
      transactions,
      installments,
      tickets,
      referrals,
    };
  } catch (error) {
    console.warn('Cloud bundle fetch warning:', error);
    return {
      account: base.account,
      balance: base.balance,
      transactions: [],
      installments: [],
      tickets: [],
      referrals: [],
    };
  }
}

export async function listAllCloudAccounts(): Promise<{ account: UserAccount; balance: number }[]> {
  try {
    const snap = await getDocs(query(collection(db, 'accounts'), limit(200)));
    return snap.docs.map((item) => {
      const d = item.data() as Record<string, unknown>;
      const phone = String(d.phone || item.id);
      return {
        account: {
          id: phone,
          phone,
          name: String(d.name || 'لاعب'),
          role: d.role === 'admin' ? 'admin' : 'user',
          passwordHash: String(d.passwordHash || ''),
          refCode: String(d.refCode || `IRQ${phone.slice(-4)}11`),
          referredBy: d.referredBy ? String(d.referredBy) : null,
          createdAt: Number(d.createdAtMs) || Date.now(),
          updatedAt: Number(d.updatedAtMs) || Date.now(),
          banned: Boolean(d.banned),
        },
        balance: Math.max(0, Math.floor(Number(d.balance) || 0)),
      };
    });
  } catch (error) {
    console.warn('Cloud accounts list warning:', error);
    return [];
  }
}

export async function findCloudAccountByRefCode(
  rawCode: string,
): Promise<{ phone: string; name: string; refCode: string } | null> {
  const code = String(rawCode || '')
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9_-]/g, '')
    .slice(0, 24);
  if (code.length < 3) return null;
  try {
    const snap = await getDocs(
      query(collection(db, 'accounts'), where('refCode', '==', code), limit(1)),
    );
    if (snap.empty) return null;
    const item = snap.docs[0];
    const d = item.data() as Record<string, unknown>;
    return {
      phone: String(d.phone || item.id),
      name: String(d.name || 'لاعب'),
      refCode: String(d.refCode || code).toUpperCase(),
    };
  } catch (error) {
    console.warn('Cloud refCode lookup warning:', error);
    return null;
  }
}

export async function pushTransactionToCloud(phoneRaw: string, tx: Transaction): Promise<void> {
  const phone = sanitizePhone(phoneRaw);
  if (phone.length < 4) return;
  const txId = sanitizeId(tx.id);
  const path = `accounts/${phone}/transactions/${txId}`;
  try {
    const payload: Record<string, unknown> = {
      id: txId,
      phone,
      type: tx.type,
      amount: Math.min(1_000_000_000, Math.max(-1_000_000_000, Math.floor(Number(tx.amount) || 0))),
      note: String(tx.note || '').slice(0, 220),
      createdAtMs: Number(tx.createdAt) || Date.now(),
      createdAt: serverTimestamp(),
    };
    if (tx.voucher) payload.voucher = String(tx.voucher).slice(0, 40);
    if (tx.rawVoucher) payload.rawVoucher = String(tx.rawVoucher).slice(0, 40);
    if (tx.carrier) payload.carrier = String(tx.carrier).slice(0, 24);
    await setDoc(doc(db, 'accounts', phone, 'transactions', txId), payload);
  } catch (error) {
    console.warn('Cloud tx write warning:', path, error);
  }
}

export async function pushInstallmentToCloud(
  phoneRaw: string,
  plan: InstallmentPlan,
): Promise<boolean> {
  const phone = sanitizePhone(phoneRaw);
  if (phone.length < 4) return false;
  const planId = sanitizeId(plan.id);
  const path = `accounts/${phone}/installments/${planId}`;
  const ref = doc(db, 'accounts', phone, 'installments', planId);
  try {
    const snap = await getDoc(ref);
    if (!snap.exists()) {
      await setDoc(ref, {
        id: planId,
        phone,
        principal: Math.max(0, Math.min(1_000_000_000, Math.floor(Number(plan.principal) || 0))),
        rate: Math.min(2, Math.max(0, Number(plan.rate) || 0)),
        profit: Math.max(0, Math.min(1_000_000_000, Math.floor(Number(plan.profit) || 0))),
        totalAmount: Math.max(0, Math.min(2_000_000_000, Math.floor(Number(plan.totalAmount) || 0))),
        createdAtMs: Math.max(1, Math.floor(Number(plan.createdAt) || Date.now())),
        dueAt: Math.max(1, Math.floor(Number(plan.dueAt) || Date.now())),
        status: plan.status === 'paid' ? 'paid' : 'locked',
        claimedAt: Math.max(0, Math.floor(Number(plan.claimedAt) || 0)),
        updatedAt: serverTimestamp(),
      });
    } else if (snap.data()?.status === 'locked' && plan.status === 'paid') {
      await updateDoc(ref, {
        status: 'paid',
        claimedAt: Math.max(0, Math.floor(Number(plan.claimedAt) || Date.now())),
        updatedAt: serverTimestamp(),
      });
    }
    return true;
  } catch (error) {
    console.warn('Cloud installment write warning:', path, error);
    return false;
  }
}

function mapDocToInstallment(docId: string, fallbackPhone: string, p: Record<string, unknown>): InstallmentPlan {
  return {
    id: String(p.id || docId),
    phone: String(p.phone || fallbackPhone),
    principal: Math.max(0, Math.floor(Number(p.principal) || 0)),
    rate: Number(p.rate) || 0.2,
    profit: Math.max(0, Math.floor(Number(p.profit) || 0)),
    totalAmount: Math.max(0, Math.floor(Number(p.totalAmount) || 0)),
    createdAt: Number(p.createdAtMs) || Date.now(),
    dueAt: Number(p.dueAt) || Date.now(),
    status: p.status === 'paid' ? 'paid' : 'locked',
    claimedAt: Number(p.claimedAt) || undefined,
  };
}

export async function loadCloudInstallmentsForPhone(phoneRaw: string): Promise<InstallmentPlan[]> {
  const phone = sanitizePhone(phoneRaw);
  if (phone.length < 4) return [];
  try {
    const snap = await getDocs(
      query(collection(db, 'accounts', phone, 'installments'), orderBy('createdAtMs', 'desc'), limit(50)),
    );
    return snap.docs.map((item) =>
      mapDocToInstallment(item.id, phone, item.data() as Record<string, unknown>),
    );
  } catch (error) {
    console.warn('Cloud installments list warning:', phone, error);
    return [];
  }
}

export async function loadAllCloudInstallments(phonesRaw: string[]): Promise<InstallmentPlan[]> {
  const uniquePhones = Array.from(
    new Set(phonesRaw.map((p) => sanitizePhone(p)).filter((p) => p.length >= 4)),
  );
  if (uniquePhones.length === 0) return [];
  const results: InstallmentPlan[] = [];
  const BATCH_SIZE = 20;
  for (let i = 0; i < uniquePhones.length; i += BATCH_SIZE) {
    const slice = uniquePhones.slice(i, i + BATCH_SIZE);
    const batchLists = await Promise.all(slice.map((ph) => loadCloudInstallmentsForPhone(ph)));
    for (const list of batchLists) {
      results.push(...list);
    }
  }
  return results.sort((a, b) => b.createdAt - a.createdAt);
}

export async function pushTicketToCloud(phoneRaw: string, ticket: SettledTicket): Promise<void> {
  const phone = sanitizePhone(phoneRaw);
  if (phone.length < 4) return;
  const ticketId = sanitizeId(ticket.id);
  const path = `accounts/${phone}/tickets/${ticketId}`;
  const summary = ticket.picks
    .map((p) => `${p.teams} (${p.marketLabel} · ${p.odd.toFixed(2)}x)`)
    .join(' | ')
    .slice(0, 500);
  try {
    await setDoc(doc(db, 'accounts', phone, 'tickets', ticketId), {
      id: ticketId,
      phone,
      stake: Math.min(100_000_000, Math.max(100, Math.floor(Number(ticket.stake) || 500))),
      totalOdd: Math.min(500, Math.max(1, Number(ticket.totalOdd) || 1)),
      won: Boolean(ticket.won),
      payout: Math.min(1_000_000_000, Math.max(0, Math.floor(Number(ticket.payout) || 0))),
      picksSummary: summary || 'تذكرة رياضية',
      time: String(ticket.time || '').slice(0, 40),
      createdAtMs: Number(ticket.createdAt) || Date.now(),
      createdAt: serverTimestamp(),
    });
  } catch (error) {
    console.warn('Cloud ticket write warning:', path, error);
  }
}

export async function pushReferralToCloud(referral: Referral): Promise<void> {
  const refId = sanitizeId(referral.id);
  const path = `referrals/${refId}`;
  const ref = doc(db, 'referrals', refId);
  try {
    const snap = await getDoc(ref);
    const commission = Math.max(0, Math.floor(Number(referral.commissionEarned) || 0));
    if (!snap.exists()) {
      await setDoc(ref, {
        id: refId,
        inviterCode: sanitizeRefCode(referral.inviterCode) || 'IRAQBET',
        inviteePhone: sanitizePhone(referral.inviteePhone) || '0000',
        commissionEarned: commission,
        createdAtMs: Number(referral.createdAt) || Date.now(),
        updatedAt: serverTimestamp(),
      });
    } else {
      const existing = Number(snap.data()?.commissionEarned) || 0;
      if (commission >= existing) {
        await updateDoc(ref, {
          commissionEarned: commission,
          updatedAt: serverTimestamp(),
        });
      }
    }
  } catch (error) {
    console.warn('Cloud referral write warning:', path, error);
  }
}

export async function findCloudInviterByCode(
  refCodeRaw: string,
): Promise<{ account: UserAccount; balance: number } | null> {
  const refCode = sanitizeRefCode(refCodeRaw);
  if (!refCode) return null;
  try {
    const snap = await getDocs(
      query(collection(db, 'accounts'), where('refCode', '==', refCode), limit(1)),
    );
    if (snap.empty) return null;
    const d = snap.docs[0].data() as Record<string, unknown>;
    const phone = String(d.phone || snap.docs[0].id);
    return {
      account: {
        id: phone,
        phone,
        name: String(d.name || 'لاعب'),
        role: d.role === 'admin' ? 'admin' : 'user',
        passwordHash: String(d.passwordHash || ''),
        refCode: String(d.refCode || refCode),
        referredBy: d.referredBy ? String(d.referredBy) : null,
        createdAt: Number(d.createdAtMs) || Date.now(),
        updatedAt: Number(d.updatedAtMs) || Date.now(),
        banned: Boolean(d.banned),
      },
      balance: Math.max(0, Math.floor(Number(d.balance) || 0)),
    };
  } catch (error) {
    console.warn('Cloud inviter lookup warning:', error);
    return null;
  }
}

export async function loadCloudMatches(): Promise<MatchItem[] | null> {
  const path = 'matches';
  try {
    const snap = await getDocs(query(collection(db, path), orderBy('kickoffAt', 'asc'), limit(50)));
    if (snap.empty) return null;
    return snap.docs.map((item) => {
      const d = item.data() as Record<string, unknown>;
      return normalizeMatch({
        id: String(d.id || item.id),
        group: d.group as MatchItem['group'],
        home: String(d.home || ''),
        away: String(d.away || ''),
        league: String(d.league || ''),
        score: String(d.score || '- : -'),
        kickoffAt: Number(d.kickoffAt) || Date.now(),
        durationMin: Number(d.durationMin) || 105,
        lockMode: (d.lockMode as MatchItem['lockMode']) || 'auto',
        resultWinner: d.resultWinner as MatchResultWinner | undefined,
        resultGoals: d.resultGoals as MatchResultGoals | undefined,
        settledAt: Number(d.settledAt) > 0 ? Number(d.settledAt) : undefined,
        odds: {
          home: Number(d.oddHome) || 1.65,
          draw: Number(d.oddDraw) || 2.6,
          away: Number(d.oddAway) || 2.2,
          over2: Number(d.oddOver2) || 1.58,
          under2: Number(d.oddUnder2) || 1.65,
        },
      });
    });
  } catch (error) {
    console.warn('Cloud matches read warning:', error);
    return null;
  }
}

export async function saveCloudMatch(match: MatchItem): Promise<void> {
  const clean = normalizeMatch(match);
  const path = `matches/${clean.id}`;
  const payload: Record<string, unknown> = {
    id: clean.id,
    group: clean.group,
    home: clean.home,
    away: clean.away,
    teams: clean.teams,
    league: clean.league,
    score: clean.score,
    kickoffAt: clean.kickoffAt,
    durationMin: clean.durationMin ?? 105,
    lockMode: clean.lockMode ?? 'auto',
    oddHome: clean.odds.home,
    oddDraw: clean.odds.draw,
    oddAway: clean.odds.away,
    oddOver2: clean.odds.over2,
    oddUnder2: clean.odds.under2,
    updatedAt: serverTimestamp(),
  };
  if (clean.resultWinner) payload.resultWinner = clean.resultWinner;
  if (clean.resultGoals) payload.resultGoals = clean.resultGoals;
  if (clean.settledAt) payload.settledAt = clean.settledAt;
  try {
    await setDoc(doc(db, 'matches', clean.id), payload);
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function deleteCloudMatch(matchId: string): Promise<void> {
  const cleanId = sanitizeId(matchId);
  const path = `matches/${cleanId}`;
  try {
    await deleteDoc(doc(db, 'matches', cleanId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function loadCloudSettings(): Promise<PlatformSettings | null> {
  try {
    const snap = await getDoc(doc(db, 'platform_settings', 'global'));
    if (!snap.exists()) return null;
    const d = snap.data() as Record<string, unknown>;
    return {
      maintenanceMode: Boolean(d.maintenanceMode),
      allowRegistration: d.allowRegistration !== false,
      announcement: String(d.announcement || '').slice(0, 240),
      minDeposit: Number(d.minDeposit) || 1000,
      minWithdraw: Number(d.minWithdraw) || 5000,
      withdrawFeePct: Number(d.withdrawFeePct) || 5,
      weeklyPlanRatePct: Number(d.weeklyPlanRatePct) || 20,
      referralBonusPct: Number(d.referralBonusPct) || 5,
      crashMaxCap: Number(d.crashMaxCap) || 35,
      crashRigMode: (d.crashRigMode as PlatformSettings['crashRigMode']) || 'ai',
      disabledGames: Array.isArray(d.disabledGames)
        ? (d.disabledGames as PlatformSettings['disabledGames'])
        : [],
      appVersion: Number(d.appVersion) >= 1 ? Math.floor(Number(d.appVersion)) : 1,
    };
  } catch {
    return null;
  }
}

export async function saveCloudSettings(settings: PlatformSettings): Promise<void> {
  const path = 'platform_settings/global';
  try {
    await setDoc(doc(db, 'platform_settings', 'global'), {
      maintenanceMode: Boolean(settings.maintenanceMode),
      allowRegistration: Boolean(settings.allowRegistration),
      announcement: String(settings.announcement || '').slice(0, 240),
      minDeposit: Math.min(1_000_000, Math.max(100, Math.floor(Number(settings.minDeposit) || 1000))),
      minWithdraw: Math.min(10_000_000, Math.max(500, Math.floor(Number(settings.minWithdraw) || 5000))),
      withdrawFeePct: Math.min(50, Math.max(0, Number(settings.withdrawFeePct) || 0)),
      weeklyPlanRatePct: Math.min(100, Math.max(1, Number(settings.weeklyPlanRatePct) || 20)),
      referralBonusPct: Math.min(50, Math.max(0, Number(settings.referralBonusPct) || 5)),
      crashMaxCap: Math.min(500, Math.max(2, Number(settings.crashMaxCap) || 35)),
      crashRigMode: settings.crashRigMode || 'ai',
      disabledGames: Array.isArray(settings.disabledGames) ? settings.disabledGames.slice(0, 12) : [],
      appVersion: Math.min(1_000_000, Math.max(1, Math.floor(Number(settings.appVersion) || 1))),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

function mapDocToPaymentRequest(docId: string, d: Record<string, unknown>): PaymentRequest {
  return {
    id: String(d.id || docId),
    phone: String(d.phone || ''),
    userName: String(d.userName || 'لاعب'),
    kind: d.kind === 'withdraw' ? 'withdraw' : 'deposit',
    status:
      d.status === 'approved' ? 'approved' : d.status === 'rejected' ? 'rejected' : 'pending',
    amount: Math.max(0, Math.floor(Number(d.amount) || 0)),
    fee: Math.max(0, Math.floor(Number(d.fee) || 0)),
    netAmount: Math.max(0, Math.floor(Number(d.netAmount) || 0)),
    carrier: d.carrier ? String(d.carrier) : undefined,
    voucher: d.voucher ? String(d.voucher) : undefined,
    rawVoucher: d.rawVoucher ? String(d.rawVoucher) : undefined,
    destination: d.destination ? String(d.destination) : undefined,
    adminNote: d.adminNote ? String(d.adminNote) : undefined,
    createdAt: Number(d.createdAtMs) || Date.now(),
    decidedAt: Number(d.decidedAt) > 0 ? Number(d.decidedAt) : undefined,
  };
}

export async function createCloudPaymentRequest(req: PaymentRequest): Promise<void> {
  const reqId = sanitizeId(req.id);
  const phone = sanitizePhone(req.phone);
  if (phone.length < 4) return;
  const path = `payment_requests/${reqId}`;
  const payload: Record<string, unknown> = {
    id: reqId,
    phone,
    userName: String(req.userName || 'لاعب').trim().slice(0, 80) || 'لاعب',
    kind: req.kind === 'withdraw' ? 'withdraw' : 'deposit',
    status: 'pending',
    amount: Math.min(100_000_000, Math.max(500, Math.floor(Number(req.amount) || 500))),
    fee: Math.min(50_000_000, Math.max(0, Math.floor(Number(req.fee) || 0))),
    netAmount: Math.min(100_000_000, Math.max(0, Math.floor(Number(req.netAmount) || 0))),
    createdAtMs: Number(req.createdAt) || Date.now(),
    decidedAt: 0,
    updatedAt: serverTimestamp(),
  };
  if (req.carrier) payload.carrier = String(req.carrier).slice(0, 24);
  if (req.voucher) payload.voucher = String(req.voucher).slice(0, 40);
  if (req.rawVoucher) payload.rawVoucher = String(req.rawVoucher).slice(0, 40);
  if (req.destination) payload.destination = String(req.destination).slice(0, 60);
  if (req.adminNote) payload.adminNote = String(req.adminNote).slice(0, 200);
  try {
    await setDoc(doc(db, 'payment_requests', reqId), payload);
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function fetchCloudPaymentRequest(reqIdRaw: string): Promise<PaymentRequest | null> {
  const reqId = sanitizeId(reqIdRaw);
  try {
    const snap = await getDoc(doc(db, 'payment_requests', reqId));
    if (!snap.exists()) return null;
    return mapDocToPaymentRequest(snap.id, snap.data() as Record<string, unknown>);
  } catch (error) {
    console.warn('Cloud payment request read warning:', error);
    return null;
  }
}

export async function decideCloudPaymentRequest(
  reqIdRaw: string,
  status: 'approved' | 'rejected',
  adminNote: string,
  decidedAt: number,
): Promise<boolean> {
  const reqId = sanitizeId(reqIdRaw);
  const path = `payment_requests/${reqId}`;
  try {
    const ref = doc(db, 'payment_requests', reqId);
    const snap = await getDoc(ref);
    if (!snap.exists()) return false;
    const current = snap.data() as Record<string, unknown>;
    if (current.status !== 'pending') return false;
    await updateDoc(ref, {
      status,
      adminNote: String(adminNote || '').trim().slice(0, 200),
      decidedAt: Math.max(1, Math.floor(decidedAt || Date.now())),
      updatedAt: serverTimestamp(),
    });
    return true;
  } catch (error) {
    console.warn('Cloud payment request decision warning:', path, error);
    return false;
  }
}

export async function loadCloudPaymentRequests(): Promise<PaymentRequest[]> {
  try {
    const snap = await getDocs(
      query(collection(db, 'payment_requests'), orderBy('createdAtMs', 'desc'), limit(200)),
    );
    return snap.docs.map((item) =>
      mapDocToPaymentRequest(item.id, item.data() as Record<string, unknown>),
    );
  } catch (error) {
    console.warn('Cloud payment requests list warning:', error);
    return [];
  }
}

export async function loadCloudPaymentRequestsForPhone(
  phoneRaw: string,
): Promise<PaymentRequest[]> {
  const phone = sanitizePhone(phoneRaw);
  if (phone.length < 4) return [];
  try {
    const snap = await getDocs(
      query(collection(db, 'payment_requests'), where('phone', '==', phone), limit(80)),
    );
    return snap.docs
      .map((item) => mapDocToPaymentRequest(item.id, item.data() as Record<string, unknown>))
      .sort((a, b) => b.createdAt - a.createdAt);
  } catch (error) {
    console.warn('Cloud user payment requests warning:', error);
    return [];
  }
}

function mapDocToOtpRequest(docId: string, d: Record<string, unknown>): OtpRequest {
  return {
    id: String(d.id || docId),
    phone: String(d.phone || ''),
    userName: String(d.userName || 'لاعب'),
    purpose: d.purpose === 'recovery' ? 'recovery' : 'register',
    code: String(d.code || ''),
    status: d.status === 'sent' ? 'sent' : 'pending',
    createdAt: Number(d.createdAtMs) || Date.now(),
    expiresAt: Number(d.expiresAt) || Date.now(),
  };
}

export async function createCloudOtpRequest(req: OtpRequest): Promise<void> {
  const otpId = sanitizeId(req.id);
  const phone = sanitizePhone(req.phone);
  const code = String(req.code || '').replace(/\D+/g, '').slice(0, 8);
  if (phone.length < 4 || code.length < 4) return;
  const path = `otp_requests/${otpId}`;
  try {
    await setDoc(doc(db, 'otp_requests', otpId), {
      id: otpId,
      phone,
      userName: String(req.userName || 'لاعب').trim().slice(0, 80) || 'لاعب',
      purpose: req.purpose === 'recovery' ? 'recovery' : 'register',
      code,
      status: 'pending',
      createdAtMs: Number(req.createdAt) || Date.now(),
      expiresAt: Number(req.expiresAt) || Date.now() + 180000,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    console.warn('Cloud OTP request write warning:', path, error);
  }
}

export async function loadCloudOtpRequests(): Promise<OtpRequest[]> {
  try {
    const snap = await getDocs(
      query(collection(db, 'otp_requests'), orderBy('createdAtMs', 'desc'), limit(60)),
    );
    return snap.docs.map((item) =>
      mapDocToOtpRequest(item.id, item.data() as Record<string, unknown>),
    );
  } catch (error) {
    console.warn('Cloud OTP requests list warning:', error);
    return [];
  }
}

export async function markCloudOtpSent(otpIdRaw: string): Promise<void> {
  const otpId = sanitizeId(otpIdRaw);
  try {
    await updateDoc(doc(db, 'otp_requests', otpId), {
      status: 'sent',
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    console.warn('Cloud OTP mark sent warning:', error);
  }
}

export async function fetchLatestCloudOtpForPhone(
  phoneRaw: string,
  purpose: 'register' | 'recovery',
): Promise<OtpRequest | null> {
  const phone = sanitizePhone(phoneRaw);
  if (phone.length < 4) return null;
  try {
    const snap = await getDocs(
      query(collection(db, 'otp_requests'), where('phone', '==', phone), limit(20)),
    );
    const items = snap.docs
      .map((item) => mapDocToOtpRequest(item.id, item.data() as Record<string, unknown>))
      .filter((r) => r.purpose === purpose)
      .sort((a, b) => b.createdAt - a.createdAt);
    return items[0] || null;
  } catch (error) {
    console.warn('Cloud OTP lookup warning:', error);
    return null;
  }
}

// ---- Real-Time Unified Server Subscriptions (Firestore onSnapshot) ----

function mapDocToAccountBundle(
  docId: string,
  d: Record<string, unknown>
): { account: UserAccount; balance: number } {
  const phone = String(d.phone || docId);
  return {
    account: {
      id: phone,
      phone,
      name: String(d.name || 'لاعب'),
      role: d.role === 'admin' ? 'admin' : 'user',
      passwordHash: String(d.passwordHash || ''),
      refCode: String(d.refCode || `IRQ${phone.slice(-4)}11`),
      referredBy: d.referredBy ? String(d.referredBy) : null,
      createdAt: Number(d.createdAtMs) || Date.now(),
      updatedAt: Number(d.updatedAtMs) || Date.now(),
      banned: Boolean(d.banned),
    },
    balance: Math.max(0, Math.floor(Number(d.balance) || 0)),
  };
}

export function subscribeCloudAccount(
  phoneRaw: string,
  onUpdate: (data: { account: UserAccount; balance: number } | null) => void
): () => void {
  const phone = sanitizePhone(phoneRaw);
  if (phone.length < 4) return () => {};
  return onSnapshot(
    doc(db, 'accounts', phone),
    (snap) => {
      if (!snap.exists()) {
        onUpdate(null);
        return;
      }
      onUpdate(mapDocToAccountBundle(snap.id, snap.data() as Record<string, unknown>));
    },
    (error) => {
      console.warn('Cloud account live listener warning:', phone, error);
    }
  );
}

export function subscribeCloudAllAccounts(
  onUpdate: (items: { account: UserAccount; balance: number }[]) => void
): () => void {
  return onSnapshot(
    query(collection(db, 'accounts'), limit(200)),
    (snap) => {
      onUpdate(
        snap.docs.map((item) =>
          mapDocToAccountBundle(item.id, item.data() as Record<string, unknown>)
        )
      );
    },
    (error) => {
      console.warn('Cloud accounts live listener warning:', error);
    }
  );
}

export function subscribeCloudSettings(
  onUpdate: (settings: PlatformSettings) => void
): () => void {
  return onSnapshot(
    doc(db, 'platform_settings', 'global'),
    (snap) => {
      if (!snap.exists()) return;
      const d = snap.data() as Record<string, unknown>;
      onUpdate({
        maintenanceMode: Boolean(d.maintenanceMode),
        allowRegistration: d.allowRegistration !== false,
        announcement: String(d.announcement || '').slice(0, 240),
        minDeposit: Number(d.minDeposit) || 1000,
        minWithdraw: Number(d.minWithdraw) || 5000,
        withdrawFeePct: Number(d.withdrawFeePct) || 5,
        weeklyPlanRatePct: Number(d.weeklyPlanRatePct) || 20,
        referralBonusPct: Number(d.referralBonusPct) || 5,
        crashMaxCap: Number(d.crashMaxCap) || 35,
        crashRigMode: (d.crashRigMode as PlatformSettings['crashRigMode']) || 'ai',
        disabledGames: Array.isArray(d.disabledGames)
          ? (d.disabledGames as PlatformSettings['disabledGames'])
          : [],
        appVersion: Number(d.appVersion) >= 1 ? Math.floor(Number(d.appVersion)) : 1,
      });
    },
    (error) => {
      console.warn('Cloud settings live listener warning:', error);
    }
  );
}

export function subscribeCloudMatches(
  onUpdate: (matches: MatchItem[]) => void
): () => void {
  return onSnapshot(
    query(collection(db, 'matches'), orderBy('kickoffAt', 'asc'), limit(50)),
    (snap) => {
      if (snap.empty) return;
      onUpdate(
        snap.docs.map((item) => {
          const d = item.data() as Record<string, unknown>;
          return normalizeMatch({
            id: String(d.id || item.id),
            group: d.group as MatchItem['group'],
            home: String(d.home || ''),
            away: String(d.away || ''),
            league: String(d.league || ''),
            score: String(d.score || '- : -'),
            kickoffAt: Number(d.kickoffAt) || Date.now(),
            durationMin: Number(d.durationMin) || 105,
            lockMode: (d.lockMode as MatchItem['lockMode']) || 'auto',
            resultWinner: d.resultWinner as MatchResultWinner | undefined,
            resultGoals: d.resultGoals as MatchResultGoals | undefined,
            settledAt: Number(d.settledAt) > 0 ? Number(d.settledAt) : undefined,
            odds: {
              home: Number(d.oddHome) || 1.65,
              draw: Number(d.oddDraw) || 2.6,
              away: Number(d.oddAway) || 2.2,
              over2: Number(d.oddOver2) || 1.58,
              under2: Number(d.oddUnder2) || 1.65,
            },
          });
        })
      );
    },
    (error) => {
      console.warn('Cloud matches live listener warning:', error);
    }
  );
}

export function subscribeCloudPaymentRequests(
  onUpdate: (requests: PaymentRequest[]) => void
): () => void {
  return onSnapshot(
    query(collection(db, 'payment_requests'), orderBy('createdAtMs', 'desc'), limit(200)),
    (snap) => {
      onUpdate(
        snap.docs.map((item) =>
          mapDocToPaymentRequest(item.id, item.data() as Record<string, unknown>)
        )
      );
    },
    (error) => {
      console.warn('Cloud payment requests live listener warning:', error);
    }
  );
}

export function subscribeCloudPaymentRequestsForPhone(
  phoneRaw: string,
  onUpdate: (requests: PaymentRequest[]) => void
): () => void {
  const phone = sanitizePhone(phoneRaw);
  if (phone.length < 4) return () => {};
  return onSnapshot(
    query(collection(db, 'payment_requests'), where('phone', '==', phone), limit(80)),
    (snap) => {
      onUpdate(
        snap.docs
          .map((item) => mapDocToPaymentRequest(item.id, item.data() as Record<string, unknown>))
          .sort((a, b) => b.createdAt - a.createdAt)
      );
    },
    (error) => {
      console.warn('Cloud user payment requests live listener warning:', error);
    }
  );
}

export function subscribeCloudOtpRequests(
  onUpdate: (requests: OtpRequest[]) => void
): () => void {
  return onSnapshot(
    query(collection(db, 'otp_requests'), orderBy('createdAtMs', 'desc'), limit(60)),
    (snap) => {
      onUpdate(
        snap.docs.map((item) =>
          mapDocToOtpRequest(item.id, item.data() as Record<string, unknown>)
        )
      );
    },
    (error) => {
      console.warn('Cloud OTP live listener warning:', error);
    }
  );
}

// ---- Unified Pending & Admin-Settled Match Bets ----

function mapDocToMatchBet(docId: string, d: Record<string, unknown>): MatchBet {
  const statusRaw = String(d.status || 'pending');
  const status: MatchBetStatus =
    statusRaw === 'won' || statusRaw === 'lost' || statusRaw === 'refunded'
      ? statusRaw
      : 'pending';
  const rawPicks = Array.isArray(d.picks) ? d.picks : [];
  const picks: MatchBetPick[] = rawPicks
    .filter((item): item is Record<string, unknown> => Boolean(item) && typeof item === 'object')
    .map((p) => {
      const rRaw = String(p.result || 'pending');
      const result: MatchBetPick['result'] =
        rRaw === 'won' || rRaw === 'lost' || rRaw === 'void' ? rRaw : 'pending';
      return {
        matchId: String(p.matchId || ''),
        teams: String(p.teams || ''),
        league: String(p.league || ''),
        market: (p.market as MatchBetPick['market']) || 'home',
        marketLabel: String(p.marketLabel || ''),
        odd: Number(p.odd) || 1,
        kickoffAt: Number(p.kickoffAt) || 0,
        result,
      };
    });
  return {
    id: String(d.id || docId),
    phone: String(d.phone || ''),
    userName: String(d.userName || 'لاعب'),
    stake: Math.max(0, Math.floor(Number(d.stake) || 0)),
    totalOdd: Math.max(1, Number(d.totalOdd) || 1),
    potentialPayout: Math.max(0, Math.floor(Number(d.potentialPayout) || 0)),
    payout: Math.max(0, Math.floor(Number(d.payout) || 0)),
    status,
    picks,
    matchIds: Array.isArray(d.matchIds) ? d.matchIds.map(String) : picks.map((p) => p.matchId),
    picksSummary: String(d.picksSummary || ''),
    time: String(d.time || ''),
    createdAt: Number(d.createdAtMs) || Date.now(),
    settledAt: Number(d.settledAt) || 0,
  };
}

export async function createCloudMatchBet(bet: MatchBet): Promise<boolean> {
  const betId = sanitizeId(bet.id);
  const phone = sanitizePhone(bet.phone);
  if (phone.length < 4 || bet.picks.length === 0) return false;
  const picks = bet.picks.slice(0, 10).map((p) => ({
    matchId: sanitizeId(p.matchId),
    teams: String(p.teams || '').slice(0, 130),
    league: String(p.league || '').slice(0, 80),
    market: p.market,
    marketLabel: String(p.marketLabel || '').slice(0, 60),
    odd: Math.min(15, Math.max(1.05, Number(p.odd) || 1.05)),
    kickoffAt: Number(p.kickoffAt) || Date.now(),
    result: 'pending' as const,
  }));
  const matchIds = Array.from(new Set(picks.map((p) => p.matchId))).slice(0, 10);
  const path = `match_bets/${betId}`;
  try {
    await setDoc(doc(db, 'match_bets', betId), {
      id: betId,
      phone,
      userName: String(bet.userName || 'لاعب').trim().slice(0, 80) || 'لاعب',
      stake: Math.min(100_000_000, Math.max(250, Math.floor(Number(bet.stake) || 250))),
      totalOdd: Math.min(500, Math.max(1, Number(bet.totalOdd) || 1)),
      potentialPayout: Math.min(1_000_000_000, Math.max(0, Math.floor(Number(bet.potentialPayout) || 0))),
      payout: 0,
      status: 'pending',
      picks,
      matchIds,
      picksSummary: String(bet.picksSummary || '').slice(0, 500) || 'تذكرة رياضية',
      time: String(bet.time || '').slice(0, 40),
      createdAtMs: Number(bet.createdAt) || Date.now(),
      settledAt: 0,
      updatedAt: serverTimestamp(),
    });
    return true;
  } catch (error) {
    console.warn('Cloud match bet create warning:', path, error);
    return false;
  }
}

export function subscribeCloudMatchBetsForPhone(
  phoneRaw: string,
  onUpdate: (bets: MatchBet[]) => void
): () => void {
  const phone = sanitizePhone(phoneRaw);
  if (phone.length < 4) return () => {};
  return onSnapshot(
    query(collection(db, 'match_bets'), where('phone', '==', phone), limit(120)),
    (snap) => {
      onUpdate(
        snap.docs
          .map((item) => mapDocToMatchBet(item.id, item.data() as Record<string, unknown>))
          .sort((a, b) => b.createdAt - a.createdAt)
      );
    },
    (error) => {
      console.warn('Cloud user match bets live listener warning:', error);
    }
  );
}

export function subscribeCloudAllMatchBets(
  onUpdate: (bets: MatchBet[]) => void
): () => void {
  return onSnapshot(
    query(collection(db, 'match_bets'), orderBy('createdAtMs', 'desc'), limit(200)),
    (snap) => {
      onUpdate(
        snap.docs.map((item) =>
          mapDocToMatchBet(item.id, item.data() as Record<string, unknown>)
        )
      );
    },
    (error) => {
      console.warn('Cloud all match bets live listener warning:', error);
    }
  );
}

export interface SettleBetResult {
  ok: boolean;
  status?: MatchBetStatus;
  payout?: number;
  phone?: string;
  stake?: number;
  reason?: 'not_found' | 'already_settled' | 'not_matching' | 'network_error';
}

/**
 * Atomically settles a single pending match bet for a given match result.
 * Credits winning payout or refund in the SAME Firestore transaction to prevent double payouts.
 */
export async function settleMatchBetForResultAtomic(
  betIdRaw: string,
  matchIdRaw: string,
  winner: MatchResultWinner,
  goals: MatchResultGoals
): Promise<SettleBetResult> {
  const betId = sanitizeId(betIdRaw);
  const matchId = sanitizeId(matchIdRaw);
  const betRef = doc(db, 'match_bets', betId);
  try {
    return await runTransaction(db, async (tx) => {
      const snap = await tx.get(betRef);
      if (!snap.exists()) return { ok: false, reason: 'not_found' as const };
      const data = snap.data() as Record<string, unknown>;
      if (data.status !== 'pending') return { ok: false, reason: 'already_settled' as const };

      const phone = sanitizePhone(String(data.phone || ''));
      const stake = Math.max(0, Math.floor(Number(data.stake) || 0));
      const rawPicks = Array.isArray(data.picks) ? data.picks : [];
      let touched = false;

      const updatedPicks = rawPicks.map((raw) => {
        const p = raw as Record<string, unknown>;
        if (String(p.matchId || '') !== matchId || p.result !== 'pending') {
          return {
            matchId: String(p.matchId || ''),
            teams: String(p.teams || ''),
            league: String(p.league || ''),
            market: String(p.market || 'home'),
            marketLabel: String(p.marketLabel || ''),
            odd: Number(p.odd) || 1,
            kickoffAt: Number(p.kickoffAt) || 0,
            result: String(p.result || 'pending'),
          };
        }
        touched = true;
        const market = String(p.market || 'home');
        let result: MatchBetPick['result'] = 'pending';
        if (winner === 'cancelled') {
          result = 'void';
        } else if (market === 'home' || market === 'draw' || market === 'away') {
          result = market === winner ? 'won' : 'lost';
        } else if (market === 'over2' || market === 'under2') {
          if (goals === 'over2' || goals === 'under2') {
            result = market === goals ? 'won' : 'lost';
          } else {
            result = 'void';
          }
        }
        return {
          matchId: String(p.matchId || ''),
          teams: String(p.teams || ''),
          league: String(p.league || ''),
          market,
          marketLabel: String(p.marketLabel || ''),
          odd: Number(p.odd) || 1,
          kickoffAt: Number(p.kickoffAt) || 0,
          result,
        };
      });

      if (!touched) return { ok: false, reason: 'not_matching' as const };

      const hasLost = updatedPicks.some((p) => p.result === 'lost');
      const hasPending = updatedPicks.some((p) => p.result === 'pending');
      const wonPicks = updatedPicks.filter((p) => p.result === 'won');

      let nextStatus: MatchBetStatus = 'pending';
      let payout = 0;

      if (hasLost) {
        nextStatus = 'lost';
        payout = 0;
      } else if (!hasPending) {
        if (wonPicks.length === 0) {
          nextStatus = 'refunded';
          payout = stake;
        } else {
          const effectiveOdd = wonPicks.reduce((acc, p) => acc * (Number(p.odd) || 1), 1);
          nextStatus = 'won';
          payout = Math.min(1_000_000_000, Math.round(stake * effectiveOdd));
        }
      }

      const settledAt = nextStatus === 'pending' ? 0 : Date.now();
      const accountRef = phone.length >= 4 && payout > 0 ? doc(db, 'accounts', phone) : null;
      const accountSnap = accountRef ? await tx.get(accountRef) : null;

      tx.update(betRef, {
        status: nextStatus,
        payout,
        picks: updatedPicks,
        settledAt,
        updatedAt: serverTimestamp(),
      });

      if (accountRef && accountSnap && accountSnap.exists() && payout > 0) {
        const currentBal = Math.max(0, Math.floor(Number(accountSnap.data()?.balance) || 0));
        const nextBal = Math.min(1_000_000_000, currentBal + payout);
        tx.update(accountRef, {
          balance: nextBal,
          updatedAtMs: Date.now(),
          updatedAt: serverTimestamp(),
        });
      }

      return { ok: true, status: nextStatus, payout, phone, stake };
    });
  } catch (error) {
    console.warn('Atomic match bet settlement warning:', betId, error);
    return { ok: false, reason: 'network_error' };
  }
}


