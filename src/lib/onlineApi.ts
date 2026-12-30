export type OnlineGameId = 'xo_duel' | 'backgammon_3d';
export type OnlineCellMark = 'X' | 'O' | null;
export type BgColor = 'white' | 'black';

export interface BgMove {
  from: number | 'bar';
  to: number | 'off';
  die: number;
}

export interface BackgammonState {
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

export interface OnlineRules {
  betAmount: number;
  totalPot: number;
  commissionPct: number;
  commissionAmount: number;
  winnerPayout: number;
  turnTimeoutSec: number;
}

export interface OnlineMatchPlayer {
  phone: string;
  maskedPhone: string;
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

export interface OnlineMatch {
  id: string;
  gameId: OnlineGameId;
  status: 'confirming' | 'active' | 'finished' | 'cancelled';
  betAmount: number;
  totalPot: number;
  commissionPct: number;
  commissionAmount: number;
  winnerPayout: number;
  turnTimeoutSec: number;
  players: [OnlineMatchPlayer, OnlineMatchPlayer];
  board: OnlineCellMark[];
  backgammon?: BackgammonState;
  currentTurnPhone: string;
  turnDeadline: number;
  confirmDeadline: number;
  winnerPhone: string | null;
  winLine: number[] | null;
  endReason: 'win' | 'draw' | 'forfeit' | 'timeout' | 'confirm_failed' | null;
  createdAt: number;
  finishedAt: number | null;
  commissionRecorded: boolean;
  rematchVotes?: string[];
  rematchDeclinedBy?: string[];
  rematchMatchId?: string | null;
}

export interface OnlineQueueState {
  gameId: OnlineGameId;
  joinedAt: number;
  waitMs: number;
  searchWindow: number;
  duplicateAccountDetected?: boolean;
}

export interface OnlineStateSnapshot {
  rules: OnlineRules;
  onlineCount: number;
  queueCount: number;
  queueByGame: Record<OnlineGameId, number>;
  activeMatchesCount: number;
  completedMatchesCount: number;
  totalCommissionIQD: number;
  totalVolumeIQD: number;
  myRating: number;
  myRecord: { wins: number; losses: number; draws: number };
  myAvatar?: string;
  queueState: OnlineQueueState | null;
  activeMatch: OnlineMatch | null;
  serverTime: number;
}

export interface OnlineClaimResult {
  ok: boolean;
  alreadyClaimed?: boolean;
  amount: number;
  kind?: 'win' | 'draw_refund' | 'cancel_refund' | 'loss';
  commissionAmount?: number;
}

export type FriendRelation = 'self' | 'friend' | 'outgoing' | 'incoming' | 'none';

export interface FriendUser {
  phone: string;
  maskedPhone: string;
  name: string;
  refCode: string;
  avatar?: string;
  rating: number;
  online: boolean;
  inMatch?: boolean;
  gameId?: OnlineGameId;
}

export interface FriendRequestItem extends FriendUser {
  id: string;
  createdAt: number;
}

export interface GameInviteItem {
  id: string;
  gameId: OnlineGameId;
  betAmount: number;
  createdAt: number;
  expiresAt: number;
  from?: FriendUser;
  to?: FriendUser;
}

export interface SocialSnapshot {
  ok?: boolean;
  myRefCode: string;
  friends: FriendUser[];
  incomingRequests: FriendRequestItem[];
  outgoingRequests: FriendRequestItem[];
  incomingInvites: GameInviteItem[];
  outgoingInvites: GameInviteItem[];
  serverTime: number;
}

let cachedClientId: string | null = null;
function getOnlineClientId(): string {
  if (cachedClientId) return cachedClientId;
  try {
    const key = 'iraqbet_online_tab_id';
    const existing = window.sessionStorage.getItem(key);
    if (existing) {
      cachedClientId = existing;
      return existing;
    }
    const created = `tab_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
    window.sessionStorage.setItem(key, created);
    cachedClientId = created;
    return created;
  } catch {
    cachedClientId = `tab_${Math.random().toString(36).slice(2, 10)}`;
    return cachedClientId;
  }
}

async function postJson<T>(url: string, body: Record<string, unknown>): Promise<T> {
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  return (await res.json()) as T;
}

export async function fetchOnlineStats(
  phone: string
): Promise<(OnlineStateSnapshot & { ok: boolean }) | null> {
  try {
    const res = await fetch(`/api/online/stats?phone=${encodeURIComponent(phone)}&t=${Date.now()}`, {
      cache: 'no-store',
    });
    if (!res.ok) return null;
    return (await res.json()) as OnlineStateSnapshot & { ok: boolean };
  } catch {
    return null;
  }
}

export function sendOnlineHeartbeat(
  phone: string,
  name: string,
  gameId: OnlineGameId = 'xo_duel',
  avatar = '',
  searchingGameId?: OnlineGameId,
  refCode?: string
) {
  return postJson<OnlineStateSnapshot & { ok: boolean }>('/api/online/heartbeat', {
    phone,
    clientId: getOnlineClientId(),
    name,
    gameId,
    avatar,
    ...(searchingGameId ? { searchingGameId } : {}),
    ...(refCode ? { refCode } : {}),
  });
}

export function joinOnlineQueue(
  phone: string,
  name: string,
  balance: number,
  gameId: OnlineGameId,
  avatar = ''
) {
  return postJson<
    OnlineStateSnapshot & {
      ok: boolean;
      status?: 'searching' | 'matched';
      reason?: string;
      sameAccountConflict?: boolean;
    }
  >('/api/online/queue/join', {
    phone,
    clientId: getOnlineClientId(),
    name,
    balance,
    gameId,
    avatar,
  });
}

export function leaveOnlineQueue(phone: string) {
  return postJson<OnlineStateSnapshot & { ok: boolean }>('/api/online/queue/leave', { phone });
}

export function confirmOnlineMatch(matchId: string, phone: string) {
  return postJson<OnlineStateSnapshot & { ok: boolean }>('/api/online/match/confirm', {
    matchId,
    phone,
  });
}

export function abortOnlineMatch(matchId: string, phone: string) {
  return postJson<OnlineStateSnapshot & { ok: boolean }>('/api/online/match/abort', {
    matchId,
    phone,
  });
}

export function rollBackgammonDice(matchId: string, phone: string) {
  return postJson<OnlineStateSnapshot & { ok: boolean; reason?: string }>('/api/online/match/roll', {
    matchId,
    phone,
  });
}

export function submitOnlineMove(
  matchId: string,
  phone: string,
  payload: { cellIndex?: number; from?: number | 'bar'; to?: number | 'off' }
) {
  return postJson<OnlineStateSnapshot & { ok: boolean; reason?: string }>('/api/online/match/move', {
    matchId,
    phone,
    ...payload,
  });
}

export function forfeitOnlineMatch(matchId: string, phone: string) {
  return postJson<OnlineStateSnapshot & { ok: boolean }>('/api/online/match/forfeit', {
    matchId,
    phone,
  });
}

export function claimOnlinePayout(matchId: string, phone: string) {
  return postJson<OnlineClaimResult>('/api/online/match/claim', { matchId, phone });
}

export function dismissOnlineMatch(matchId: string, phone: string) {
  return postJson<OnlineStateSnapshot & { ok: boolean }>('/api/online/match/dismiss', {
    matchId,
    phone,
  });
}

export function undoBackgammonMove(matchId: string, phone: string) {
  return postJson<OnlineStateSnapshot & { ok: boolean; reason?: string }>('/api/online/match/undo', {
    matchId,
    phone,
  });
}

export type VoiceSignalType = 'ready' | 'offer' | 'answer' | 'ice' | 'hangup' | 'mic-state';

export interface VoiceSignalEvent {
  matchId: string;
  fromPhone: string;
  type: VoiceSignalType;
  payload: unknown;
  at: number;
}

export function sendVoiceSignal(
  matchId: string,
  phone: string,
  type: VoiceSignalType,
  payload: unknown = null
) {
  return postJson<{ ok: boolean; reason?: string }>('/api/online/voice/signal', {
    matchId,
    phone,
    type,
    payload,
  });
}

export function requestOnlineRematch(matchId: string, phone: string) {
  return postJson<
    OnlineStateSnapshot & {
      ok: boolean;
      status?: 'waiting' | 'started';
      rematchMatchId?: string;
      reason?: string;
    }
  >('/api/online/match/rematch', {
    matchId,
    phone,
  });
}

export function declineOnlineRematch(matchId: string, phone: string) {
  return postJson<OnlineStateSnapshot & { ok: boolean }>('/api/online/match/rematch/decline', {
    matchId,
    phone,
  });
}

export function syncSocialProfile(
  phone: string,
  name: string,
  refCode: string,
  avatar?: string
) {
  return postJson<SocialSnapshot & { ok: boolean }>('/api/friends/sync-profile', {
    phone,
    name,
    refCode,
    avatar: avatar || '',
  });
}

export async function fetchSocialState(phone: string): Promise<SocialSnapshot> {
  const res = await fetch(`/api/friends/state?phone=${encodeURIComponent(phone)}`, {
    cache: 'no-store',
  });
  return (await res.json()) as SocialSnapshot;
}

export async function searchPlayerByInviteCode(
  code: string,
  viewerPhone: string
): Promise<{
  ok: boolean;
  found: boolean;
  player: (FriendUser & { relation: FriendRelation }) | null;
}> {
  const res = await fetch(
    `/api/friends/search?code=${encodeURIComponent(code)}&viewerPhone=${encodeURIComponent(viewerPhone)}`,
    { cache: 'no-store' }
  );
  return (await res.json()) as {
    ok: boolean;
    found: boolean;
    player: (FriendUser & { relation: FriendRelation }) | null;
  };
}

export function sendFriendRequest(payload: {
  fromPhone: string;
  fromName?: string;
  fromRefCode?: string;
  fromAvatar?: string;
  toPhone?: string;
  toName?: string;
  toAvatar?: string;
  refCode?: string;
}) {
  return postJson<
    SocialSnapshot & {
      ok: boolean;
      status?: 'sent' | 'accepted' | 'already_friends';
      reason?: string;
    }
  >('/api/friends/request', payload);
}

export function respondFriendRequest(
  phone: string,
  fromPhone: string,
  action: 'accept' | 'decline'
) {
  return postJson<SocialSnapshot & { ok: boolean; action?: 'accept' | 'decline' }>(
    '/api/friends/respond',
    { phone, fromPhone, action }
  );
}

export function removeFriend(phone: string, targetPhone: string) {
  return postJson<SocialSnapshot & { ok: boolean }>('/api/friends/remove', {
    phone,
    targetPhone,
  });
}

export function sendGameInvite(payload: {
  fromPhone: string;
  fromName?: string;
  fromRefCode?: string;
  fromAvatar?: string;
  toPhone: string;
  gameId: OnlineGameId;
}) {
  return postJson<SocialSnapshot & { ok: boolean; inviteId?: string; reason?: string }>(
    '/api/friends/invite',
    payload
  );
}

export function respondGameInvite(
  phone: string,
  inviteId: string,
  action: 'accept' | 'decline'
) {
  return postJson<
    Partial<OnlineStateSnapshot> &
      Partial<SocialSnapshot> & {
        ok: boolean;
        action?: 'accept' | 'decline';
        matchId?: string;
        social?: SocialSnapshot;
        reason?: string;
      }
  >('/api/friends/invite/respond', { phone, inviteId, action });
}
