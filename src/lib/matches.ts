import type { MatchItem, MatchLockMode } from '../types';

export type MatchStatus = 'upcoming' | 'live' | 'finished';

export interface MatchLockState {
  status: MatchStatus;
  locked: boolean;
  closingSoon: boolean;
  statusText: string;
  countdownText: string;
  isManualLock: boolean;
  isManualOpen: boolean;
}

export const DEFAULT_MATCH_DURATION_MIN = 105; // 90m + 15m HT/stoppage
export const CLOSING_SOON_MS = 5 * 60_000;
const MATCHES_STORAGE_KEY = 'IraqBet_Matches_v2';

const roundToQuarterHour = (ms: number): number => {
  const step = 15 * 60_000;
  return Math.ceil(ms / step) * step;
};

/**
 * Balanced, tighter bookmaker multipliers with Over/Under 2 goals market.
 */
export function buildDefaultMatches(anchorMs = Date.now()): MatchItem[] {
  const min = 60_000;
  const hour = 60 * min;
  const day = 24 * hour;

  const items: MatchItem[] = [
    {
      id: 'm1',
      group: 'iraq',
      home: 'الزوراء',
      away: 'القوة الجوية',
      teams: 'الزوراء × القوة الجوية',
      league: 'دوري نجوم العراق',
      odd: 1.55,
      live: "64'",
      score: '1 - 1',
      isLive: true,
      kickoffAt: anchorMs - 79 * min,
      durationMin: DEFAULT_MATCH_DURATION_MIN,
      lockMode: 'auto',
      odds: { home: 1.55, draw: 2.55, away: 2.25, over2: 1.55, under2: 1.65 },
    },
    {
      id: 'm4',
      group: 'euro',
      home: 'ريال مدريد',
      away: 'برشلونة',
      teams: 'ريال مدريد × برشلونة',
      league: 'الدوري الإسباني',
      odd: 1.65,
      live: "32'",
      score: '1 - 0',
      isLive: true,
      kickoffAt: anchorMs - 32 * min,
      durationMin: DEFAULT_MATCH_DURATION_MIN,
      lockMode: 'auto',
      odds: { home: 1.65, draw: 2.65, away: 2.05, over2: 1.45, under2: 1.75 },
    },
    {
      id: 'm2',
      group: 'iraq',
      home: 'الشرطة',
      away: 'الطلبة',
      teams: 'الشرطة × الطلبة',
      league: 'دوري نجوم العراق',
      odd: 1.45,
      live: 'قريباً',
      score: '- : -',
      isLive: false,
      kickoffAt: anchorMs + 2 * min,
      durationMin: DEFAULT_MATCH_DURATION_MIN,
      lockMode: 'auto',
      odds: { home: 1.45, draw: 2.7, away: 2.45, over2: 1.6, under2: 1.62 },
    },
    {
      id: 'm3',
      group: 'iraq',
      home: 'أربيل',
      away: 'النجف',
      teams: 'أربيل × النجف',
      league: 'دوري نجوم العراق',
      odd: 1.72,
      live: 'اليوم',
      score: '- : -',
      isLive: false,
      kickoffAt: roundToQuarterHour(anchorMs + 2.25 * hour),
      durationMin: DEFAULT_MATCH_DURATION_MIN,
      lockMode: 'auto',
      odds: { home: 1.72, draw: 2.5, away: 2.15, over2: 1.68, under2: 1.55 },
    },
    {
      id: 'm5',
      group: 'euro',
      home: 'أرسنال',
      away: 'ليفربول',
      teams: 'أرسنال × ليفربول',
      league: 'الدوري الإنجليزي',
      odd: 1.85,
      live: 'اليوم',
      score: '- : -',
      isLive: false,
      kickoffAt: roundToQuarterHour(anchorMs + 4.5 * hour),
      durationMin: DEFAULT_MATCH_DURATION_MIN,
      lockMode: 'auto',
      odds: { home: 1.85, draw: 2.6, away: 1.92, over2: 1.5, under2: 1.7 },
    },
    {
      id: 'm6',
      group: 'euro',
      home: 'إنتر ميلان',
      away: 'يوفنتوس',
      teams: 'إنتر ميلان × يوفنتوس',
      league: 'الدوري الإيطالي',
      odd: 1.58,
      live: 'غداً',
      score: '- : -',
      isLive: false,
      kickoffAt: roundToQuarterHour(anchorMs + 20 * hour),
      durationMin: DEFAULT_MATCH_DURATION_MIN,
      lockMode: 'auto',
      odds: { home: 1.58, draw: 2.55, away: 2.35, over2: 1.66, under2: 1.56 },
    },
    {
      id: 'm7',
      group: 'ucl',
      home: 'بايرن ميونخ',
      away: 'مانشستر سيتي',
      teams: 'بايرن ميونخ × مانشستر سيتي',
      league: 'دوري أبطال أوروبا',
      odd: 1.78,
      live: 'غداً',
      score: '- : -',
      isLive: false,
      kickoffAt: roundToQuarterHour(anchorMs + 1 * day + 2 * hour),
      durationMin: DEFAULT_MATCH_DURATION_MIN,
      lockMode: 'auto',
      odds: { home: 1.78, draw: 2.75, away: 1.95, over2: 1.48, under2: 1.72 },
    },
    {
      id: 'm8',
      group: 'ucl',
      home: 'باريس سان جيرمان',
      away: 'تشيلسي',
      teams: 'باريس سان جيرمان × تشيلسي',
      league: 'دوري أبطال أوروبا',
      odd: 1.52,
      live: 'قريباً',
      score: '- : -',
      isLive: false,
      kickoffAt: roundToQuarterHour(anchorMs + 2 * day + 3 * hour),
      durationMin: DEFAULT_MATCH_DURATION_MIN,
      lockMode: 'auto',
      odds: { home: 1.52, draw: 2.68, away: 2.38, over2: 1.58, under2: 1.64 },
    },
  ];

  return items.sort((a, b) => a.kickoffAt - b.kickoffAt);
}

export function clampOdd(val: number, fallback = 1.6): number {
  const n = Number(val);
  if (!Number.isFinite(n)) return fallback;
  return +Math.min(15, Math.max(1.05, n)).toFixed(2);
}

export function normalizeMatch(raw: Partial<MatchItem> & { id: string }): MatchItem {
  const home = String(raw.home || 'فريق أ').trim().slice(0, 60);
  const away = String(raw.away || 'فريق ب').trim().slice(0, 60);
  const oddsIn = raw.odds as
    | (Partial<MatchItem['odds']> & { over25?: number; under25?: number })
    | undefined;
  const homeOdd = clampOdd(oddsIn?.home ?? raw.odd ?? 1.65, 1.65);
  const group =
    raw.group === 'iraq' || raw.group === 'euro' || raw.group === 'ucl' ? raw.group : 'euro';
  const lockMode: MatchLockMode =
    raw.lockMode === 'locked' || raw.lockMode === 'open' ? raw.lockMode : 'auto';
  return {
    id: String(raw.id).replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 64) || `m_${Date.now()}`,
    group,
    home,
    away,
    teams: `${home} × ${away}`.slice(0, 130),
    league: String(raw.league || 'مباراة دولية').trim().slice(0, 80),
    odd: homeOdd,
    live: String(raw.live || '').slice(0, 20),
    score: String(raw.score || '- : -').trim().slice(0, 20),
    isLive: Boolean(raw.isLive),
    kickoffAt: Number(raw.kickoffAt) > 0 ? Number(raw.kickoffAt) : Date.now() + 3600_000,
    durationMin: Math.min(180, Math.max(30, Math.floor(Number(raw.durationMin) || DEFAULT_MATCH_DURATION_MIN))),
    lockMode,
    ...(raw.resultWinner && ['home', 'draw', 'away', 'cancelled'].includes(raw.resultWinner)
      ? { resultWinner: raw.resultWinner }
      : {}),
    ...(raw.resultGoals && ['over2', 'under2', 'none'].includes(raw.resultGoals)
      ? { resultGoals: raw.resultGoals }
      : {}),
    ...(Number(raw.settledAt) > 0 ? { settledAt: Math.floor(Number(raw.settledAt)) } : {}),
    odds: {
      home: homeOdd,
      draw: clampOdd(oddsIn?.draw ?? 2.6, 2.6),
      away: clampOdd(oddsIn?.away ?? 2.2, 2.2),
      over2: clampOdd(oddsIn?.over2 ?? oddsIn?.over25 ?? 1.58, 1.58),
      under2: clampOdd(oddsIn?.under2 ?? oddsIn?.under25 ?? 1.65, 1.65),
    },
  };
}

export function loadLocalMatches(): MatchItem[] {
  try {
    const raw = localStorage.getItem(MATCHES_STORAGE_KEY);
    if (!raw) return buildDefaultMatches(Date.now());
    const parsed = JSON.parse(raw) as MatchItem[];
    if (!Array.isArray(parsed) || parsed.length === 0) {
      return buildDefaultMatches(Date.now());
    }
    return parsed
      .filter((item) => item && typeof item.id === 'string')
      .map((item) => normalizeMatch(item))
      .sort((a, b) => a.kickoffAt - b.kickoffAt);
  } catch {
    return buildDefaultMatches(Date.now());
  }
}

export function saveLocalMatches(matches: MatchItem[]): MatchItem[] {
  const sorted = [...matches].map((m) => normalizeMatch(m)).sort((a, b) => a.kickoffAt - b.kickoffAt);
  try {
    localStorage.setItem(MATCHES_STORAGE_KEY, JSON.stringify(sorted));
  } catch {
    // Ignore storage quota errors
  }
  return sorted;
}

const pad2 = (n: number) => String(Math.max(0, n)).padStart(2, '0');

export function formatCountdown(diffMs: number): string {
  const totalSec = Math.max(0, Math.floor(diffMs / 1000));
  const days = Math.floor(totalSec / 86400);
  const hours = Math.floor((totalSec % 86400) / 3600);
  const mins = Math.floor((totalSec % 3600) / 60);
  const secs = totalSec % 60;

  if (days >= 1) {
    return `${days}ي ${hours}س ${pad2(mins)}د`;
  }
  return `${pad2(hours)}:${pad2(mins)}:${pad2(secs)}`;
}

/**
 * Core betting lock algorithm:
 * - Honors admin manual override ('locked' or 'open').
 * - In 'auto' mode: locks automatically once kickoffAt <= now.
 */
export function evaluateMatchState(match: MatchItem, nowMs: number): MatchLockState {
  const durationMs = (match.durationMin ?? DEFAULT_MATCH_DURATION_MIN) * 60_000;
  const remaining = match.kickoffAt - nowMs;
  const mode = match.lockMode ?? 'auto';

  if (match.resultWinner) {
    return {
      status: 'finished',
      locked: true,
      closingSoon: false,
      statusText:
        match.resultWinner === 'cancelled'
          ? 'ملغاة • تم إرجاع الرهانات'
          : 'انتهت • تمت التسوية',
      countdownText: match.resultWinner === 'cancelled' ? 'إلغاء' : 'FT',
      isManualLock: true,
      isManualOpen: false,
    };
  }

  if (mode === 'locked') {
    const started = remaining <= 0;
    const finished = started && nowMs - match.kickoffAt >= durationMs;
    return {
      status: finished ? 'finished' : started ? 'live' : 'upcoming',
      locked: true,
      closingSoon: false,
      statusText: 'مغلق بقرار الإدارة',
      countdownText: finished ? 'FT' : started ? "مباشر" : 'مغلق',
      isManualLock: true,
      isManualOpen: false,
    };
  }

  if (mode === 'open') {
    return {
      status: remaining <= 0 ? 'live' : 'upcoming',
      locked: false,
      closingSoon: false,
      statusText: 'مفتوح يدوياً (إدارة)',
      countdownText: remaining > 0 ? formatCountdown(remaining) : 'مباشر',
      isManualLock: false,
      isManualOpen: true,
    };
  }

  if (remaining > 0) {
    return {
      status: 'upcoming',
      locked: false,
      closingSoon: remaining <= CLOSING_SOON_MS,
      statusText: remaining <= CLOSING_SOON_MS ? 'يُغلق قريباً' : 'مفتوح للرهان',
      countdownText: formatCountdown(remaining),
      isManualLock: false,
      isManualOpen: false,
    };
  }

  const elapsedMs = nowMs - match.kickoffAt;
  if (elapsedMs < durationMs) {
    const elapsedMin = Math.floor(elapsedMs / 60_000);
    let minuteLabel: string;
    if (elapsedMin < 45) {
      minuteLabel = `${Math.max(1, elapsedMin)}'`;
    } else if (elapsedMin < 60) {
      minuteLabel = 'استراحة';
    } else {
      const secondHalfMin = elapsedMin - 15;
      minuteLabel = secondHalfMin >= 90 ? "90+'" : `${secondHalfMin}'`;
    }
    return {
      status: 'live',
      locked: true,
      closingSoon: false,
      statusText: 'بدأت المباراة • مغلق',
      countdownText: minuteLabel,
      isManualLock: false,
      isManualOpen: false,
    };
  }

  return {
    status: 'finished',
    locked: true,
    closingSoon: false,
    statusText: 'انتهت • مغلق',
    countdownText: 'FT',
    isManualLock: false,
    isManualOpen: false,
  };
}

const dateFormatter = new Intl.DateTimeFormat('ar-IQ', {
  weekday: 'short',
  day: 'numeric',
  month: 'long',
  year: 'numeric',
});

const timeFormatter = new Intl.DateTimeFormat('ar-IQ', {
  hour: '2-digit',
  minute: '2-digit',
  hour12: true,
});

export function formatMatchDate(timestamp: number): string {
  return dateFormatter.format(new Date(timestamp));
}

export function formatMatchTime(timestamp: number): string {
  return timeFormatter.format(new Date(timestamp));
}

export function getDayTag(timestamp: number, nowMs: number): string | null {
  const target = new Date(timestamp);
  const now = new Date(nowMs);
  const startOfDay = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  const diffDays = Math.round((startOfDay(target) - startOfDay(now)) / 86_400_000);
  if (diffDays === 0) return 'اليوم';
  if (diffDays === 1) return 'غداً';
  if (diffDays === -1) return 'أمس';
  return null;
}

export function toDatetimeLocalValue(ms: number): string {
  const d = new Date(ms);
  const y = d.getFullYear();
  const mo = pad2(d.getMonth() + 1);
  const da = pad2(d.getDate());
  const h = pad2(d.getHours());
  const mi = pad2(d.getMinutes());
  return `${y}-${mo}-${da}T${h}:${mi}`;
}
