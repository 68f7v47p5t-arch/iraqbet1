import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { SmartHint } from '../lib/backgammonAdvisor';
import { soundEngine } from '../lib/backgammonAudio';
import type { BackgammonState, BgColor } from '../lib/onlineApi';

export interface BackgammonStageProps {
  state: BackgammonState;
  myColor: BgColor;
  isMyTurn: boolean;
  disabled?: boolean;
  onMove: (from: number | 'bar', to: number | 'off') => void;
  onRoll?: () => void;
  isFullscreen?: boolean;
  hint?: SmartHint | null;
}

const BOARD_IMAGE_URL = '/assets/aistudio/IMG_2150_80a74707.png';
let lastPlayedOpeningRollAt = 0;

// True Full HD logical coordinate space (1920 x 1244, exact 16:10.37 classic wide backgammon proportion)
const VB_W = 1920;
const VB_H = 1244;

const LEFT_X = 60;
const COL_W = 132;
const HALF_W = COL_W * 6; // 792
const BAR_X = LEFT_X + HALF_W; // 852
const BAR_W = 96;
const BAR_CX = BAR_X + BAR_W / 2; // 900
const RIGHT_X = BAR_X + BAR_W; // 948
const RIGHT_END = RIGHT_X + HALF_W; // 1740

const TOP_Y = 58;
const BOT_Y = VB_H - 58; // 1186
const MID_Y = VB_H / 2; // 622
const TRI_LEN = 470;

const TRAY_X = 1772;
const TRAY_W = 104;
const TRAY_CX = TRAY_X + TRAY_W / 2; // 1824

const CHECKER_R = 54.5;
const CHECKER_STEP = 96;

interface PointLayout {
  idx: number;
  cx: number;
  baseY: number;
  tipY: number;
  isTop: boolean;
  dirY: number; // +1 goes down from top, -1 goes up from bottom
  visualCol: number; // 0..11 left to right
}

function getPointLayout(idx: number, perspective: BgColor): PointLayout {
  // Mirror 180 deg for Black so every player's home board is ALWAYS bottom-right
  const d = perspective === 'black' ? 23 - idx : idx;
  if (d >= 0 && d <= 5) {
    const col = 5 - d;
    return {
      idx,
      cx: RIGHT_X + (col + 0.5) * COL_W,
      baseY: TOP_Y,
      tipY: TOP_Y + TRI_LEN,
      isTop: true,
      dirY: 1,
      visualCol: 6 + col,
    };
  }
  if (d >= 6 && d <= 11) {
    const col = 11 - d;
    return {
      idx,
      cx: LEFT_X + (col + 0.5) * COL_W,
      baseY: TOP_Y,
      tipY: TOP_Y + TRI_LEN,
      isTop: true,
      dirY: 1,
      visualCol: col,
    };
  }
  if (d >= 12 && d <= 17) {
    const col = d - 12;
    return {
      idx,
      cx: LEFT_X + (col + 0.5) * COL_W,
      baseY: BOT_Y,
      tipY: BOT_Y - TRI_LEN,
      isTop: false,
      dirY: -1,
      visualCol: col,
    };
  }
  const col = d - 18;
  return {
    idx,
    cx: RIGHT_X + (col + 0.5) * COL_W,
    baseY: BOT_Y,
    tipY: BOT_Y - TRI_LEN,
    isTop: false,
    dirY: -1,
    visualCol: 6 + col,
  };
}

function getCheckerCenterOnPoint(
  layout: PointLayout,
  slotIndex: number,
  totalCount: number
): { x: number; y: number } {
  const maxSpan = TRI_LEN - CHECKER_R * 1.12;
  const step =
    totalCount <= 5 ? CHECKER_STEP : Math.max(46, (maxSpan - CHECKER_R) / (totalCount - 1));
  return {
    x: layout.cx,
    y: layout.baseY + layout.dirY * (CHECKER_R + 7 + slotIndex * step),
  };
}

function getBarCenter(
  color: BgColor,
  perspective: BgColor,
  slotIndex: number
): { x: number; y: number } {
  const isMine = color === perspective;
  const base = isMine ? MID_Y + 170 : MID_Y - 170;
  const dir = isMine ? 1 : -1;
  const clamped = Math.min(slotIndex, 3);
  return { x: BAR_CX, y: base + dir * (clamped * 64) };
}

function getTrayCenter(color: BgColor, perspective: BgColor): { x: number; y: number } {
  const isMine = color === perspective;
  return { x: TRAY_CX, y: isMine ? BOT_Y - 250 : TOP_Y + 250 };
}

/** Compute pip count (total remaining distance to bear off) */
export function computePipCount(state: BackgammonState, color: BgColor): number {
  let pips = state.bar[color] * 25;
  for (let i = 0; i < 24; i++) {
    const raw = state.points[i];
    if (color === 'white' && raw > 0) {
      pips += raw * (24 - i);
    } else if (color === 'black' && raw < 0) {
      pips += Math.abs(raw) * (i + 1);
    }
  }
  return pips;
}

/**
 * Reconstruct a razor-sharp Full HD (1920x1244) checker-free, dice-free wooden board
 * texture directly from the user's attached IMG_2150_80a74707.png with crisp mahogany
 * cabinet polish, double-pinned brass hinges, mitered bevels, and recessed bear-off tray.
 */
function buildFullHdWoodBoardDataUrl(img: HTMLImageElement): string {
  const canvas = document.createElement('canvas');
  canvas.width = VB_W;
  canvas.height = VB_H;
  const ctx = canvas.getContext('2d');
  if (!ctx) return '';

  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';

  // Rich base mahogany wood fill
  ctx.fillStyle = '#4e190c';
  ctx.fillRect(0, 0, VB_W, VB_H);

  // Outer frame strips sampled from original photograph
  ctx.drawImage(img, 0, 0, 512, 18, 0, 0, VB_W, TOP_Y);
  ctx.drawImage(img, 0, 490, 512, 22, 0, BOT_Y, VB_W, VB_H - BOT_Y);
  ctx.drawImage(img, 0, 0, 18, 512, 0, 0, LEFT_X, VB_H);
  ctx.drawImage(img, 488, 0, 24, 512, RIGHT_END, 0, 32, VB_H);
  ctx.drawImage(img, 488, 0, 24, 512, TRAY_X + TRAY_W, 0, VB_W - (TRAY_X + TRAY_W), VB_H);

  // Deepen frame polish for Full HD contrast
  const topBevel = ctx.createLinearGradient(0, 0, 0, TOP_Y);
  topBevel.addColorStop(0, 'rgba(255, 200, 150, 0.24)');
  topBevel.addColorStop(0.25, 'rgba(110, 32, 12, 0.1)');
  topBevel.addColorStop(1, 'rgba(20, 4, 1, 0.65)');
  ctx.fillStyle = topBevel;
  ctx.fillRect(0, 0, VB_W, TOP_Y);

  const botBevel = ctx.createLinearGradient(0, BOT_Y, 0, VB_H);
  botBevel.addColorStop(0, 'rgba(20, 4, 1, 0.65)');
  botBevel.addColorStop(0.75, 'rgba(110, 32, 12, 0.1)');
  botBevel.addColorStop(1, 'rgba(15, 3, 1, 0.45)');
  ctx.fillStyle = botBevel;
  ctx.fillRect(0, BOT_Y, VB_W, VB_H - BOT_Y);

  // Clean mirrored wood-grain playing field (from checker-free center strip x:46..226, y:198..310)
  const drawTiledWood = (dx: number, dy: number, dw: number, dh: number) => {
    ctx.save();
    ctx.beginPath();
    ctx.rect(dx, dy, dw, dh);
    ctx.clip();

    const sx = 46;
    const sy = 198;
    const sw = 180;
    const sh = 112;
    const tileW = sw * 1.48;
    const tileH = sh * 1.56;
    const cols = Math.ceil(dw / tileW) + 1;
    const rows = Math.ceil(dh / tileH) + 1;

    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        ctx.save();
        const tx = dx + c * tileW;
        const ty = dy + r * tileH;
        const flipX = c % 2 === 1;
        const flipY = r % 2 === 1;
        ctx.translate(tx + (flipX ? tileW : 0), ty + (flipY ? tileH : 0));
        ctx.scale(flipX ? -1 : 1, flipY ? -1 : 1);
        ctx.drawImage(img, sx, sy, sw, sh, 0, 0, tileW + 2, tileH + 2);
        ctx.restore();
      }
    }

    // Crisp subtle horizontal fine grain fibers for true Full HD realism
    for (let gy = dy + 4; gy < dy + dh; gy += 6) {
      const alpha = 0.02 + ((gy * 17) % 10) * 0.003;
      ctx.fillStyle = gy % 12 === 0 ? `rgba(255, 220, 180, ${alpha})` : `rgba(42, 10, 4, ${alpha * 1.4})`;
      ctx.fillRect(dx, gy, dw, 1.5);
    }

    // Warm studio overhead lighting radial sheen
    const vig = ctx.createRadialGradient(
      dx + dw * 0.44,
      dy + dh * 0.36,
      dw * 0.08,
      dx + dw * 0.5,
      dy + dh * 0.5,
      dw * 0.88
    );
    vig.addColorStop(0, 'rgba(255, 198, 152, 0.14)');
    vig.addColorStop(0.55, 'rgba(180, 62, 32, 0.03)');
    vig.addColorStop(1, 'rgba(42, 10, 4, 0.42)');
    ctx.fillStyle = vig;
    ctx.fillRect(dx, dy, dw, dh);

    // Crisp recessed inner ambient occlusion shadow along perimeter
    ctx.strokeStyle = 'rgba(20, 4, 1, 0.72)';
    ctx.lineWidth = 14;
    ctx.strokeRect(dx, dy, dw, dh);
    ctx.restore();
  };

  drawTiledWood(LEFT_X, TOP_Y, HALF_W, BOT_Y - TOP_Y);
  drawTiledWood(RIGHT_X, TOP_Y, HALF_W, BOT_Y - TOP_Y);

  // Center mahogany hinged bar
  ctx.save();
  ctx.drawImage(img, 244, 0, 24, 512, BAR_X, 0, BAR_W, VB_H);
  const barGrad = ctx.createLinearGradient(BAR_X, 0, BAR_X + BAR_W, 0);
  barGrad.addColorStop(0, 'rgba(25, 6, 2, 0.82)');
  barGrad.addColorStop(0.16, 'rgba(215, 108, 62, 0.28)');
  barGrad.addColorStop(0.46, 'rgba(24, 5, 2, 0.88)');
  barGrad.addColorStop(0.5, 'rgba(8, 2, 1, 0.98)');
  barGrad.addColorStop(0.54, 'rgba(24, 5, 2, 0.88)');
  barGrad.addColorStop(0.84, 'rgba(215, 108, 62, 0.24)');
  barGrad.addColorStop(1, 'rgba(25, 6, 2, 0.82)');
  ctx.fillStyle = barGrad;
  ctx.fillRect(BAR_X, 0, BAR_W, VB_H);
  ctx.restore();

  // Divider wall & recessed velvety bear-off tray
  ctx.save();
  const wallGrad = ctx.createLinearGradient(RIGHT_END, 0, TRAY_X, 0);
  wallGrad.addColorStop(0, '#320d05');
  wallGrad.addColorStop(0.48, '#8d361d');
  wallGrad.addColorStop(1, '#2b0b04');
  ctx.fillStyle = wallGrad;
  ctx.fillRect(RIGHT_END, 0, TRAY_X - RIGHT_END, VB_H);

  ctx.fillStyle = '#331008';
  ctx.fillRect(TRAY_X, TOP_Y, TRAY_W, BOT_Y - TOP_Y);
  const trayShadow = ctx.createLinearGradient(TRAY_X, 0, TRAY_X + TRAY_W, 0);
  trayShadow.addColorStop(0, 'rgba(0,0,0,0.72)');
  trayShadow.addColorStop(0.5, 'rgba(135, 50, 26, 0.16)');
  trayShadow.addColorStop(1, 'rgba(0,0,0,0.72)');
  ctx.fillStyle = trayShadow;
  ctx.fillRect(TRAY_X, TOP_Y, TRAY_W, BOT_Y - TOP_Y);
  // Subtle wood grooves inside tray
  ctx.strokeStyle = 'rgba(0,0,0,0.22)';
  ctx.lineWidth = 2;
  for (let ty = TOP_Y + 28; ty < BOT_Y; ty += 26) {
    ctx.beginPath();
    ctx.moveTo(TRAY_X + 10, ty);
    ctx.lineTo(TRAY_X + TRAY_W - 10, ty);
    ctx.stroke();
  }
  ctx.fillStyle = '#6f2815';
  ctx.fillRect(TRAY_X, MID_Y - 14, TRAY_W, 28);
  ctx.strokeStyle = 'rgba(255, 195, 145, 0.25)';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(TRAY_X, MID_Y - 13);
  ctx.lineTo(TRAY_X + TRAY_W, MID_Y - 13);
  ctx.stroke();
  ctx.restore();

  // Polished inlaid brass hinges with screw slots
  const drawHinge = (hy: number) => {
    ctx.save();
    ctx.fillStyle = '#1f1207';
    ctx.fillRect(BAR_CX - 11, hy - 40, 22, 80);
    const hGrad = ctx.createLinearGradient(BAR_CX - 9, hy, BAR_CX + 9, hy);
    hGrad.addColorStop(0, '#7d5928');
    hGrad.addColorStop(0.35, '#f2d388');
    hGrad.addColorStop(0.65, '#cfa04c');
    hGrad.addColorStop(1, '#5e4019');
    ctx.fillStyle = hGrad;
    ctx.fillRect(BAR_CX - 8.5, hy - 36, 17, 72);
    // Hinge knuckles
    ctx.fillStyle = '#4a3011';
    ctx.fillRect(BAR_CX - 8.5, hy - 8, 17, 3.5);
    ctx.fillRect(BAR_CX - 8.5, hy + 5, 17, 3.5);
    // Tiny brass screw heads
    for (const sy of [hy - 22, hy + 22]) {
      ctx.beginPath();
      ctx.arc(BAR_CX, sy, 4, 0, Math.PI * 2);
      ctx.fillStyle = '#472f11';
      ctx.fill();
      ctx.fillStyle = '#f8df9c';
      ctx.fillRect(BAR_CX - 3, sy - 0.7, 6, 1.4);
    }
    ctx.restore();
  };
  drawHinge(196);
  drawHinge(VB_H - 196);

  // Subtle brass corner inlays & crisp dark cabinet border
  ctx.strokeStyle = 'rgba(18, 4, 1, 0.94)';
  ctx.lineWidth = 8;
  ctx.strokeRect(4, 4, VB_W - 8, VB_H - 8);
  ctx.strokeStyle = 'rgba(248, 204, 146, 0.28)';
  ctx.lineWidth = 2.5;
  ctx.strokeRect(11, 11, VB_W - 22, VB_H - 22);

  // Subtle glossy diagonal specular reflection across cabinet glass/varnish
  const gloss = ctx.createLinearGradient(0, 0, VB_W * 0.7, VB_H * 0.8);
  gloss.addColorStop(0, 'rgba(255, 245, 228, 0.08)');
  gloss.addColorStop(0.45, 'rgba(255, 245, 228, 0)');
  gloss.addColorStop(1, 'rgba(255, 245, 228, 0.03)');
  ctx.fillStyle = gloss;
  ctx.fillRect(0, 0, VB_W, VB_H);

  return canvas.toDataURL('image/png');
}

/** Razor-sharp Full HD ivory die — used dice remain crisp cool stone-ivory (never salmon pink!) */
function BoardDie({
  x,
  y,
  size,
  value,
  used,
  angle,
  rollingKey,
  canClickRoll,
}: {
  x: number;
  y: number;
  size: number;
  value: number;
  used: boolean;
  angle: number;
  rollingKey: number;
  canClickRoll?: boolean;
}) {
  const half = size / 2;
  const pips: Record<number, [number, number][]> = {
    1: [[0, 0]],
    2: [[-0.27, -0.27], [0.27, 0.27]],
    3: [[-0.27, -0.27], [0, 0], [0.27, 0.27]],
    4: [[-0.27, -0.27], [0.27, -0.27], [-0.27, 0.27], [0.27, 0.27]],
    5: [[-0.27, -0.27], [0.27, -0.27], [0, 0], [-0.27, 0.27], [0.27, 0.27]],
    6: [
      [-0.27, -0.31],
      [0.27, -0.31],
      [-0.27, 0],
      [0.27, 0],
      [-0.27, 0.31],
      [0.27, 0.31],
    ],
  };

  return (
    <g
      key={rollingKey}
      transform={`translate(${x}, ${y})`}
      className={canClickRoll ? 'cursor-pointer' : undefined}
      style={{ opacity: used ? 0.88 : 1, transition: 'opacity 180ms ease' }}
    >
      <g className={rollingKey > 0 ? 'animate-bg-dice' : undefined}>
        <g transform={`rotate(${angle})`}>
          {/* Layered crisp contact shadow */}
          <rect
            x={-half + 10}
            y={-half + 18}
            width={size}
            height={size}
            rx={22}
            fill={used ? 'rgba(18, 4, 2, 0.28)' : 'rgba(18, 4, 2, 0.45)'}
          />
          <rect
            x={-half + 5}
            y={-half + 10}
            width={size}
            height={size}
            rx={20}
            fill={used ? 'rgba(18, 4, 2, 0.2)' : 'rgba(18, 4, 2, 0.28)'}
          />
          {/* 3D beveled ivory/stone bottom lip */}
          <rect
            x={-half}
            y={-half + 8}
            width={size}
            height={size}
            rx={19}
            fill={used ? '#8a8275' : '#b7af9f'}
          />
          {/* Top face — crisp ivory when active, clean muted stone when used */}
          <rect
            x={-half}
            y={-half}
            width={size}
            height={size}
            rx={19}
            fill={used ? 'url(#bgDieFaceUsed)' : 'url(#bgDieFace)'}
            stroke={used ? '#9ca3af' : '#f1e9d8'}
            strokeWidth={2.6}
          />
          {/* Glossy corner highlight sheen */}
          <path
            d={`M ${-half + 14} ${-half + 32} Q ${-half + 11} ${-half + 11} ${-half + 32} ${-half + 11} L ${half - 22} ${-half + 11} Q 0 ${-half + 26} ${-half + 14} ${-half + 46} Z`}
            fill={used ? 'rgba(255, 255, 255, 0.22)' : 'rgba(255, 255, 255, 0.62)'}
          />
          {/* Recessed dimpled pips */}
          {(pips[value] || []).map(([px, py], i) => {
            const pr = value === 1 ? size * 0.125 : size * 0.092;
            return (
              <g key={i}>
                <circle
                  cx={px * size}
                  cy={py * size + 1.8}
                  r={pr + 1}
                  fill={used ? 'rgba(255, 255, 255, 0.35)' : 'rgba(255, 255, 255, 0.78)'}
                />
                <circle
                  cx={px * size}
                  cy={py * size}
                  r={pr}
                  fill={used ? '#475569' : value === 1 ? '#b91c1c' : '#111318'}
                />
                <circle
                  cx={px * size - pr * 0.24}
                  cy={py * size - pr * 0.24}
                  r={pr * 0.27}
                  fill={used ? 'rgba(255, 255, 255, 0.14)' : 'rgba(255, 255, 255, 0.22)'}
                />
              </g>
            );
          })}
          {/* Crisp subtle diagonal checkmark badge on used dice */}
          {used && (
            <circle
              cx={half - 16}
              cy={-half + 16}
              r={11}
              fill="rgba(71, 85, 105, 0.9)"
              stroke="#e2e8f0"
              strokeWidth={1.8}
            />
          )}
          {used && (
            <path
              d={`M ${half - 21} ${-half + 16} L ${half - 17} ${-half + 20} L ${half - 11} ${-half + 12}`}
              fill="none"
              stroke="#f8fafc"
              strokeWidth={2.4}
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          )}
        </g>
      </g>
    </g>
  );
}

/** Full HD carved wooden checker with multi-ring lathe detailing & specular gloss */
function WoodenChecker({
  x,
  y,
  color,
  r = CHECKER_R,
  selected = false,
  canPick = false,
  hintOrigin = false,
  countBadge,
  opacity = 1,
  noTransition = false,
}: {
  x: number;
  y: number;
  color: BgColor;
  r?: number;
  selected?: boolean;
  canPick?: boolean;
  hintOrigin?: boolean;
  countBadge?: number;
  opacity?: number;
  noTransition?: boolean;
}) {
  const isWhite = color === 'white';
  return (
    <g
      transform={`translate(${x}, ${y})${selected ? ' scale(1.09)' : ''}`}
      style={{
        opacity,
        transition: noTransition
          ? undefined
          : 'transform 130ms cubic-bezier(0.22, 1, 0.36, 1), opacity 130ms ease',
      }}
    >
      {/* Smart hint golden halo */}
      {hintOrigin && (
        <circle
          cx={0}
          cy={0}
          r={r + 12}
          fill="none"
          stroke="#facc15"
          strokeWidth={7}
          className="animate-bg-pulse"
        />
      )}
      {/* Selection / playable ring */}
      {selected && (
        <circle
          cx={0}
          cy={0}
          r={r + 9.5}
          fill="none"
          stroke="#fbbf24"
          strokeWidth={7}
          opacity={0.96}
        />
      )}
      {canPick && !selected && !hintOrigin && (
        <circle
          cx={0}
          cy={0}
          r={r + 7}
          fill="none"
          stroke="#38bdf8"
          strokeWidth={5}
          className="animate-bg-pulse"
        />
      )}

      {/* Layered soft ambient contact shadow */}
      <ellipse cx={4.5} cy={13} rx={r * 1.03} ry={r * 0.96} fill="rgba(16, 4, 2, 0.34)" />
      <ellipse cx={2.8} cy={9.5} rx={r * 0.97} ry={r * 0.93} fill="rgba(16, 4, 2, 0.46)" />
      {/* 3D turned thickness lip */}
      <circle cx={0} cy={6.5} r={r} fill={isWhite ? '#8b6136' : '#210e06'} />
      {/* Main carved wood body */}
      <circle
        cx={0}
        cy={0}
        r={r}
        fill={isWhite ? 'url(#bgCheckerWhite)' : 'url(#bgCheckerBlack)'}
        stroke={isWhite ? '#ad7f49' : '#3a1b0c'}
        strokeWidth={3}
      />
      {/* Outer polished rim highlight */}
      <circle
        cx={0}
        cy={0}
        r={r * 0.87}
        fill="none"
        stroke={isWhite ? 'rgba(255, 249, 236, 0.78)' : 'rgba(210, 144, 92, 0.38)'}
        strokeWidth={2.4}
      />
      {/* Fine concentric wood-lathe ring */}
      <circle
        cx={0}
        cy={0}
        r={r * 0.76}
        fill="none"
        stroke={isWhite ? 'rgba(130, 88, 42, 0.3)' : 'rgba(18, 7, 3, 0.58)'}
        strokeWidth={1.8}
      />
      {/* Recessed inner lathe dish */}
      <circle
        cx={0}
        cy={0}
        r={r * 0.64}
        fill={isWhite ? 'url(#bgCheckerWhiteInner)' : 'url(#bgCheckerBlackInner)'}
        stroke={isWhite ? 'rgba(148, 102, 54, 0.56)' : 'rgba(20, 8, 4, 0.8)'}
        strokeWidth={2.8}
      />
      {/* Subtle micro center medallion groove */}
      <circle
        cx={0}
        cy={0}
        r={r * 0.36}
        fill="none"
        stroke={isWhite ? 'rgba(148, 102, 54, 0.22)' : 'rgba(220, 158, 105, 0.16)'}
        strokeWidth={1.6}
      />
      {/* Specular glossy arc along top-left rim */}
      <path
        d={`M ${-r * 0.62} ${-r * 0.28} A ${r * 0.72} ${r * 0.72} 0 0 1 ${r * 0.32} ${-r * 0.62}`}
        fill="none"
        stroke={isWhite ? 'rgba(255, 255, 255, 0.72)' : 'rgba(248, 198, 152, 0.36)'}
        strokeWidth={3.6}
        strokeLinecap="round"
      />

      {countBadge !== undefined && countBadge > 5 && (
        <g>
          <circle
            cx={0}
            cy={0}
            r={23}
            fill={isWhite ? 'rgba(65, 34, 12, 0.86)' : 'rgba(248, 224, 184, 0.92)'}
            stroke={isWhite ? 'rgba(254, 243, 199, 0.5)' : 'rgba(39, 18, 7, 0.3)'}
            strokeWidth={2}
          />
          <text
            x={0}
            y={9}
            textAnchor="middle"
            fontSize={25}
            fontWeight={900}
            fontFamily="IBM Plex Mono, monospace"
            fill={isWhite ? '#fef3c7' : '#271207'}
          >
            {countBadge}
          </text>
        </g>
      )}
    </g>
  );
}

interface FlyingCheckerAnim {
  id: number;
  color: BgColor;
  fromX: number;
  fromY: number;
  toX: number;
  toY: number;
  progress: number;
}

export function Backgammon3DStage({
  state,
  myColor,
  isMyTurn,
  disabled = false,
  onMove,
  onRoll,
  isFullscreen = false,
  hint = null,
}: BackgammonStageProps) {
  const svgRef = useRef<SVGSVGElement | null>(null);
  const [boardTexUrl, setBoardTexUrl] = useState<string>('');
  const [selectedFrom, setSelectedFrom] = useState<number | 'bar' | null>(null);
  const [hoverSlot, setHoverSlot] = useState<number | 'bar' | 'off' | null>(null);

  // Drag-and-drop state
  const dragStateRef = useRef<{
    from: number | 'bar';
    startX: number;
    startY: number;
    moved: boolean;
  } | null>(null);
  const [dragPos, setDragPos] = useState<{ from: number | 'bar'; x: number; y: number } | null>(
    null
  );
  const lastTapRef = useRef<{ slot: number | 'bar'; at: number } | null>(null);

  // Sliding checker animation & hit pulse — keep live objects in refs so heartbeat polling NEVER cancels RAF!
  const [flyingAnim, setFlyingAnim] = useState<FlyingCheckerAnim | null>(null);
  const [hitFlash, setHitFlash] = useState<{ x: number; y: number; key: number } | null>(null);
  const prevBoardSigRef = useRef<string>('');
  const animIdRef = useRef(0);
  const rafRef = useRef<number | null>(null);
  const latestPointsRef = useRef(state.points);
  latestPointsRef.current = state.points;
  const latestLastMoveRef = useRef(state.lastMove);
  latestLastMoveRef.current = state.lastMove;
  const latestStatusTextRef = useRef(state.statusText);
  latestStatusTextRef.current = state.statusText;
  const latestBorneOffRef = useRef(state.borneOff);
  latestBorneOffRef.current = state.borneOff;

  const lastRollKeyRef = useRef(state.rollId);
  const [diceAnimKey, setDiceAnimKey] = useState(0);

  // Build Full HD 1920x1244 wooden board texture sourced straight from IMG_2150_80a74707.png
  useEffect(() => {
    let alive = true;
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      if (!alive) return;
      try {
        const url = buildFullHdWoodBoardDataUrl(img);
        if (url) setBoardTexUrl(url);
      } catch {
        // Fallback gradient surface renders seamlessly
      }
    };
    img.src = BOARD_IMAGE_URL;
    return () => {
      alive = false;
    };
  }, []);

  // Trigger dice tumble & sound on fresh opening roll or whenever rollId advances
  useEffect(() => {
    const opening = state.openingRoll;
    if (
      opening?.active &&
      opening.at !== lastPlayedOpeningRollAt &&
      Date.now() - opening.at < 10_000
    ) {
      lastPlayedOpeningRollAt = opening.at;
      lastRollKeyRef.current = state.rollId;
      setDiceAnimKey((k) => k + 1);
      soundEngine.playDiceRoll();
      return;
    }
    if (state.rollId !== lastRollKeyRef.current) {
      lastRollKeyRef.current = state.rollId;
      setDiceAnimKey((k) => k + 1);
      soundEngine.playDiceRoll();
    }
  }, [state.rollId, state.openingRoll]);

  // Cancel any in-flight animation cleanly on unmount
  useEffect(() => {
    return () => {
      if (rafRef.current !== null) {
        cancelAnimationFrame(rafRef.current);
        rafRef.current = null;
      }
    };
  }, []);

  // Trigger smooth sliding checker animation + authentic wood sounds ONLY when boardSig actually changes
  // (Depend strictly on primitive strings so heartbeat polling with new array references NEVER freezes a ghost checker!)
  const boardSig = `${state.points.join(',')}|${state.bar.white}:${state.bar.black}|${state.borneOff.white}:${state.borneOff.black}|${state.lastMove?.from}-${state.lastMove?.to}-${state.lastMove?.color}`;
  useEffect(() => {
    if (!prevBoardSigRef.current) {
      prevBoardSigRef.current = boardSig;
      return;
    }
    if (prevBoardSigRef.current === boardSig) return;
    prevBoardSigRef.current = boardSig;

    // Cancel any prior flight immediately and clear ghost
    if (rafRef.current !== null) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    setFlyingAnim(null);

    if (latestStatusTextRef.current?.startsWith('تم التراجع')) {
      soundEngine.playCheckerPick();
      return;
    }

    const lm = latestLastMoveRef.current;
    if (!lm) return;

    if (lm.hit) {
      soundEngine.playCapture();
    } else if (lm.to === 'off') {
      soundEngine.playBearOff();
    } else {
      soundEngine.playCheckerMove();
    }

    const pts = latestPointsRef.current;
    const fromPt = (() => {
      if (lm.from === 'bar') return getBarCenter(lm.color, myColor, 0);
      const layout = getPointLayout(lm.from, myColor);
      const afterCount = Math.abs(pts[lm.from]);
      const prevCount = afterCount + 1;
      return getCheckerCenterOnPoint(layout, Math.min(afterCount, 4), prevCount);
    })();
    const toPt = (() => {
      if (lm.to === 'off') return getTrayCenter(lm.color, myColor);
      const layout = getPointLayout(lm.to, myColor);
      const count = Math.max(1, Math.abs(pts[lm.to]));
      return getCheckerCenterOnPoint(layout, Math.min(count - 1, 4), count);
    })();

    const id = ++animIdRef.current;
    if (lm.hit && typeof lm.to === 'number') {
      setHitFlash({ x: toPt.x, y: toPt.y, key: id });
    }

    const start = performance.now();
    const duration = 220;

    const step = (now: number) => {
      if (animIdRef.current !== id) return;
      const t = Math.min(1, (now - start) / duration);
      const eased = 1 - Math.pow(1 - t, 3);
      if (t >= 1) {
        rafRef.current = null;
        setFlyingAnim(null);
        return;
      }
      setFlyingAnim({
        id,
        color: lm.color,
        fromX: fromPt.x,
        fromY: fromPt.y,
        toX: toPt.x,
        toY: toPt.y,
        progress: eased,
      });
      rafRef.current = requestAnimationFrame(step);
    };
    rafRef.current = requestAnimationFrame(step);
  }, [boardSig, myColor]);

  // Clear selection cleanly when no longer valid
  useEffect(() => {
    if (!isMyTurn || state.needsRoll || state.validMoves.length === 0 || disabled) {
      setSelectedFrom(null);
      setDragPos(null);
      dragStateRef.current = null;
      return;
    }
    if (selectedFrom !== null && !state.validMoves.some((mv) => mv.from === selectedFrom)) {
      setSelectedFrom(null);
    }
  }, [isMyTurn, state.needsRoll, state.validMoves, selectedFrom, disabled]);

  const activeTurn = isMyTurn && !state.needsRoll && !disabled;

  const validOrigins = useMemo(() => {
    const s = new Set<number | 'bar'>();
    if (activeTurn) {
      for (const mv of state.validMoves) s.add(mv.from);
    }
    return s;
  }, [activeTurn, state.validMoves]);

  const activeSource = dragPos ? dragPos.from : selectedFrom;

  const targetsByPoint = useMemo(() => {
    const map = new Map<number | 'off', number>();
    if (!activeTurn || activeSource === null) return map;
    for (const mv of state.validMoves) {
      if (mv.from === activeSource) {
        const existing = map.get(mv.to);
        if (existing === undefined || mv.die < existing) {
          map.set(mv.to, mv.die);
        }
      }
    }
    return map;
  }, [activeTurn, activeSource, state.validMoves]);

  const layouts = useMemo(
    () => Array.from({ length: 24 }, (_, idx) => getPointLayout(idx, myColor)),
    [myColor]
  );

  // Convert client pointer event into SVG logical coordinates using getScreenCTM()
  // Works accurately under CSS rotate(90deg) in portrait phones!
  const clientToSvg = useCallback((clientX: number, clientY: number) => {
    const svg = svgRef.current;
    if (!svg) return null;
    const ctm = svg.getScreenCTM();
    if (!ctm) return null;
    const pt = svg.createSVGPoint();
    pt.x = clientX;
    pt.y = clientY;
    const local = pt.matrixTransform(ctm.inverse());
    return { x: local.x, y: local.y };
  }, []);

  const findSlotAt = useCallback(
    (vx: number, vy: number): number | 'bar' | 'off' | null => {
      if (vx < 0 || vx > VB_W || vy < 0 || vy > VB_H) return null;
      if (vx >= RIGHT_END + 8 && vx <= VB_W - 4) return 'off';
      if (vx >= BAR_X - 8 && vx <= RIGHT_X + 8) return 'bar';
      const isTop = vy <= MID_Y;
      if (vx >= LEFT_X - 8 && vx < BAR_X) {
        const col = Math.max(0, Math.min(5, Math.floor((vx - LEFT_X) / COL_W)));
        const d = isTop ? 11 - col : 12 + col;
        return myColor === 'black' ? 23 - d : d;
      }
      if (vx > RIGHT_X && vx <= RIGHT_END + 8) {
        const col = Math.max(0, Math.min(5, Math.floor((vx - RIGHT_X) / COL_W)));
        const d = isTop ? 5 - col : 18 + col;
        return myColor === 'black' ? 23 - d : d;
      }
      return null;
    },
    [myColor]
  );

  const handlePointerDown = (ev: React.PointerEvent<SVGSVGElement>) => {
    if (disabled) return;
    const pt = clientToSvg(ev.clientX, ev.clientY);
    if (!pt) return;

    if (isMyTurn && state.needsRoll && onRoll) {
      if (pt.y > MID_Y - 196 && pt.y < MID_Y + 196 && pt.x > LEFT_X && pt.x < RIGHT_END) {
        onRoll();
      }
      return;
    }

    if (!activeTurn) return;
    const slot = findSlotAt(pt.x, pt.y);
    if (slot === null) {
      setSelectedFrom(null);
      return;
    }

    if (
      selectedFrom !== null &&
      slot !== 'bar' &&
      state.validMoves.some((mv) => mv.from === selectedFrom && mv.to === slot)
    ) {
      lastTapRef.current = null;
      onMove(selectedFrom, slot);
      setSelectedFrom(null);
      return;
    }

    if (slot !== 'off' && validOrigins.has(slot)) {
      ev.currentTarget.setPointerCapture(ev.pointerId);
      dragStateRef.current = { from: slot, startX: pt.x, startY: pt.y, moved: false };
      if (selectedFrom !== slot) {
        soundEngine.playCheckerPick();
      }
      return;
    }

    lastTapRef.current = null;
    if (selectedFrom !== null) {
      soundEngine.playInvalid();
    }
    setSelectedFrom(null);
  };

  const handlePointerMove = (ev: React.PointerEvent<SVGSVGElement>) => {
    const pt = clientToSvg(ev.clientX, ev.clientY);
    if (!pt) return;

    const drag = dragStateRef.current;
    if (drag) {
      const dist = Math.hypot(pt.x - drag.startX, pt.y - drag.startY);
      if (dist > 18 || drag.moved) {
        drag.moved = true;
        setDragPos({ from: drag.from, x: pt.x, y: pt.y });
        setSelectedFrom(drag.from);
        setHoverSlot(findSlotAt(pt.x, pt.y));
      }
      return;
    }

    if (activeTurn) {
      setHoverSlot(findSlotAt(pt.x, pt.y));
    } else if (hoverSlot !== null) {
      setHoverSlot(null);
    }
  };

  const handlePointerUp = (ev: React.PointerEvent<SVGSVGElement>) => {
    const drag = dragStateRef.current;
    dragStateRef.current = null;
    if (!drag) return;

    const pt = clientToSvg(ev.clientX, ev.clientY);
    const dropSlot = pt ? findSlotAt(pt.x, pt.y) : null;

    if (drag.moved) {
      lastTapRef.current = null;
      setDragPos(null);
      if (
        dropSlot !== null &&
        dropSlot !== 'bar' &&
        state.validMoves.some((mv) => mv.from === drag.from && mv.to === dropSlot)
      ) {
        onMove(drag.from, dropSlot);
        setSelectedFrom(null);
        return;
      }
      setSelectedFrom(drag.from);
      return;
    }

    // Short tap: double-tap OR second tap on selected checker plays FARTHEST valid step (preferring bear-off on tie)
    const now = performance.now();
    const isDoubleTap =
      lastTapRef.current?.slot === drag.from && now - lastTapRef.current.at <= 420;
    if (selectedFrom === drag.from || isDoubleTap) {
      const fromMoves = state.validMoves.filter((mv) => mv.from === drag.from);
      if (fromMoves.length > 0) {
        const best = fromMoves.reduce((acc, mv) => {
          if (mv.die > acc.die) return mv;
          if (mv.die === acc.die && mv.to === 'off' && acc.to !== 'off') return mv;
          return acc;
        }, fromMoves[0]);
        lastTapRef.current = null;
        onMove(best.from, best.to);
        setSelectedFrom(null);
        return;
      }
    }

    lastTapRef.current = { slot: drag.from, at: now };
    setSelectedFrom(drag.from);
  };

  const diceUsageFlags = useMemo(() => {
    if (!state.dice) return [];
    const rem = [...state.remainingDice];
    return state.dice.map((d) => {
      const idx = rem.indexOf(d);
      if (idx >= 0) {
        rem.splice(idx, 1);
        return { value: d, used: false };
      }
      return { value: d, used: true };
    });
  }, [state.dice, state.remainingDice]);

  // Compute coordinates for Smart Hint arrow
  const hintCoords = useMemo(() => {
    if (!hint || !activeTurn) return null;
    const fromPos = (() => {
      if (hint.from === 'bar') return getBarCenter(myColor, myColor, Math.max(0, state.bar[myColor] - 1));
      const layout = layouts[hint.from];
      const count = Math.abs(state.points[hint.from]);
      return getCheckerCenterOnPoint(layout, Math.max(0, count - 1), Math.max(1, count));
    })();
    const toPos = (() => {
      if (hint.to === 'off') return getTrayCenter(myColor, myColor);
      const layout = layouts[hint.to];
      const count = Math.abs(state.points[hint.to]);
      return getCheckerCenterOnPoint(layout, Math.min(count, 4), Math.max(1, count + 1));
    })();
    const midX = (fromPos.x + toPos.x) / 2;
    const midY = (fromPos.y + toPos.y) / 2;
    const dist = Math.hypot(toPos.x - fromPos.x, toPos.y - fromPos.y);
    const curveLift = Math.min(130, dist * 0.24 + 28);
    const ctrlY = midY < MID_Y ? midY + curveLift : midY - curveLift;
    return { fromPos, toPos, midX, ctrlY };
  }, [hint, activeTurn, layouts, myColor, state.points, state.bar]);

  const oppColor: BgColor = myColor === 'white' ? 'black' : 'white';
  const myTrayY = BOT_Y - 22;
  const oppTrayY = TOP_Y + 22;

  // Hide the destination checker briefly ONLY while its flying checker is mid-flight to avoid a temporary duplicate
  const flyingDestPoint =
    flyingAnim && state.lastMove && typeof state.lastMove.to === 'number'
      ? state.lastMove.to
      : null;

  return (
    <div
      className={`relative w-full h-full flex items-center justify-center select-none ${
        isFullscreen ? 'min-h-0' : 'min-h-[260px] sm:min-h-[420px]'
      }`}
    >
      <svg
        ref={svgRef}
        viewBox={`0 0 ${VB_W} ${VB_H}`}
        shapeRendering="geometricPrecision"
        textRendering="geometricPrecision"
        className={`block w-full h-full max-w-full max-h-full touch-none rounded-xl shadow-[0_22px_58px_rgba(0,0,0,0.72)] ${
          activeTurn
            ? 'cursor-pointer'
            : isMyTurn && state.needsRoll
              ? 'cursor-pointer'
              : 'cursor-default'
        }`}
        preserveAspectRatio="xMidYMid meet"
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={() => {
          dragStateRef.current = null;
          setDragPos(null);
        }}
        onPointerLeave={() => {
          if (!dragStateRef.current) setHoverSlot(null);
        }}
        role="img"
        aria-label="لوحة طاولة الزهر التفاعلية عالية الدقة"
      >
        <defs>
          <linearGradient id="bgFieldFallback" x1="0" y1="0" x2="1" y2="1">
            <stop offset="0%" stopColor="#c4472c" />
            <stop offset="50%" stopColor="#d9573a" />
            <stop offset="100%" stopColor="#b03a22" />
          </linearGradient>

          {/* Inlaid Full HD wooden triangle gradients */}
          <linearGradient id="bgTriIvoryTop" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#fff8e7" />
            <stop offset="65%" stopColor="#f2e1bc" />
            <stop offset="100%" stopColor="#d8b989" />
          </linearGradient>
          <linearGradient id="bgTriIvoryBot" x1="0" y1="1" x2="0" y2="0">
            <stop offset="0%" stopColor="#fff8e7" />
            <stop offset="65%" stopColor="#f2e1bc" />
            <stop offset="100%" stopColor="#d8b989" />
          </linearGradient>
          <linearGradient id="bgTriTanTop" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#f2cd9e" />
            <stop offset="65%" stopColor="#ddad76" />
            <stop offset="100%" stopColor="#bd824b" />
          </linearGradient>
          <linearGradient id="bgTriTanBot" x1="0" y1="1" x2="0" y2="0">
            <stop offset="0%" stopColor="#f2cd9e" />
            <stop offset="65%" stopColor="#ddad76" />
            <stop offset="100%" stopColor="#bd824b" />
          </linearGradient>

          {/* Cream maple carved checker (White) */}
          <radialGradient id="bgCheckerWhite" cx="34%" cy="28%" r="74%">
            <stop offset="0%" stopColor="#fff7e2" />
            <stop offset="55%" stopColor="#e4be84" />
            <stop offset="100%" stopColor="#b28247" />
          </radialGradient>
          <radialGradient id="bgCheckerWhiteInner" cx="62%" cy="68%" r="78%">
            <stop offset="0%" stopColor="#f9e5c2" />
            <stop offset="65%" stopColor="#dab076" />
            <stop offset="100%" stopColor="#ad7d45" />
          </radialGradient>

          {/* Dark walnut carved checker (Black) */}
          <radialGradient id="bgCheckerBlack" cx="34%" cy="28%" r="74%">
            <stop offset="0%" stopColor="#935734" />
            <stop offset="55%" stopColor="#5c3019" />
            <stop offset="100%" stopColor="#311508" />
          </radialGradient>
          <radialGradient id="bgCheckerBlackInner" cx="62%" cy="68%" r="78%">
            <stop offset="0%" stopColor="#7a4426" />
            <stop offset="65%" stopColor="#4c2512" />
            <stop offset="100%" stopColor="#260f05" />
          </radialGradient>

          {/* Recessed ambient occlusion inner shadows */}
          <linearGradient id="bgInnerAoTop" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="rgba(22, 6, 2, 0.58)" />
            <stop offset="100%" stopColor="rgba(22, 6, 2, 0)" />
          </linearGradient>
          <linearGradient id="bgInnerAoBot" x1="0" y1="1" x2="0" y2="0">
            <stop offset="0%" stopColor="rgba(22, 6, 2, 0.58)" />
            <stop offset="100%" stopColor="rgba(22, 6, 2, 0)" />
          </linearGradient>

          {/* Active ivory die face & crisp muted stone used die face */}
          <linearGradient id="bgDieFace" x1="0" y1="0" x2="1" y2="1">
            <stop offset="0%" stopColor="#ffffff" />
            <stop offset="68%" stopColor="#f6f1e6" />
            <stop offset="100%" stopColor="#ddd6c6" />
          </linearGradient>
          <linearGradient id="bgDieFaceUsed" x1="0" y1="0" x2="1" y2="1">
            <stop offset="0%" stopColor="#dfd9ce" />
            <stop offset="100%" stopColor="#c2bab0" />
          </linearGradient>

          {/* Arrowhead for Smart Hint trajectory */}
          <marker
            id="bgHintArrowHead"
            markerWidth="10"
            markerHeight="10"
            refX="6"
            refY="5"
            orient="auto"
          >
            <path d="M 0 0 L 10 5 L 0 10 Z" fill="#facc15" />
          </marker>
        </defs>

        {/* Instant fallback mahogany wood cabinet */}
        <rect x={0} y={0} width={VB_W} height={VB_H} rx={22} fill="#4e190c" />
        <rect x={LEFT_X} y={TOP_Y} width={HALF_W} height={BOT_Y - TOP_Y} fill="url(#bgFieldFallback)" />
        <rect x={RIGHT_X} y={TOP_Y} width={HALF_W} height={BOT_Y - TOP_Y} fill="url(#bgFieldFallback)" />
        <rect x={BAR_X} y={0} width={BAR_W} height={VB_H} fill="#6b2513" />
        <rect x={TRAY_X} y={TOP_Y} width={TRAY_W} height={BOT_Y - TOP_Y} fill="#331008" />

        {/* Full HD reconstructed wooden board texture from IMG_2150_80a74707.png */}
        {boardTexUrl && (
          <image
            href={boardTexUrl}
            x={0}
            y={0}
            width={VB_W}
            height={VB_H}
            preserveAspectRatio="none"
          />
        )}

        {/* 24 Crisp Full HD Inlaid Wooden Triangles & engraved brass point numbers */}
        {layouts.map((l) => {
          const halfBase = COL_W * 0.455;
          const isLight = l.isTop ? l.visualCol % 2 === 0 : l.visualCol % 2 === 1;
          const fillId = isLight
            ? l.isTop
              ? 'url(#bgTriIvoryTop)'
              : 'url(#bgTriIvoryBot)'
            : l.isTop
              ? 'url(#bgTriTanTop)'
              : 'url(#bgTriTanBot)';
          const pts = `${l.cx - halfBase},${l.baseY} ${l.cx + halfBase},${l.baseY} ${l.cx},${l.tipY}`;
          const isLastFrom = state.lastMove?.from === l.idx;
          const isLastTo = state.lastMove?.to === l.idx;
          const isHintTo = activeTurn && hint?.to === l.idx;
          const isTarget = targetsByPoint.has(l.idx);
          const isHovered = hoverSlot === l.idx;
          const pointNum = myColor === 'white' ? 24 - l.idx : l.idx + 1;

          return (
            <g key={l.idx}>
              <polygon
                points={pts}
                fill={fillId}
                stroke="rgba(68, 22, 8, 0.38)"
                strokeWidth={2}
              />
              {/* Engraved point number on mahogany rail */}
              <text
                x={l.cx}
                y={l.isTop ? TOP_Y - 18 : BOT_Y + 34}
                textAnchor="middle"
                fontSize={20}
                fontWeight={800}
                fontFamily="IBM Plex Mono, monospace"
                fill="rgba(250, 218, 170, 0.68)"
                className="pointer-events-none"
              >
                {pointNum}
              </text>
              {/* Last move subtle warm highlight */}
              {(isLastFrom || isLastTo) && (
                <polygon
                  points={pts}
                  fill={isLastTo ? 'rgba(251, 191, 36, 0.24)' : 'rgba(255, 255, 255, 0.14)'}
                  stroke={isLastTo ? 'rgba(251, 191, 36, 0.7)' : 'none'}
                  strokeWidth={3.5}
                />
              )}
              {/* Smart Hint target highlight */}
              {isHintTo && (
                <polygon
                  points={pts}
                  fill="rgba(250, 204, 21, 0.32)"
                  stroke="#facc15"
                  strokeWidth={5}
                />
              )}
              {/* Legal destination glow */}
              {isTarget && (
                <polygon
                  points={pts}
                  fill={isHovered ? 'rgba(52, 211, 153, 0.56)' : 'rgba(52, 211, 153, 0.32)'}
                  stroke="#34d399"
                  strokeWidth={isHovered ? 6 : 4}
                />
              )}
            </g>
          );
        })}

        {/* Recessed ambient occlusion shadows along top & bottom rails */}
        <rect x={LEFT_X} y={TOP_Y} width={HALF_W} height={32} fill="url(#bgInnerAoTop)" className="pointer-events-none" />
        <rect x={RIGHT_X} y={TOP_Y} width={HALF_W} height={32} fill="url(#bgInnerAoTop)" className="pointer-events-none" />
        <rect x={LEFT_X} y={BOT_Y - 32} width={HALF_W} height={32} fill="url(#bgInnerAoBot)" className="pointer-events-none" />
        <rect x={RIGHT_X} y={BOT_Y - 32} width={HALF_W} height={32} fill="url(#bgInnerAoBot)" className="pointer-events-none" />

        {/* Bear-off Tray Glow */}
        {(targetsByPoint.has('off') || (activeTurn && hint?.to === 'off')) && (
          <rect
            x={TRAY_X + 4}
            y={MID_Y + 22}
            width={TRAY_W - 8}
            height={BOT_Y - MID_Y - 26}
            rx={14}
            fill={
              hoverSlot === 'off'
                ? 'rgba(52, 211, 153, 0.48)'
                : activeTurn && hint?.to === 'off'
                  ? 'rgba(250, 204, 21, 0.32)'
                  : 'rgba(52, 211, 153, 0.24)'
            }
            stroke={activeTurn && hint?.to === 'off' ? '#facc15' : '#34d399'}
            strokeWidth={5.5}
            className="animate-bg-pulse"
          />
        )}

        {/* Borne-off edge-on wooden checkers in the right tray */}
        {Array.from({ length: state.borneOff[myColor] }).map((_, k) => {
          const isWhite = myColor === 'white';
          const ry = myTrayY - k * 25.5;
          return (
            <rect
              key={`off-me-${k}`}
              x={TRAY_X + 13}
              y={ry - 18}
              width={TRAY_W - 26}
              height={19.5}
              rx={7}
              fill={isWhite ? '#edd2a3' : '#6c3b20'}
              stroke={isWhite ? '#a87d48' : '#2b1307'}
              strokeWidth={2.2}
            />
          );
        })}
        {Array.from({ length: state.borneOff[oppColor] }).map((_, k) => {
          const isWhite = oppColor === 'white';
          const ry = oppTrayY + k * 25.5;
          return (
            <rect
              key={`off-opp-${k}`}
              x={TRAY_X + 13}
              y={ry}
              width={TRAY_W - 26}
              height={19.5}
              rx={7}
              fill={isWhite ? '#edd2a3' : '#6c3b20'}
              stroke={isWhite ? '#a87d48' : '#2b1307'}
              strokeWidth={2.2}
            />
          );
        })}

        {/* Bear-off target badge */}
        {targetsByPoint.has('off') && (
          <g transform={`translate(${TRAY_CX}, ${MID_Y + 266})`}>
            <rect x={-46} y={-26} width={92} height={52} rx={14} fill="#059669" />
            <text x={0} y={9} textAnchor="middle" fontSize={22} fontWeight={900} fill="#ffffff">
              إخراج
            </text>
          </g>
        )}

        {/* Legal Destination Landing Rings + Die Value Badges */}
        {Array.from(targetsByPoint.entries()).map(([target, dieVal]) => {
          if (target === 'off') return null;
          const layout = layouts[target];
          const count = Math.abs(state.points[target]);
          const pos = getCheckerCenterOnPoint(layout, Math.min(count, 4), Math.max(count + 1, 1));
          const hovered = hoverSlot === target;
          return (
            <g key={`target-${target}`} transform={`translate(${pos.x}, ${pos.y})`}>
              <circle
                cx={0}
                cy={0}
                r={CHECKER_R - 4}
                fill={hovered ? 'rgba(16, 185, 129, 0.48)' : 'rgba(16, 185, 129, 0.25)'}
                stroke="#34d399"
                strokeWidth={hovered ? 7 : 5}
                strokeDasharray="14 9"
              />
              <rect x={-28} y={-19} width={56} height={38} rx={12} fill="#065f46" />
              <text
                x={0}
                y={9}
                textAnchor="middle"
                fontSize={23}
                fontWeight={900}
                fontFamily="IBM Plex Mono, monospace"
                fill="#ecfdf5"
              >
                +{dieVal}
              </text>
            </g>
          );
        })}

        {/* Checkers on all 24 points */}
        {layouts.map((l) => {
          const raw = state.points[l.idx];
          const count = Math.abs(raw);
          if (count === 0) return null;
          const color: BgColor = raw > 0 ? 'white' : 'black';
          const canPick = validOrigins.has(l.idx);
          const isSelected = activeSource === l.idx;
          const isDraggedTop = dragPos?.from === l.idx;
          const isHintOrigin = activeTurn && hint?.from === l.idx;

          return (
            <g key={`stack-${l.idx}`}>
              {Array.from({ length: count }).map((_, k) => {
                const isTop = k === count - 1;
                if (isTop && flyingDestPoint === l.idx) return null;
                const pos = getCheckerCenterOnPoint(l, k, count);
                return (
                  <WoodenChecker
                    key={k}
                    x={pos.x}
                    y={pos.y}
                    color={color}
                    selected={isTop && isSelected}
                    canPick={isTop && canPick}
                    hintOrigin={isTop && isHintOrigin}
                    countBadge={isTop ? count : undefined}
                    opacity={isTop && isDraggedTop ? 0.35 : 1}
                  />
                );
              })}
            </g>
          );
        })}

        {/* Bar Checkers (center mahogany divider) */}
        {Array.from({ length: state.bar.white }).map((_, k) => {
          const isTop = k === state.bar.white - 1;
          const pos = getBarCenter('white', myColor, k);
          return (
            <WoodenChecker
              key={`bar-w-${k}`}
              x={pos.x}
              y={pos.y}
              r={CHECKER_R - 7}
              color="white"
              selected={isTop && myColor === 'white' && activeSource === 'bar'}
              canPick={isTop && myColor === 'white' && validOrigins.has('bar')}
              hintOrigin={isTop && activeTurn && myColor === 'white' && hint?.from === 'bar'}
              countBadge={isTop && state.bar.white > 1 ? state.bar.white : undefined}
              opacity={isTop && myColor === 'white' && dragPos?.from === 'bar' ? 0.35 : 1}
            />
          );
        })}
        {Array.from({ length: state.bar.black }).map((_, k) => {
          const isTop = k === state.bar.black - 1;
          const pos = getBarCenter('black', myColor, k);
          return (
            <WoodenChecker
              key={`bar-b-${k}`}
              x={pos.x}
              y={pos.y}
              r={CHECKER_R - 7}
              color="black"
              selected={isTop && myColor === 'black' && activeSource === 'bar'}
              canPick={isTop && myColor === 'black' && validOrigins.has('bar')}
              hintOrigin={isTop && activeTurn && myColor === 'black' && hint?.from === 'bar'}
              countBadge={isTop && state.bar.black > 1 ? state.bar.black : undefined}
              opacity={isTop && myColor === 'black' && dragPos?.from === 'bar' ? 0.35 : 1}
            />
          );
        })}

        {/* Split Opening Roll Dice OR Normal Side-by-Side Dice */}
        {state.openingRoll?.active ? (() => {
          const opening = state.openingRoll;
          const myDie = myColor === 'white' ? opening.white : opening.black;
          const oppDie = myColor === 'white' ? opening.black : opening.white;
          const myUsed = !state.remainingDice.includes(myDie);
          const oppUsed = !state.remainingDice.includes(oppDie);
          const iWon = opening.winner === myColor;
          return (
            <g>
              {/* Opponent die on LEFT field */}
              <g>
                {!iWon && (
                  <circle
                    cx={456}
                    cy={MID_Y - 10}
                    r={86}
                    fill="rgba(251, 191, 36, 0.16)"
                    stroke="rgba(251, 191, 36, 0.85)"
                    strokeWidth={4.5}
                  />
                )}
                <BoardDie
                  x={456}
                  y={MID_Y - 10}
                  size={122}
                  value={oppDie}
                  used={oppUsed}
                  angle={-9}
                  rollingKey={diceAnimKey}
                />
                <g transform={`translate(456, ${MID_Y + 104})`}>
                  <rect
                    x={-98}
                    y={-23}
                    width={196}
                    height={46}
                    rx={23}
                    fill={!iWon ? 'rgba(180, 83, 9, 0.94)' : 'rgba(12, 5, 2, 0.78)'}
                    stroke={!iWon ? '#fde68a' : 'rgba(255, 255, 255, 0.22)'}
                    strokeWidth={2.5}
                  />
                  <text
                    x={0}
                    y={9}
                    textAnchor="middle"
                    fontSize={22}
                    fontWeight={900}
                    fill={!iWon ? '#fef3c7' : '#e2e8f0'}
                  >
                    {!iWon ? 'الخصم · يبدأ' : 'الخصم'}
                  </text>
                </g>
              </g>

              {/* My die on RIGHT field */}
              <g>
                {iWon && (
                  <circle
                    cx={1344}
                    cy={MID_Y - 10}
                    r={86}
                    fill="rgba(251, 191, 36, 0.18)"
                    stroke="rgba(251, 191, 36, 0.9)"
                    strokeWidth={4.5}
                  />
                )}
                <BoardDie
                  x={1344}
                  y={MID_Y - 10}
                  size={122}
                  value={myDie}
                  used={myUsed}
                  angle={9}
                  rollingKey={diceAnimKey}
                />
                <g transform={`translate(1344, ${MID_Y + 104})`}>
                  <rect
                    x={-98}
                    y={-23}
                    width={196}
                    height={46}
                    rx={23}
                    fill={iWon ? 'rgba(5, 150, 105, 0.94)' : 'rgba(12, 5, 2, 0.78)'}
                    stroke={iWon ? '#a7f3d0' : 'rgba(255, 255, 255, 0.22)'}
                    strokeWidth={2.5}
                  />
                  <text
                    x={0}
                    y={9}
                    textAnchor="middle"
                    fontSize={22}
                    fontWeight={900}
                    fill={iWon ? '#ecfdf5' : '#e2e8f0'}
                  >
                    {iWon ? 'أنت · تبدأ' : 'أنت'}
                  </text>
                </g>
              </g>

              {opening.rerolls > 0 && (
                <g transform={`translate(${BAR_CX}, ${MID_Y})`}>
                  <rect
                    x={-88}
                    y={-23}
                    width={176}
                    height={46}
                    rx={23}
                    fill="rgba(15, 23, 42, 0.9)"
                    stroke="rgba(251, 191, 36, 0.62)"
                    strokeWidth={2.2}
                  />
                  <text
                    x={0}
                    y={8}
                    textAnchor="middle"
                    fontSize={19}
                    fontWeight={800}
                    fill="#fde68a"
                  >
                    أُعيدت للتعادل
                  </text>
                </g>
              )}
            </g>
          );
        })() : state.dice && (
          <g>
            <BoardDie
              x={isMyTurn ? 1262 : 374}
              y={MID_Y - 18}
              size={114}
              value={state.dice[0]}
              used={diceUsageFlags[0]?.used ?? false}
              angle={-8}
              rollingKey={diceAnimKey}
            />
            <BoardDie
              x={isMyTurn ? 1426 : 538}
              y={MID_Y + 24}
              size={114}
              value={state.dice[1]}
              used={diceUsageFlags[1]?.used ?? false}
              angle={11}
              rollingKey={diceAnimKey}
            />
            {state.dice[0] === state.dice[1] && state.remainingDice.length > 0 && (
              <g transform={`translate(${isMyTurn ? 1344 : 456}, ${MID_Y + 114})`}>
                <rect
                  x={-64}
                  y={-22}
                  width={128}
                  height={44}
                  rx={22}
                  fill="rgba(12, 5, 2, 0.8)"
                  stroke="#fbbf24"
                  strokeWidth={2.4}
                />
                <text
                  x={0}
                  y={9}
                  textAnchor="middle"
                  fontSize={22}
                  fontWeight={900}
                  fontFamily="IBM Plex Mono, monospace"
                  fill="#fde68a"
                >
                  دبل ×{state.remainingDice.length}
                </text>
              </g>
            )}
          </g>
        )}

        {/* Interactive Roll Prompt on the right wood bed */}
        {isMyTurn && state.needsRoll && !disabled && onRoll && (
          <g transform={`translate(${1344}, ${MID_Y})`} className="cursor-pointer">
            <rect
              x={-158}
              y={-58}
              width={316}
              height={116}
              rx={28}
              fill="rgba(234, 88, 12, 0.96)"
              stroke="#fde68a"
              strokeWidth={4.5}
              className="animate-bg-pulse"
            />
            <text
              x={0}
              y={14}
              textAnchor="middle"
              fontSize={38}
              fontWeight={900}
              fill="#ffffff"
            >
              🎲 ارمِ النرد
            </text>
          </g>
        )}

        {/* Smart Hint Golden Trajectory Arrow */}
        {hintCoords && hint && (
          <g className="pointer-events-none">
            <path
              d={`M ${hintCoords.fromPos.x} ${hintCoords.fromPos.y} Q ${hintCoords.midX} ${hintCoords.ctrlY} ${hintCoords.toPos.x} ${hintCoords.toPos.y}`}
              fill="none"
              stroke="rgba(15, 23, 42, 0.65)"
              strokeWidth={14}
              strokeLinecap="round"
            />
            <path
              d={`M ${hintCoords.fromPos.x} ${hintCoords.fromPos.y} Q ${hintCoords.midX} ${hintCoords.ctrlY} ${hintCoords.toPos.x} ${hintCoords.toPos.y}`}
              fill="none"
              stroke="#facc15"
              strokeWidth={8}
              strokeDasharray="20 12"
              strokeLinecap="round"
              markerEnd="url(#bgHintArrowHead)"
            />
            <circle
              cx={hintCoords.toPos.x}
              cy={hintCoords.toPos.y}
              r={CHECKER_R * 0.72}
              fill="rgba(250, 204, 21, 0.25)"
              stroke="#facc15"
              strokeWidth={5}
            />
          </g>
        )}

        {/* Hit burst impact ring */}
        {hitFlash && (
          <circle
            key={`hit-${hitFlash.key}`}
            cx={hitFlash.x}
            cy={hitFlash.y}
            r={CHECKER_R + 12}
            fill="none"
            stroke="#fbbf24"
            strokeWidth={10}
            className="animate-bg-hit pointer-events-none"
          />
        )}

        {/* Bug-free flying arc checker animation with detached shadow */}
        {flyingAnim && (() => {
          const t = flyingAnim.progress;
          const x = flyingAnim.fromX + (flyingAnim.toX - flyingAnim.fromX) * t;
          const groundY = flyingAnim.fromY + (flyingAnim.toY - flyingAnim.fromY) * t;
          const arcLift = Math.sin(t * Math.PI) * 76;
          const scale = 1 + Math.sin(t * Math.PI) * 0.16;
          return (
            <g className="pointer-events-none">
              <ellipse
                cx={x + 11}
                cy={groundY + 21}
                rx={CHECKER_R * (0.95 + Math.sin(t * Math.PI) * 0.18)}
                ry={CHECKER_R * (0.85 + Math.sin(t * Math.PI) * 0.12)}
                fill={`rgba(14, 3, 1, ${0.38 - Math.sin(t * Math.PI) * 0.14})`}
              />
              <g transform={`translate(${x}, ${groundY - arcLift}) scale(${scale})`}>
                <WoodenChecker x={0} y={0} color={flyingAnim.color} noTransition />
              </g>
            </g>
          );
        })()}

        {/* Active dragged checker ghost following finger/cursor smoothly */}
        {dragPos && (
          <g className="pointer-events-none">
            <WoodenChecker
              x={dragPos.x}
              y={dragPos.y - 22}
              color={myColor}
              selected
              noTransition
            />
          </g>
        )}
      </svg>
    </div>
  );
}
