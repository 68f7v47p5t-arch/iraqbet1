export type UserRole = 'user' | 'admin';

export interface UserAccount {
  id: string;
  phone: string;
  name: string;
  role: UserRole;
  passwordHash: string;
  refCode: string;
  referredBy?: string | null;
  createdAt: number;
  updatedAt?: number;
  banned?: boolean;
}

export interface Wallet {
  id: string;
  balance: number;
}

export interface InstallmentPlan {
  id: string;
  phone: string;
  principal: number;
  rate: number;
  profit: number;
  totalAmount: number;
  createdAt: number;
  dueAt: number;
  status: 'locked' | 'paid';
  claimedAt?: number;
}

export type TransactionType =
  | 'deposit'
  | 'withdraw'
  | 'win'
  | 'loss'
  | 'bonus'
  | 'installment_lock'
  | 'installment_payout'
  | 'admin_adjust';

export interface Transaction {
  id: string;
  phone: string;
  type: TransactionType;
  amount: number;
  note: string;
  createdAt: number;
  voucher?: string;
  rawVoucher?: string;
  carrier?: string;
}

export interface Referral {
  id: string;
  inviterCode: string;
  inviteePhone: string;
  createdAt: number;
  commissionEarned?: number;
}

export type PaymentRequestKind = 'deposit' | 'withdraw';
export type PaymentRequestStatus = 'pending' | 'approved' | 'rejected';

export interface PaymentRequest {
  id: string;
  phone: string;
  userName: string;
  kind: PaymentRequestKind;
  status: PaymentRequestStatus;
  amount: number;
  fee: number;
  netAmount: number;
  carrier?: string;
  voucher?: string;
  rawVoucher?: string;
  destination?: string;
  adminNote?: string;
  createdAt: number;
  decidedAt?: number;
}

export interface OtpRequest {
  id: string;
  phone: string;
  userName: string;
  purpose: 'register' | 'recovery';
  code: string;
  status: 'pending' | 'sent';
  createdAt: number;
  expiresAt: number;
}

export interface SessionRecord {
  id: 'current';
  phone: string | null;
  updatedAt: number;
}

export interface OtpChallenge {
  phone: string;
  code: string;
  expiresAt: number;
  attempts: number;
  purpose: 'register' | 'recovery';
}

export type GameId =
  | 'crash'
  | 'roulette'
  | 'blackjack'
  | 'mines'
  | 'dice'
  | 'slots'
  | 'baccarat'
  | 'hilo';

export type GameCategory = 'all' | 'fav' | 'demo' | 'slots' | 'cards';

export type NavSection =
  | 'lobby'
  | 'online'
  | 'matches'
  | 'installments'
  | 'trading'
  | 'admin'
  | 'game';

export type CarrierType = 'Asiacell' | 'Zain Iraq';

export type MatchLockMode = 'auto' | 'locked' | 'open';
export type MatchResultWinner = 'home' | 'draw' | 'away' | 'cancelled';
export type MatchResultGoals = 'over2' | 'under2' | 'none';
export type MatchBetStatus = 'pending' | 'won' | 'lost' | 'refunded';
export type MatchMarketKey = 'home' | 'draw' | 'away' | 'over2' | 'under2';

export interface MatchItem {
  id: string;
  group: 'iraq' | 'euro' | 'ucl';
  home: string;
  away: string;
  teams: string;
  league: string;
  odd: number;
  live: string;
  score: string;
  isLive: boolean;
  kickoffAt: number;
  durationMin?: number;
  lockMode?: MatchLockMode;
  resultWinner?: MatchResultWinner;
  resultGoals?: MatchResultGoals;
  settledAt?: number;
  odds: {
    home: number;
    draw: number;
    away: number;
    over2: number;
    under2: number;
  };
}

export interface MatchBetPick {
  matchId: string;
  teams: string;
  league: string;
  market: MatchMarketKey;
  marketLabel: string;
  odd: number;
  kickoffAt: number;
  result: 'pending' | 'won' | 'lost' | 'void';
}

export interface MatchBet {
  id: string;
  phone: string;
  userName: string;
  stake: number;
  totalOdd: number;
  potentialPayout: number;
  payout: number;
  status: MatchBetStatus;
  picks: MatchBetPick[];
  matchIds: string[];
  picksSummary: string;
  time: string;
  createdAt: number;
  settledAt: number;
}

export interface SettledTicket {
  id: string;
  picks: {
    matchId: string;
    teams: string;
    league: string;
    market: MatchMarketKey;
    marketLabel: string;
    odd: number;
    kickoffAt: number;
  }[];
  stake: number;
  totalOdd: number;
  won: boolean;
  payout: number;
  time: string;
  createdAt?: number;
}

export interface ToastMessage {
  id: string;
  text: string;
  type: 'info' | 'success' | 'error';
}

export type Suit = '♠' | '♥' | '♦' | '♣';

export interface PlayingCard {
  rank: string;
  suit: Suit;
  value: number;
  numeric: number;
}

export interface GameMeta {
  id: GameId;
  title: string;
  subtitle: string;
  maxWin: string;
  categories: Exclude<GameCategory, 'all'>[];
  image?: string;
  featuredTag: string;
}

export type CrashRigMode = 'fair' | 'low' | 'high' | 'ai';

export interface PlatformSettings {
  maintenanceMode: boolean;
  allowRegistration: boolean;
  announcement: string;
  minDeposit: number;
  minWithdraw: number;
  withdrawFeePct: number;
  weeklyPlanRatePct: number;
  referralBonusPct: number;
  crashMaxCap: number;
  crashRigMode: CrashRigMode;
  disabledGames: GameId[];
  appVersion?: number;
}
