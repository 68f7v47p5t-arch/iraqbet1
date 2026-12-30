import { useCallback, useEffect, useRef, useState } from 'react';
import type { CrashRigMode } from '../../types';
import { fmtIQD, sfx } from '../../lib/db';
import { generateDemoCrashPoint, recordDemoOutcome } from '../../lib/demoAi';

interface CrashGameProps {
  balance: number;
  maxCap?: number;
  rigMode?: CrashRigMode;
  demoMode?: boolean;
  onDeduct: (amount: number) => Promise<boolean>;
  onSettleWin: (payout: number, netDelta: number, note: string) => Promise<void>;
  onRecordLoss: (bet: number, note: string) => Promise<void>;
  onToast: (msg: string, type?: 'info' | 'success' | 'error') => void;
}

type Phase = 'waiting' | 'flying' | 'crashed';

interface UserRoundLog {
  id: number;
  bet: number;
  crashPoint: number;
  cashedOutAt: number | null;
  profit: number;
  time: string;
}

interface Particle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  life: number;
  maxLife: number;
  color: string;
  size: number;
}

const WAIT_DURATION_MS = 5000;
const CRASH_HOLD_MS = 2400;
const CHIPS = [250, 1000, 2000, 5000, 10000];

interface CrashAiState {
  winStreak: number;
  lossStreak: number;
  noBetStreak: number;
  recentBets: number[];
  netSessionPnl: number;
  lastCashoutMult: number | null;
}

const initialAiState = (): CrashAiState => ({
  winStreak: 0,
  lossStreak: 0,
  noBetStreak: 0,
  recentBets: [],
  netSessionPnl: 0,
  lastCashoutMult: null,
});

function generateCrashPoint(maxCap = 35, rigMode: CrashRigMode = 'ai'): number {
  const r = Math.random();
  const edge = rigMode === 'low' ? 0.72 : rigMode === 'high' ? 1.25 : 0.96;
  const earlyChance = rigMode === 'low' ? 0.2 : rigMode === 'high' ? 0.04 : 0.08;
  if (r < earlyChance) return +(1.0 + Math.random() * 0.16).toFixed(2);
  if (r > 0.96 && rigMode !== 'low') {
    return Math.min(maxCap, +(6 + Math.random() * (maxCap - 6)).toFixed(2));
  }
  return Math.min(maxCap, Math.max(1.06, +(edge / (1 - r)).toFixed(2)));
}

function generateAiTakeoffCrashPoint(
  maxCap: number,
  activeBet: number,
  ai: CrashAiState
): number {
  const safeCap = Math.max(2, maxCap);

  // Trap 3: Temptation high flight when player skips betting
  if (activeBet <= 0) {
    const lureChance = Math.min(0.72, 0.42 + ai.noBetStreak * 0.09);
    if (Math.random() < lureChance) {
      const lowBand = Math.min(safeCap, 5.2);
      const highBand = Math.min(safeCap, 22);
      if (Math.random() < 0.2 && safeCap > 12) {
        return Math.min(safeCap, +(12 + Math.random() * (safeCap - 12)).toFixed(2));
      }
      return Math.min(safeCap, +(lowBand + Math.random() * Math.max(1.5, highBand - lowBand)).toFixed(2));
    }
    // Occasional short round even without a bet so the pattern feels organic
    if (Math.random() < 0.12) return 1.0;
    return generateCrashPoint(safeCap, 'fair');
  }

  // Compute average recent bet to spot unusually high stakes
  const avgBet =
    ai.recentBets.length > 0
      ? ai.recentBets.reduce((sum, b) => sum + b, 0) / ai.recentBets.length
      : activeBet;
  const isHighStake = ai.recentBets.length >= 2 && activeBet >= avgBet * 1.65;

  // Trap 1: Instant crash at start (1.00x / 0s flight)
  let zeroTrapChance = 0.13;
  if (ai.winStreak >= 2) zeroTrapChance += 0.07;
  if (ai.netSessionPnl > activeBet * 1.5) zeroTrapChance += 0.05;
  if (isHighStake) zeroTrapChance += 0.08;
  if (ai.lossStreak >= 2) zeroTrapChance = Math.max(0.06, zeroTrapChance - 0.06);
  zeroTrapChance = Math.min(0.3, zeroTrapChance);

  if (Math.random() < zeroTrapChance) {
    return 1.0;
  }

  // Adaptive early stop (1.04x - 1.52x) after hot streaks or high stakes
  const earlyPressure =
    0.16 +
    (ai.winStreak >= 2 ? 0.12 : 0) +
    (isHighStake ? 0.14 : 0) -
    (ai.lossStreak >= 2 ? 0.1 : 0);

  if (Math.random() < Math.max(0.06, Math.min(0.42, earlyPressure))) {
    return +(1.04 + Math.random() * 0.48).toFixed(2);
  }

  // Occasional recovery/excitement flight so gameplay feels dynamic and unpredictable
  if (ai.lossStreak >= 2 && Math.random() < 0.42) {
    return Math.min(safeCap, +(2.1 + Math.random() * Math.min(5.2, safeCap - 2.1)).toFixed(2));
  }

  // Balanced dramatic base flight
  const r = Math.random();
  if (r > 0.91) {
    return Math.min(safeCap, +(6.5 + Math.random() * Math.max(1, safeCap - 6.5)).toFixed(2));
  }
  return Math.min(safeCap, Math.max(1.18, +(0.93 / (1 - r * 0.96)).toFixed(2)));
}

function multAtElapsed(elapsedSec: number): number {
  return Math.pow(1.16, elapsedSec * 2.15);
}

function drawJetSprite(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  angle: number,
  timeMs: number
) {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(angle);

  // Flickering afterburner flame
  const flicker = 0.8 + Math.sin(timeMs * 0.06) * 0.25 + Math.random() * 0.15;
  const flameLen = 22 * flicker;
  const flameGrad = ctx.createLinearGradient(-16, 0, -16 - flameLen, 0);
  flameGrad.addColorStop(0, '#fef08a');
  flameGrad.addColorStop(0.45, '#f97316');
  flameGrad.addColorStop(1, 'rgba(239, 68, 68, 0)');
  ctx.fillStyle = flameGrad;
  ctx.beginPath();
  ctx.moveTo(-14, -4.5);
  ctx.lineTo(-16 - flameLen, 0);
  ctx.lineTo(-14, 4.5);
  ctx.closePath();
  ctx.fill();

  // Outer wing shadow glow
  ctx.shadowColor = 'rgba(251, 191, 36, 0.55)';
  ctx.shadowBlur = 14;

  // Tail fin
  ctx.fillStyle = '#d97706';
  ctx.beginPath();
  ctx.moveTo(-14, -2);
  ctx.lineTo(-20, -11);
  ctx.lineTo(-10, -3);
  ctx.closePath();
  ctx.fill();

  // Lower delta wing
  ctx.fillStyle = '#f59e0b';
  ctx.beginPath();
  ctx.moveTo(4, 2);
  ctx.lineTo(-11, 11);
  ctx.lineTo(-14, 3);
  ctx.closePath();
  ctx.fill();

  // Upper wing
  ctx.fillStyle = '#fbbf24';
  ctx.beginPath();
  ctx.moveTo(6, -1);
  ctx.lineTo(-9, -9);
  ctx.lineTo(-13, -1);
  ctx.closePath();
  ctx.fill();

  // Fuselage
  ctx.fillStyle = '#f8fafc';
  ctx.beginPath();
  ctx.moveTo(20, 0);
  ctx.quadraticCurveTo(10, -6.5, -15, -4);
  ctx.lineTo(-17, 0);
  ctx.lineTo(-15, 4);
  ctx.quadraticCurveTo(10, 6.5, 20, 0);
  ctx.closePath();
  ctx.fill();

  // Gold stripe
  ctx.fillStyle = '#ea580c';
  ctx.beginPath();
  ctx.moveTo(15, -0.5);
  ctx.lineTo(-14, -1.5);
  ctx.lineTo(-14, 1.5);
  ctx.lineTo(15, 0.5);
  ctx.closePath();
  ctx.fill();

  // Cockpit canopy
  ctx.shadowBlur = 0;
  ctx.fillStyle = '#0ea5e9';
  ctx.beginPath();
  ctx.ellipse(6, -1.8, 5.5, 2.3, -0.08, 0, Math.PI * 2);
  ctx.fill();

  ctx.restore();
}

export function CrashGame({
  balance,
  maxCap = 35,
  rigMode = 'ai',
  demoMode = false,
  onDeduct,
  onSettleWin,
  onRecordLoss,
  onToast,
}: CrashGameProps) {
  const [phase, setPhase] = useState<Phase>('waiting');
  const [countdownSec, setCountdownSec] = useState(WAIT_DURATION_MS / 1000);
  const [roundNum, setRoundNum] = useState(1);
  const [betInput, setBetInput] = useState(1000);
  const [autoCashout, setAutoCashout] = useState(2.0);
  const [autoEnabled, setAutoEnabled] = useState(false);
  const [mult, setMult] = useState(1.0);
  const [activeBet, setActiveBet] = useState(0);
  const [queuedBet, setQueuedBet] = useState(0);
  const [cashedOutAt, setCashedOutAt] = useState<number | null>(null);
  const [history, setHistory] = useState<number[]>([2.14, 1.32, 4.85, 1.78, 1.09, 6.4, 2.65]);
  const [myRounds, setMyRounds] = useState<UserRoundLog[]>([]);
  const [banner, setBanner] = useState('');

  // Mutable refs accessed safely inside the single requestAnimationFrame loop
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const rafRef = useRef<number | null>(null);
  const phaseRef = useRef<Phase>('waiting');
  const phaseStartRef = useRef<number>(performance.now());
  const targetRef = useRef<number>(generateCrashPoint());
  const roundNumRef = useRef<number>(1);
  const activeBetRef = useRef<number>(0);
  const queuedBetRef = useRef<number>(0);
  const cashedRef = useRef<boolean>(false);
  const autoEnabledRef = useRef<boolean>(false);
  const autoCashoutRef = useRef<number>(2.0);
  const particlesRef = useRef<Particle[]>([]);
  const lastPlanePosRef = useRef<{ x: number; y: number }>({ x: 80, y: 180 });
  const unmountedRef = useRef<boolean>(false);
  const soundPlayedTickRef = useRef<number>(-1);
  const aiStateRef = useRef<CrashAiState>(initialAiState());
  const postCashoutBoostedRef = useRef<boolean>(false);
  const placingBetRef = useRef<boolean>(false);

  const onDeductRef = useRef(onDeduct);
  const onSettleWinRef = useRef(onSettleWin);
  const onRecordLossRef = useRef(onRecordLoss);
  const onToastRef = useRef(onToast);
  const maxCapRef = useRef(maxCap);
  const rigModeRef = useRef(rigMode);
  const demoModeRef = useRef(demoMode);

  maxCapRef.current = maxCap;
  rigModeRef.current = rigMode;
  demoModeRef.current = demoMode;

  onDeductRef.current = onDeduct;
  onSettleWinRef.current = onSettleWin;
  onRecordLossRef.current = onRecordLoss;
  onToastRef.current = onToast;
  autoEnabledRef.current = autoEnabled;
  autoCashoutRef.current = autoCashout;

  const triggerCashout = useCallback(async (atMult: number) => {
    if (cashedRef.current || activeBetRef.current <= 0) return;
    if (phaseRef.current !== 'flying') return;

    cashedRef.current = true;
    const bet = activeBetRef.current;
    const safeMult = +atMult.toFixed(2);
    const payout = Math.floor(bet * safeMult);
    const net = payout - bet;

    // Keep real-money AI state and post-cashout trap strictly disabled in Demo Mode
    if (!demoModeRef.current) {
      const ai = aiStateRef.current;
      ai.winStreak += 1;
      ai.lossStreak = 0;
      ai.netSessionPnl += net;
      ai.lastCashoutMult = safeMult;

      // Trap 2: Post-cashout skyrocket — fly far away after cashout sometimes
      if (rigModeRef.current === 'ai' && !postCashoutBoostedRef.current) {
        const boostChance = safeMult < 2.2 ? 0.56 : 0.36;
        if (Math.random() < boostChance) {
          const cap = Math.max(safeMult + 0.5, maxCapRef.current);
          const factor = 2.6 + Math.random() * 4.2;
          const boostedTarget = Math.min(cap, Math.max(safeMult + 2.2, +(safeMult * factor).toFixed(2)));
          if (boostedTarget > targetRef.current) {
            targetRef.current = boostedTarget;
            postCashoutBoostedRef.current = true;
          }
        }
      }
    }

    setCashedOutAt(safeMult);
    setBanner(`تم السحب عند ${safeMult.toFixed(2)}x · ربح ${fmtIQD(payout)}`);
    sfx.win();

    setMyRounds((prev) => [
      {
        id: Date.now() + Math.random(),
        bet,
        crashPoint: safeMult,
        cashedOutAt: safeMult,
        profit: net,
        time: new Date().toLocaleTimeString('ar-IQ', { hour: '2-digit', minute: '2-digit', second: '2-digit' }),
      },
      ...prev,
    ].slice(0, 12));

    if (demoModeRef.current) {
      recordDemoOutcome('crash', true);
    }
    await onSettleWinRef.current(payout, net, `Crash IQD — سحب عند ${safeMult.toFixed(2)}x`);
    onToastRef.current(`ربحت ${fmtIQD(payout)} عند ${safeMult.toFixed(2)}x`, 'success');
  }, []);

  // Main continuous live loop
  useEffect(() => {
    unmountedRef.current = false;
    phaseRef.current = 'waiting';
    phaseStartRef.current = performance.now();
    targetRef.current = demoModeRef.current
      ? generateDemoCrashPoint(maxCapRef.current)
      : generateCrashPoint(maxCapRef.current, rigModeRef.current);
    soundPlayedTickRef.current = -1;

    const spawnExplosion = (x: number, y: number) => {
      const colors = ['#fef08a', '#fbbf24', '#f97316', '#ef4444', '#ffffff'];
      particlesRef.current = Array.from({ length: 28 }, () => {
        const a = Math.random() * Math.PI * 2;
        const sp = 55 + Math.random() * 165;
        return {
          x,
          y,
          vx: Math.cos(a) * sp,
          vy: Math.sin(a) * sp,
          life: 0,
          maxLife: 0.55 + Math.random() * 0.45,
          color: colors[Math.floor(Math.random() * colors.length)],
          size: 2.5 + Math.random() * 4.5,
        };
      });
    };

    const drawScene = (now: number, elapsedMs: number, curPhase: Phase, curMult: number) => {
      const canvas = canvasRef.current;
      if (!canvas) return;
      const ctx = canvas.getContext('2d');
      if (!ctx) return;

      const dpr = window.devicePixelRatio || 1;
      const w = canvas.clientWidth || 640;
      const h = canvas.clientHeight || 290;
      if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
        canvas.width = Math.round(w * dpr);
        canvas.height = Math.round(h * dpr);
      }
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, w, h);

      // Subtle parallax scrolling radar grid during flight
      const scrollX = curPhase === 'flying' ? ((elapsedMs * 0.045) % 48) : 0;
      const scrollY = curPhase === 'flying' ? ((elapsedMs * 0.02) % 44) : 0;
      ctx.strokeStyle = 'rgba(148, 197, 255, 0.09)';
      ctx.lineWidth = 1;
      for (let x = -scrollX; x < w; x += 48) {
        ctx.beginPath();
        ctx.moveTo(x, 0);
        ctx.lineTo(x, h);
        ctx.stroke();
      }
      for (let y = scrollY; y < h; y += 44) {
        ctx.beginPath();
        ctx.moveTo(0, y);
        ctx.lineTo(w, y);
        ctx.stroke();
      }

      // Soft ambient sunbeams from bottom-left (hotter golden glow past 3.5x)
      const glowGrad = ctx.createRadialGradient(36, h - 32, 10, 36, h - 32, w * 0.72);
      if (curPhase === 'crashed') {
        glowGrad.addColorStop(0, 'rgba(239, 68, 68, 0.28)');
        glowGrad.addColorStop(1, 'rgba(11, 30, 54, 0)');
      } else if (curPhase === 'flying' && curMult >= 3.5) {
        glowGrad.addColorStop(0, 'rgba(251, 191, 36, 0.34)');
        glowGrad.addColorStop(0.5, 'rgba(249, 115, 22, 0.16)');
        glowGrad.addColorStop(1, 'rgba(11, 30, 54, 0)');
      } else if (curPhase === 'flying') {
        glowGrad.addColorStop(0, 'rgba(251, 191, 36, 0.22)');
        glowGrad.addColorStop(0.55, 'rgba(56, 189, 248, 0.08)');
        glowGrad.addColorStop(1, 'rgba(11, 30, 54, 0)');
      } else {
        glowGrad.addColorStop(0, 'rgba(56, 189, 248, 0.16)');
        glowGrad.addColorStop(1, 'rgba(11, 30, 54, 0)');
      }
      ctx.fillStyle = glowGrad;
      ctx.fillRect(0, 0, w, h);

      const padLeft = 36;
      const padRight = 56;
      const padTop = 36;
      const padBottom = 34;

      // Baseline axes
      ctx.strokeStyle = 'rgba(148, 197, 255, 0.2)';
      ctx.lineWidth = 1.25;
      ctx.beginPath();
      ctx.moveTo(padLeft, padTop);
      ctx.lineTo(padLeft, h - padBottom);
      ctx.lineTo(w - 20, h - padBottom);
      ctx.stroke();

      if (curPhase === 'waiting') {
        // Plane resting on runway preparing for takeoff
        const bob = Math.sin(now * 0.005) * 3;
        drawJetSprite(ctx, padLeft + 26, h - padBottom - 16 + bob, -0.06, now);
        return;
      }

      const elapsedSec = elapsedMs / 1000;
      const maxT = Math.max(4.5, elapsedSec * 1.18);
      const maxM = Math.max(2.0, curMult * 1.22);

      // Axis multiplier labels
      ctx.fillStyle = 'rgba(148, 197, 255, 0.55)';
      ctx.font = '600 10px "IBM Plex Mono", monospace';
      ctx.textAlign = 'right';
      ctx.textBaseline = 'middle';
      for (let i = 0; i <= 3; i++) {
        const val = 1 + ((maxM - 1) * i) / 3;
        const y = h - padBottom - ((val - 1) / (maxM - 1)) * (h - padTop - padBottom);
        ctx.fillText(`${val.toFixed(1)}x`, padLeft - 6, y);
      }

      const points: { x: number; y: number }[] = [];
      const steps = 64;
      const isInstantZeroCrash = curPhase === 'crashed' && curMult <= 1.01;
      for (let i = 0; i <= steps; i++) {
        const t = (elapsedSec * i) / steps;
        const m = Math.min(multAtElapsed(t), curMult);
        const px = padLeft + (t / maxT) * (w - padLeft - padRight);
        const py = h - padBottom - ((Math.min(m, maxM) - 1) / (maxM - 1)) * (h - padTop - padBottom);
        points.push({ x: px, y: py });
      }

      const last = isInstantZeroCrash
        ? { x: padLeft + 26, y: h - padBottom - 16 }
        : points[points.length - 1];
      const prev = points[Math.max(0, points.length - 4)];
      const angle = Math.atan2(last.y - prev.y, Math.max(1, last.x - prev.x));
      lastPlanePosRef.current = last;

      const strokeColor = curPhase === 'crashed' ? '#ef4444' : '#f59e0b';
      const fillTop =
        curPhase === 'crashed' ? 'rgba(239, 68, 68, 0.28)' : 'rgba(251, 191, 36, 0.26)';

      // Area under curve
      ctx.beginPath();
      ctx.moveTo(points[0].x, h - padBottom);
      points.forEach((p) => ctx.lineTo(p.x, p.y));
      ctx.lineTo(last.x, h - padBottom);
      ctx.closePath();
      const areaGrad = ctx.createLinearGradient(0, padTop, 0, h - padBottom);
      areaGrad.addColorStop(0, fillTop);
      areaGrad.addColorStop(1, 'rgba(11, 30, 54, 0)');
      ctx.fillStyle = areaGrad;
      ctx.fill();

      // Flight curve
      ctx.beginPath();
      points.forEach((p, idx) => {
        if (idx === 0) ctx.moveTo(p.x, p.y);
        else ctx.lineTo(p.x, p.y);
      });
      ctx.strokeStyle = strokeColor;
      ctx.lineWidth = 3.5;
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      ctx.stroke();

      if (curPhase === 'flying') {
        drawJetSprite(ctx, last.x, last.y, angle, now);
      } else {
        // Crash shockwave ring + particles
        const ringT = Math.min(1, elapsedMs / 900);
        ctx.strokeStyle = `rgba(248, 113, 113, ${1 - ringT})`;
        ctx.lineWidth = 3;
        ctx.beginPath();
        ctx.arc(last.x, last.y, 12 + ringT * 58, 0, Math.PI * 2);
        ctx.stroke();

        const dt = 0.016;
        particlesRef.current.forEach((p) => {
          p.life += dt;
          if (p.life >= p.maxLife) return;
          p.x += p.vx * dt;
          p.y += p.vy * dt;
          p.vy += 120 * dt;
          const alpha = 1 - p.life / p.maxLife;
          ctx.globalAlpha = Math.max(0, alpha);
          ctx.fillStyle = p.color;
          ctx.beginPath();
          ctx.arc(p.x, p.y, p.size * alpha, 0, Math.PI * 2);
          ctx.fill();
        });
        ctx.globalAlpha = 1;
      }
    };

    const tick = (now: number) => {
      if (unmountedRef.current) return;
      const elapsedMs = now - phaseStartRef.current;

      if (phaseRef.current === 'waiting') {
        const remMs = Math.max(0, WAIT_DURATION_MS - elapsedMs);
        setCountdownSec(remMs / 1000);
        const wholeSec = Math.ceil(remMs / 1000);
        if (wholeSec <= 3 && wholeSec >= 1 && wholeSec !== soundPlayedTickRef.current) {
          soundPlayedTickRef.current = wholeSec;
          sfx.tick();
        }
        drawScene(now, elapsedMs, 'waiting', 1.0);

        if (elapsedMs >= WAIT_DURATION_MS) {
          // Promote queued bet into active bet for this takeoff
          activeBetRef.current = queuedBetRef.current;
          queuedBetRef.current = 0;
          cashedRef.current = false;
          postCashoutBoostedRef.current = false;

          // Determine round crash point using independent Demo AI or real-money engine
          if (demoModeRef.current) {
            targetRef.current = generateDemoCrashPoint(maxCapRef.current);
          } else {
            const ai = aiStateRef.current;
            if (activeBetRef.current > 0) {
              ai.noBetStreak = 0;
              ai.recentBets = [activeBetRef.current, ...ai.recentBets].slice(0, 8);
            } else {
              ai.noBetStreak += 1;
            }
            targetRef.current =
              rigModeRef.current === 'ai'
                ? generateAiTakeoffCrashPoint(maxCapRef.current, activeBetRef.current, ai)
                : generateCrashPoint(maxCapRef.current, rigModeRef.current);
          }

          setActiveBet(activeBetRef.current);
          setQueuedBet(0);
          setCashedOutAt(null);
          setBanner(activeBetRef.current > 0 ? 'انطلقت الطائرة! اسحب في الوقت المناسب' : '');

          phaseRef.current = 'flying';
          phaseStartRef.current = now;
          soundPlayedTickRef.current = -1;
          setPhase('flying');
          setMult(1.0);
        }
      } else if (phaseRef.current === 'flying') {
        const elapsedSec = elapsedMs / 1000;
        const isInstantCrash = targetRef.current <= 1.005;
        const curMult = isInstantCrash ? 1.0 : multAtElapsed(elapsedSec);

        // Auto cashout trigger
        if (
          !isInstantCrash &&
          autoEnabledRef.current &&
          activeBetRef.current > 0 &&
          !cashedRef.current &&
          curMult >= autoCashoutRef.current &&
          autoCashoutRef.current <= targetRef.current
        ) {
          void triggerCashout(autoCashoutRef.current);
        }

        const shouldCrash = isInstantCrash ? elapsedMs >= 95 : curMult >= targetRef.current;
        if (shouldCrash) {
          const finalCrash = isInstantCrash ? 1.0 : targetRef.current;
          phaseRef.current = 'crashed';
          phaseStartRef.current = now;
          setPhase('crashed');
          setMult(finalCrash);
          setHistory((prev) => [finalCrash, ...prev].slice(0, 10));
          const expPos = isInstantCrash
            ? { x: 62, y: (canvasRef.current?.clientHeight || 290) - 50 }
            : lastPlanePosRef.current;
          lastPlanePosRef.current = expPos;
          spawnExplosion(expPos.x, expPos.y);
          sfx.lose();

          if (activeBetRef.current > 0 && !cashedRef.current) {
            const lostBet = activeBetRef.current;
            if (!demoModeRef.current) {
              const ai = aiStateRef.current;
              ai.lossStreak += 1;
              ai.winStreak = 0;
              ai.netSessionPnl -= lostBet;
            }

            setBanner(`انفجرت الطائرة عند ${finalCrash.toFixed(2)}x · خسرت ${fmtIQD(lostBet)}`);
            setMyRounds((prev) => [
              {
                id: Date.now() + Math.random(),
                bet: lostBet,
                crashPoint: finalCrash,
                cashedOutAt: null,
                profit: -lostBet,
                time: new Date().toLocaleTimeString('ar-IQ', {
                  hour: '2-digit',
                  minute: '2-digit',
                  second: '2-digit',
                }),
              },
              ...prev,
            ].slice(0, 12));
            if (demoModeRef.current) {
              recordDemoOutcome('crash', false);
            }
            void onRecordLossRef.current(lostBet, `Crash IQD — انفجرت عند ${finalCrash.toFixed(2)}x`);
          } else if (!cashedRef.current) {
            setBanner(`انفجرت الطائرة عند ${finalCrash.toFixed(2)}x`);
          }

          activeBetRef.current = 0;
          setActiveBet(0);
          drawScene(now, 0, 'crashed', finalCrash);
        } else {
          setMult(curMult);
          drawScene(now, elapsedMs, 'flying', curMult);
        }
      } else if (phaseRef.current === 'crashed') {
        drawScene(now, elapsedMs, 'crashed', targetRef.current);

        if (elapsedMs >= CRASH_HOLD_MS) {
          phaseRef.current = 'waiting';
          phaseStartRef.current = now;
          targetRef.current = demoModeRef.current
            ? generateDemoCrashPoint(maxCapRef.current)
            : generateCrashPoint(maxCapRef.current, rigModeRef.current);
          roundNumRef.current += 1;
          setRoundNum(roundNumRef.current);
          setPhase('waiting');
          setMult(1.0);
          setCashedOutAt(null);
          setCountdownSec(WAIT_DURATION_MS / 1000);
          setBanner('');
        }
      }

      rafRef.current = requestAnimationFrame(tick);
    };

    rafRef.current = requestAnimationFrame(tick);

    return () => {
      unmountedRef.current = true;
      if (rafRef.current) cancelAnimationFrame(rafRef.current);
      // Refund any queued (not yet flown) bet so user never loses money on leaving the room
      if (queuedBetRef.current > 0) {
        const refund = queuedBetRef.current;
        queuedBetRef.current = 0;
        void onSettleWinRef.current(refund, 0, 'Crash IQD — إلغاء رهان مؤجل عند المغادرة');
      }
    };
  }, [triggerCashout]);

  const handleQueueBet = async () => {
    if (placingBetRef.current || queuedBetRef.current > 0) return;
    const amt = Math.max(250, Math.floor(Number(betInput) || 0));
    if (amt > balance) {
      onToast('الرصيد غير كافٍ لتسجيل الرهان', 'error');
      return;
    }
    placingBetRef.current = true;
    try {
      const ok = await onDeduct(amt);
      if (!ok) {
        onToast('الرصيد غير كافٍ', 'error');
        return;
      }
      sfx.click();
      queuedBetRef.current = amt;
      setQueuedBet(amt);
      onToast(
        phase === 'waiting'
          ? `تم تسجيل رهانك ${fmtIQD(amt)} لهذه الجولة`
          : `تم حجز رهانك ${fmtIQD(amt)} للجولة القادمة`,
        'success'
      );
    } finally {
      placingBetRef.current = false;
    }
  };

  const handleCancelQueued = async () => {
    if (queuedBetRef.current <= 0) return;
    const refund = queuedBetRef.current;
    queuedBetRef.current = 0;
    setQueuedBet(0);
    sfx.click();
    await onSettleWin(refund, 0, 'Crash IQD — إلغاء رهان قبل الإقلاع');
    onToast(`تم إلغاء الرهان وإرجاع ${fmtIQD(refund)}`, 'info');
  };

  const waitProgressPct = Math.max(0, Math.min(100, (countdownSec / (WAIT_DURATION_MS / 1000)) * 100));
  const canCashout = phase === 'flying' && activeBet > 0 && cashedOutAt === null;

  return (
    <div className="space-y-4">
      <div className="studio-frame rounded-2xl overflow-hidden">
        {/* Live Crash History Bar */}
        <div className="px-4 py-2.5 bg-navy-950/80 border-b border-white/10 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2 overflow-x-auto no-scrollbar text-xs font-mono tabular-nums">
            <span className="text-slate-400 shrink-0 font-cairo font-bold">سجل الطيران:</span>
            {history.map((h, idx) => (
              <span
                key={`${h}-${idx}`}
                dir="ltr"
                className={`font-bold shrink-0 px-2 py-0.5 rounded-md ${
                  h >= 3
                    ? 'bg-amber-400/15 text-amber-300'
                    : h >= 2
                      ? 'bg-emerald-500/15 text-emerald-400'
                      : 'bg-rose-500/15 text-rose-400'
                }`}
              >
                {h.toFixed(2)}x
              </span>
            ))}
          </div>
          <span className="text-[11px] font-mono text-slate-400 shrink-0 tabular-nums">
            جولة #{roundNum}
          </span>
        </div>

        {/* Live Radar Canvas */}
        <div className="relative h-72 sm:h-80 bg-[radial-gradient(circle_at_72%_38%,rgba(56,189,248,0.14),rgba(11,30,54,0.98)_76%)] border-b border-white/10">
          <canvas ref={canvasRef} className="w-full h-full block pointer-events-none" />

          {/* Live Overlay Readout */}
          <div className="absolute inset-0 flex flex-col items-center justify-center pointer-events-none select-none px-4 text-center">
            {phase === 'waiting' ? (
              <div className="space-y-2.5 max-w-xs w-full">
                <div className="text-xs font-black text-sky-300">
                  الإقلاع التلقائي خلال{' '}
                  <span className="font-mono tabular-nums text-white" dir="ltr">
                    {countdownSec.toFixed(1)}s
                  </span>
                </div>
                <div className="w-full h-2 rounded-full bg-navy-950/90 border border-sky-300/20 overflow-hidden">
                  <div
                    className="h-full bg-gradient-to-l from-amber-400 to-sky-400 transition-[width] duration-75 ease-linear"
                    style={{ width: `${waitProgressPct}%` }}
                  />
                </div>
                <div className="text-[11px] text-slate-300 font-bold">
                  {queuedBet > 0
                    ? `رهانك مسجل: ${fmtIQD(queuedBet)}`
                    : 'ضع رهانك قبل انطلاق الطائرة'}
                </div>
              </div>
            ) : (
              <>
                <div
                  dir="ltr"
                  className={`text-5xl sm:text-6xl font-black font-mono tabular-nums tracking-tight drop-shadow-[0_4px_16px_rgba(0,0,0,0.65)] ${
                    phase === 'crashed'
                      ? 'text-rose-400'
                      : cashedOutAt
                        ? 'text-emerald-400'
                        : 'text-white'
                  }`}
                >
                  {mult.toFixed(2)}x
                </div>
                <div className="text-xs font-bold mt-1 text-slate-200">
                  {phase === 'crashed' ? 'انفجرت الطائرة' : 'رحلة مباشرة'}
                </div>
              </>
            )}

            {banner && phase !== 'waiting' && (
              <div
                className={`mt-2.5 text-xs font-black px-3.5 py-1.5 rounded-xl border ${
                  cashedOutAt
                    ? 'bg-emerald-500/20 border-emerald-400/40 text-emerald-200'
                    : phase === 'crashed'
                      ? 'bg-rose-500/20 border-rose-400/40 text-rose-200'
                      : 'bg-navy-950/80 border-amber-300/30 text-amber-200'
                }`}
              >
                {banner}
              </div>
            )}
          </div>
        </div>

        {/* Live Betting Controls */}
        <div className="p-4 sm:p-5 grid grid-cols-1 md:grid-cols-12 gap-4 items-end">
          <div className="md:col-span-5 space-y-2">
            <div className="flex items-center justify-between text-xs">
              <label className="text-slate-300 font-bold">مبلغ الرهان (IQD)</label>
              <div className="flex items-center gap-1.5 font-mono">
                <button
                  type="button"
                  onClick={() => setBetInput((v) => Math.max(250, Math.floor(v / 2)))}
                  className="px-2 py-0.5 rounded bg-navy-800 hover:bg-navy-700 border border-white/10 text-slate-200 text-[11px]"
                >
                  ÷2
                </button>
                <button
                  type="button"
                  onClick={() => setBetInput((v) => Math.min(Math.max(250, balance), v * 2))}
                  className="px-2 py-0.5 rounded bg-navy-800 hover:bg-navy-700 border border-white/10 text-slate-200 text-[11px]"
                >
                  ×2
                </button>
              </div>
            </div>
            <input
              type="number"
              min={250}
              step={50}
              value={betInput}
              onChange={(e) => setBetInput(Math.max(250, Number(e.target.value)))}
              className="w-full bg-navy-950 border border-white/15 rounded-xl px-3.5 py-2.5 text-sm text-white font-mono tabular-nums outline-none focus:border-sky-400"
            />
            <div className="flex items-center gap-1.5 flex-wrap">
              {CHIPS.map((c) => (
                <button
                  key={c}
                  type="button"
                  onClick={() => setBetInput(c)}
                  className="px-2.5 py-1 rounded-lg text-[11px] font-mono tabular-nums bg-navy-800 hover:bg-navy-700 border border-sky-300/20 text-slate-200"
                >
                  {c.toLocaleString('en-US')}
                </button>
              ))}
            </div>
          </div>

          <div className="md:col-span-3 space-y-2">
            <label className="flex items-center justify-between text-xs text-slate-300 font-bold cursor-pointer">
              <span>سحب تلقائي عند</span>
              <input
                type="checkbox"
                checked={autoEnabled}
                onChange={(e) => setAutoEnabled(e.target.checked)}
                className="accent-emerald-500 w-4 h-4"
              />
            </label>
            <input
              type="number"
              min={1.1}
              max={100}
              step={0.1}
              value={autoCashout}
              onChange={(e) => setAutoCashout(Math.max(1.1, Number(e.target.value)))}
              className="w-full bg-navy-950 border border-white/15 rounded-xl px-3.5 py-2.5 text-sm text-white font-mono tabular-nums outline-none focus:border-sky-400"
            />
          </div>

          <div className="md:col-span-4 space-y-2">
            {canCashout ? (
              <button
                type="button"
                onClick={() => void triggerCashout(mult)}
                className="w-full crash-cash-btn text-white font-black text-sm py-3.5 px-4 rounded-xl tabular-nums active:scale-[0.99] transition-transform"
              >
                سحب الآن · {fmtIQD(Math.floor(activeBet * mult))}
              </button>
            ) : queuedBet > 0 ? (
              <button
                type="button"
                onClick={() => void handleCancelQueued()}
                className="w-full bg-rose-600 hover:bg-rose-500 text-white font-black text-sm py-3.5 px-4 rounded-xl tabular-nums transition-colors"
              >
                إلغاء الرهان ({fmtIQD(queuedBet)})
              </button>
            ) : (
              <button
                type="button"
                onClick={() => void handleQueueBet()}
                className="w-full crash-orange-btn text-white font-black text-sm py-3.5 px-4 rounded-xl active:scale-[0.99] transition-transform"
              >
                {phase === 'waiting'
                  ? `رهان لهذه الجولة · ${fmtIQD(betInput)}`
                  : `احجز للجولة القادمة · ${fmtIQD(betInput)}`}
              </button>
            )}
          </div>
        </div>
      </div>

      {/* Player's own recent live rounds */}
      {myRounds.length > 0 && (
        <div className="surface-panel rounded-2xl p-4 space-y-2.5">
          <h3 className="text-xs font-black text-slate-200">جولاتك الأخيرة</h3>
          <div className="divide-y divide-white/5 text-xs">
            {myRounds.map((r) => (
              <div
                key={r.id}
                className="py-2 flex items-center justify-between gap-2 flex-wrap"
              >
                <div className="flex items-center gap-2 text-slate-300">
                  <span className="font-mono text-slate-400 tabular-nums">{r.time}</span>
                  <span aria-hidden="true">·</span>
                  <span className="font-mono tabular-nums text-white">{fmtIQD(r.bet)}</span>
                  <span aria-hidden="true">·</span>
                  <span dir="ltr" className="font-mono font-bold text-amber-300">
                    {r.cashedOutAt ? `${r.cashedOutAt.toFixed(2)}x` : `انفجر ${r.crashPoint.toFixed(2)}x`}
                  </span>
                </div>
                <span
                  dir="ltr"
                  className={`font-mono font-black tabular-nums ${
                    r.profit >= 0 ? 'text-emerald-400' : 'text-rose-400'
                  }`}
                >
                  {r.profit >= 0 ? '+' : ''}
                  {fmtIQD(r.profit)}
                </span>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
