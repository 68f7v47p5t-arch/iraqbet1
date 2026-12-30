import { useEffect, useRef } from 'react';
import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import type { PlayingCard } from '../../types';
import { isRedSuit } from '../../lib/cards';

export type BlackjackOutcome = 'none' | 'win' | 'blackjack' | 'lose' | 'push';

interface Blackjack3DStageProps {
  roundId: number;
  dealerHand: PlayingCard[];
  playerHand: PlayingCard[];
  revealDealerHole: boolean;
  activeBet: number;
  outcome: BlackjackOutcome;
}

const CARD_W = 0.94;
const CARD_H = 1.32;
const CARD_THICK = 0.02;
const SHOE_POS = new THREE.Vector3(-2.65, 0.36, -1.65);

function roundRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.lineTo(x + w - r, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + r);
  ctx.lineTo(x + w, y + h - r);
  ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
  ctx.lineTo(x + r, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - r);
  ctx.lineTo(x, y + r);
  ctx.quadraticCurveTo(x, y, x + r, y);
  ctx.closePath();
}

function createTableFeltTexture(maxAnisotropy: number): THREE.CanvasTexture {
  const w = 1024;
  const h = 768;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d')!;

  // Rich high-contrast royal emerald casino baize so white cards pop sharply
  const grad = ctx.createRadialGradient(w / 2, h * 0.48, 30, w / 2, h * 0.5, w * 0.62);
  grad.addColorStop(0, '#0b5442');
  grad.addColorStop(0.55, '#06362a');
  grad.addColorStop(1, '#031c16');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, w, h);

  // Woven baize micro-grain
  for (let i = 0; i < 8500; i++) {
    const x = Math.random() * w;
    const y = Math.random() * h;
    const a = Math.random() * 0.04;
    ctx.fillStyle = i % 2 === 0 ? `rgba(255,255,255,${a})` : `rgba(0,0,0,${a * 1.45})`;
    ctx.fillRect(x, y, 2 + Math.random() * 2.5, 1.5);
  }

  // Outer double gold perimeter frame
  ctx.strokeStyle = 'rgba(218, 178, 92, 0.48)';
  ctx.lineWidth = 4;
  roundRect(ctx, 42, 42, w - 84, h - 84, 54);
  ctx.stroke();

  ctx.strokeStyle = 'rgba(218, 178, 92, 0.22)';
  ctx.lineWidth = 2;
  roundRect(ctx, 56, 56, w - 112, h - 112, 46);
  ctx.stroke();

  // Classic casino sweeping gold arc dividing dealer & player zones
  ctx.strokeStyle = 'rgba(222, 184, 96, 0.42)';
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.ellipse(w / 2, h * 0.14, 420, 260, 0, Math.PI * 0.16, Math.PI * 0.84);
  ctx.stroke();

  ctx.strokeStyle = 'rgba(222, 184, 96, 0.22)';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.ellipse(w / 2, h * 0.14, 444, 282, 0, Math.PI * 0.18, Math.PI * 0.82);
  ctx.stroke();

  // Center subtle "21" & "3:2" classic casino table insignia
  ctx.save();
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = 'bold 42px Georgia, serif';
  ctx.fillStyle = 'rgba(232, 198, 114, 0.36)';
  ctx.fillText('BLACKJACK  •  3:2', w / 2, h * 0.36);

  ctx.font = 'bold 20px Georgia, serif';
  ctx.fillStyle = 'rgba(255, 255, 255, 0.2)';
  ctx.fillText('♠   ♥   ♦   ♣', w / 2, h * 0.425);
  ctx.restore();

  // Center betting circle ring
  const cx = w / 2;
  const cy = h * 0.55;
  ctx.strokeStyle = 'rgba(226, 188, 98, 0.6)';
  ctx.lineWidth = 4;
  ctx.beginPath();
  ctx.arc(cx, cy, 56, 0, Math.PI * 2);
  ctx.stroke();

  ctx.strokeStyle = 'rgba(226, 188, 98, 0.28)';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.arc(cx, cy, 66, 0, Math.PI * 2);
  ctx.stroke();

  ctx.font = 'bold 26px Georgia, serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = 'rgba(232, 198, 114, 0.42)';
  ctx.fillText('21', cx, cy);

  // Subtle player card placement arc below betting circle
  ctx.strokeStyle = 'rgba(222, 184, 96, 0.25)';
  ctx.lineWidth = 2;
  roundRect(ctx, w / 2 - 260, h * 0.66, 520, 178, 22);
  ctx.stroke();

  // Subtle dealer card placement frame above arc
  roundRect(ctx, w / 2 - 210, h * 0.1, 420, 148, 20);
  ctx.stroke();

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = maxAnisotropy;
  return tex;
}

function createLeatherTexture(maxAnisotropy: number): THREE.CanvasTexture {
  const s = 256;
  const canvas = document.createElement('canvas');
  canvas.width = s;
  canvas.height = s;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#181414';
  ctx.fillRect(0, 0, s, s);
  for (let i = 0; i < 1800; i++) {
    const x = Math.random() * s;
    const y = Math.random() * s;
    const r = 1 + Math.random() * 2.2;
    ctx.fillStyle = i % 2 === 0 ? 'rgba(255,255,255,0.035)' : 'rgba(0,0,0,0.22)';
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fill();
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(6, 2);
  tex.anisotropy = maxAnisotropy;
  return tex;
}

function createWoodTexture(maxAnisotropy: number): THREE.CanvasTexture {
  const w = 512;
  const h = 128;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#361b10';
  ctx.fillRect(0, 0, w, h);
  for (let y = 0; y < h; y++) {
    const v = Math.floor(26 + (Math.sin(y * 0.21) * 0.5 + 0.5) * 24 + (Math.random() - 0.5) * 8);
    ctx.fillStyle = `rgb(${v + 30}, ${Math.floor(v * 0.85)}, ${Math.floor(v * 0.48)})`;
    ctx.fillRect(0, y, w, 1.5);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = maxAnisotropy;
  return tex;
}

function createCardBackTexture(maxAnisotropy: number): THREE.CanvasTexture {
  const w = 512;
  const h = 720;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d')!;

  // Crisp bright white card edge
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, w, h);
  ctx.strokeStyle = 'rgba(15, 23, 42, 0.25)';
  ctx.lineWidth = 6;
  roundRect(ctx, 4, 4, w - 8, h - 8, 34);
  ctx.stroke();

  // Deep royal burgundy-crimson casino card back (high contrast against emerald felt)
  roundRect(ctx, 26, 26, w - 52, h - 52, 28);
  const bg = ctx.createLinearGradient(0, 0, w, h);
  bg.addColorStop(0, '#7c1028');
  bg.addColorStop(0.5, '#a01836');
  bg.addColorStop(1, '#4f0818');
  ctx.fillStyle = bg;
  ctx.fill();

  // Bright gold filigree double frame
  ctx.strokeStyle = '#f2c95f';
  ctx.lineWidth = 7;
  roundRect(ctx, 42, 42, w - 84, h - 84, 20);
  ctx.stroke();

  // Crisp diamond lattice
  ctx.save();
  roundRect(ctx, 56, 56, w - 112, h - 112, 16);
  ctx.clip();
  ctx.strokeStyle = 'rgba(242, 201, 95, 0.34)';
  ctx.lineWidth = 3;
  const step = 42;
  for (let x = -h; x < w + h; x += step) {
    ctx.beginPath();
    ctx.moveTo(x, 0);
    ctx.lineTo(x + h, h);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(x + h, 0);
    ctx.lineTo(x, h);
    ctx.stroke();
  }
  ctx.restore();

  // Center gold crest medallion
  ctx.save();
  ctx.translate(w / 2, h / 2);
  ctx.fillStyle = '#4c0716';
  ctx.strokeStyle = '#f2c95f';
  ctx.lineWidth = 8;
  ctx.beginPath();
  ctx.arc(0, 0, 86, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();

  ctx.fillStyle = '#f7d77d';
  ctx.font = 'bold 68px Georgia, serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('♠', 0, -2);
  ctx.restore();

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.anisotropy = maxAnisotropy;
  return tex;
}

function getCardPips(rank: string): [number, number, boolean][] {
  // [nx, ny, inverted]
  const L = 0.3;
  const R = 0.7;
  const C = 0.5;
  const T = 0.23;
  const M1 = 0.4;
  const M = 0.5;
  const M2 = 0.6;
  const B = 0.77;
  switch (rank) {
    case '2':
      return [
        [C, T, false],
        [C, B, true],
      ];
    case '3':
      return [
        [C, T, false],
        [C, M, false],
        [C, B, true],
      ];
    case '4':
      return [
        [L, T, false],
        [R, T, false],
        [L, B, true],
        [R, B, true],
      ];
    case '5':
      return [
        [L, T, false],
        [R, T, false],
        [C, M, false],
        [L, B, true],
        [R, B, true],
      ];
    case '6':
      return [
        [L, T, false],
        [R, T, false],
        [L, M, false],
        [R, M, false],
        [L, B, true],
        [R, B, true],
      ];
    case '7':
      return [
        [L, T, false],
        [R, T, false],
        [C, 0.365, false],
        [L, M, false],
        [R, M, false],
        [L, B, true],
        [R, B, true],
      ];
    case '8':
      return [
        [L, T, false],
        [R, T, false],
        [C, 0.36, false],
        [L, M, false],
        [R, M, false],
        [C, 0.64, true],
        [L, B, true],
        [R, B, true],
      ];
    case '9':
      return [
        [L, T, false],
        [R, T, false],
        [L, M1, false],
        [R, M1, false],
        [C, M, false],
        [L, M2, true],
        [R, M2, true],
        [L, B, true],
        [R, B, true],
      ];
    case '10':
      return [
        [L, T, false],
        [R, T, false],
        [C, 0.315, false],
        [L, M1, false],
        [R, M1, false],
        [L, M2, true],
        [R, M2, true],
        [C, 0.685, true],
        [L, B, true],
        [R, B, true],
      ];
    default:
      return [];
  }
}

function createCardFaceTexture(card: PlayingCard, maxAnisotropy: number): THREE.CanvasTexture {
  const w = 512;
  const h = 720;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d')!;

  const red = isRedSuit(card.suit);
  const ink = red ? '#cc0e2c' : '#090d16';

  // Pure crisp high-contrast white card stock (no muddy yellow haze)
  const stock = ctx.createLinearGradient(0, 0, w, h);
  stock.addColorStop(0, '#ffffff');
  stock.addColorStop(1, '#f4f6f9');
  ctx.fillStyle = stock;
  ctx.fillRect(0, 0, w, h);

  // Sharp outer card border so overlapping cards read crisply
  ctx.strokeStyle = 'rgba(15, 23, 42, 0.34)';
  ctx.lineWidth = 8;
  roundRect(ctx, 6, 6, w - 12, h - 12, 34);
  ctx.stroke();

  // Top-left corner index (large & ultra-readable)
  ctx.fillStyle = ink;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = card.rank === '10' ? 'bold 82px system-ui, Arial, sans-serif' : 'bold 94px system-ui, Arial, sans-serif';
  ctx.fillText(card.rank, 72, 82);
  ctx.font = 'bold 68px Georgia, serif';
  ctx.fillText(card.suit, 72, 160);

  // Bottom-right corner index (rotated 180 deg)
  ctx.save();
  ctx.translate(w - 72, h - 82);
  ctx.rotate(Math.PI);
  ctx.font = card.rank === '10' ? 'bold 82px system-ui, Arial, sans-serif' : 'bold 94px system-ui, Arial, sans-serif';
  ctx.fillText(card.rank, 0, 0);
  ctx.font = 'bold 68px Georgia, serif';
  ctx.fillText(card.suit, 0, 78);
  ctx.restore();

  // Center artwork
  if (card.rank === 'A') {
    ctx.strokeStyle = red ? 'rgba(204,14,44,0.28)' : 'rgba(202,158,48,0.65)';
    ctx.lineWidth = 8;
    ctx.beginPath();
    ctx.arc(w / 2, h / 2, 132, 0, Math.PI * 2);
    ctx.stroke();
    ctx.fillStyle = ink;
    ctx.font = 'bold 224px Georgia, serif';
    ctx.fillText(card.suit, w / 2, h / 2 + 8);
  } else if (['J', 'Q', 'K'].includes(card.rank)) {
    // High-contrast royal framed emblem
    ctx.fillStyle = red ? 'rgba(204, 14, 44, 0.08)' : 'rgba(9, 13, 22, 0.06)';
    ctx.strokeStyle = '#c89b2c';
    ctx.lineWidth = 8;
    roundRect(ctx, 118, 148, w - 236, h - 296, 28);
    ctx.fill();
    ctx.stroke();

    ctx.strokeStyle = ink;
    ctx.lineWidth = 4;
    roundRect(ctx, 134, 164, w - 268, h - 328, 20);
    ctx.stroke();

    ctx.fillStyle = '#b98916';
    ctx.font = 'bold 68px Georgia, serif';
    ctx.fillText(card.rank === 'K' ? '♛' : card.rank === 'Q' ? '♕' : '⚜', w / 2, 240);

    ctx.fillStyle = ink;
    ctx.font = 'bold 156px system-ui, Arial, sans-serif';
    ctx.fillText(card.rank, w / 2, h / 2 + 24);

    ctx.font = 'bold 82px Georgia, serif';
    ctx.fillText(card.suit, w / 2, h - 216);
  } else {
    const pips = getCardPips(card.rank);
    ctx.fillStyle = ink;
    ctx.font = 'bold 96px Georgia, serif';
    for (const [nx, ny, inv] of pips) {
      ctx.save();
      ctx.translate(nx * w, ny * h);
      if (inv) ctx.rotate(Math.PI);
      ctx.fillText(card.suit, 0, 0);
      ctx.restore();
    }
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.anisotropy = maxAnisotropy;
  return tex;
}

function createContactShadowTexture(): THREE.CanvasTexture {
  const s = 128;
  const canvas = document.createElement('canvas');
  canvas.width = s;
  canvas.height = s;
  const ctx = canvas.getContext('2d')!;
  const grad = ctx.createRadialGradient(s / 2, s / 2, 8, s / 2, s / 2, s / 2);
  grad.addColorStop(0, 'rgba(0,0,0,0.48)');
  grad.addColorStop(0.6, 'rgba(0,0,0,0.18)');
  grad.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, s, s);
  return new THREE.CanvasTexture(canvas);
}

function createChipTopTexture(colorHex: string, rimHex: string, maxAnisotropy: number): THREE.CanvasTexture {
  const s = 128;
  const canvas = document.createElement('canvas');
  canvas.width = s;
  canvas.height = s;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = colorHex;
  ctx.beginPath();
  ctx.arc(s / 2, s / 2, s / 2, 0, Math.PI * 2);
  ctx.fill();

  // 8 classic outer casino edge stripes
  ctx.strokeStyle = rimHex;
  ctx.lineWidth = 14;
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2;
    ctx.beginPath();
    ctx.arc(s / 2, s / 2, s / 2 - 7, a - 0.16, a + 0.16);
    ctx.stroke();
  }

  // Inner dashed inlay
  ctx.strokeStyle = 'rgba(255,255,255,0.65)';
  ctx.lineWidth = 2.5;
  ctx.beginPath();
  ctx.arc(s / 2, s / 2, 34, 0, Math.PI * 2);
  ctx.stroke();

  ctx.fillStyle = '#faf6ec';
  ctx.beginPath();
  ctx.arc(s / 2, s / 2, 26, 0, Math.PI * 2);
  ctx.fill();

  ctx.fillStyle = colorHex;
  ctx.font = 'bold 20px Georgia, serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('★', s / 2, s / 2 + 1);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = maxAnisotropy;
  return tex;
}

interface AnimatedCard {
  key: string;
  mesh: THREE.Mesh;
  shadow: THREE.Mesh;
  startPos: THREE.Vector3;
  targetPos: THREE.Vector3;
  startRotZ: number;
  targetRotZ: number;
  startYaw: number;
  targetYaw: number;
  progress: number;
  duration: number;
  liftPeak: number;
  delay: number;
  faceMat: THREE.MeshStandardMaterial;
}

export function Blackjack3DStage({
  roundId,
  dealerHand,
  playerHand,
  revealDealerHole,
  activeBet,
  outcome,
}: Blackjack3DStageProps) {
  const mountRef = useRef<HTMLDivElement | null>(null);
  const apiRef = useRef<{
    syncState: (
      roundId: number,
      dHand: PlayingCard[],
      pHand: PlayingCard[],
      revealHole: boolean,
      bet: number,
      outcome: BlackjackOutcome
    ) => void;
  } | null>(null);

  useEffect(() => {
    const container = mountRef.current;
    if (!container) return;

    const renderer = new THREE.WebGLRenderer({
      antialias: true,
      alpha: false,
      powerPreference: 'high-performance',
    });

    const gl = renderer.getContext();
    const dbg = gl.getExtension('WEBGL_debug_renderer_info');
    const glName = dbg ? String(gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL)) : '';
    const isSoftwareGl = /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(glName);

    const maxAnisotropy = Math.min(renderer.capabilities.getMaxAnisotropy(), isSoftwareGl ? 4 : 16);
    renderer.setPixelRatio(isSoftwareGl ? 1 : Math.min(window.devicePixelRatio || 1, 2));
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.02;
    renderer.shadowMap.enabled = !isSoftwareGl;
    renderer.shadowMap.type = THREE.PCFShadowMap;

    const initW = Math.max(container.clientWidth, 1);
    const initH = Math.max(container.clientHeight, 1);
    renderer.setSize(initW, initH, false);
    renderer.domElement.style.width = '100%';
    renderer.domElement.style.height = '100%';
    renderer.domElement.style.display = 'block';
    container.appendChild(renderer.domElement);

    const scene = new THREE.Scene();
    scene.background = new THREE.Color(0x061019);
    scene.fog = new THREE.FogExp2(0x061019, 0.02);

    // Studio reflection environment
    const pmrem = new THREE.PMREMGenerator(renderer);
    const roomEnv = new RoomEnvironment();
    const envTarget = pmrem.fromScene(roomEnv, 0.04);
    scene.environment = envTarget.texture;
    roomEnv.dispose();
    pmrem.dispose();

    const camera = new THREE.PerspectiveCamera(34, initW / initH, 0.1, 60);
    const baseCamPos = new THREE.Vector3(0, 4.95, 5.05);
    const baseLookAt = new THREE.Vector3(0, 0.05, 0.08);
    camera.position.copy(baseCamPos);
    camera.lookAt(baseLookAt);

    // Balanced soft casino lounge rig (zero harsh glare on white cards, rich detail on leather & wood)
    const hemi = new THREE.HemisphereLight(0xc2dcff, 0x1e4f3c, 1.08);
    scene.add(hemi);

    const keyLight = new THREE.DirectionalLight(0xfff5e4, 1.5);
    keyLight.position.set(3.6, 8.8, 5.2);
    keyLight.castShadow = !isSoftwareGl;
    if (!isSoftwareGl) {
      keyLight.shadow.mapSize.set(1024, 1024);
      keyLight.shadow.camera.near = 2;
      keyLight.shadow.camera.far = 20;
      keyLight.shadow.camera.left = -5.5;
      keyLight.shadow.camera.right = 5.5;
      keyLight.shadow.camera.top = 4.2;
      keyLight.shadow.camera.bottom = -4.2;
      keyLight.shadow.bias = -0.0005;
      keyLight.shadow.normalBias = 0.025;
    }
    scene.add(keyLight);

    const frontFill = new THREE.DirectionalLight(0xdbeafe, 0.55);
    frontFill.position.set(-3.5, 4.6, 5.5);
    scene.add(frontFill);

    const rimLight = new THREE.DirectionalLight(0xffcf88, 0.65);
    rimLight.position.set(-4.2, 4.0, -4.6);
    scene.add(rimLight);

    const overhead = new THREE.PointLight(0xfff2dc, 2.4, 15, 1.6);
    overhead.position.set(0, 5.2, 0.25);
    scene.add(overhead);

    // Shared geometries/textures/materials
    const disposablesGeo: THREE.BufferGeometry[] = [];
    const disposablesMat: THREE.Material[] = [];
    const disposablesTex: THREE.Texture[] = [];

    const feltTex = createTableFeltTexture(maxAnisotropy);
    const leatherTex = createLeatherTexture(maxAnisotropy);
    const woodTex = createWoodTexture(maxAnisotropy);
    const backTex = createCardBackTexture(maxAnisotropy);
    const shadowTex = createContactShadowTexture();
    disposablesTex.push(feltTex, leatherTex, woodTex, backTex, shadowTex);

    const TABLE_W = 7.4;
    const TABLE_D = 5.2;

    // Table surface
    const tableGroup = new THREE.Group();
    scene.add(tableGroup);

    const feltGeo = new THREE.PlaneGeometry(TABLE_W, TABLE_D);
    const feltMat = new THREE.MeshStandardMaterial({
      map: feltTex,
      roughness: 0.95,
      metalness: 0.0,
      envMapIntensity: 0.35,
    });
    const feltMesh = new THREE.Mesh(feltGeo, feltMat);
    feltMesh.rotation.x = -Math.PI / 2;
    feltMesh.receiveShadow = true;
    tableGroup.add(feltMesh);
    disposablesGeo.push(feltGeo);
    disposablesMat.push(feltMat);

    // Solid table plinth
    const baseGeo = new RoundedBoxGeometry(TABLE_W + 1.0, 0.58, TABLE_D + 1.0, 3, 0.14);
    const baseMat = new THREE.MeshStandardMaterial({
      color: 0x160d0a,
      roughness: 0.65,
      metalness: 0.06,
    });
    const baseMesh = new THREE.Mesh(baseGeo, baseMat);
    baseMesh.position.y = -0.31;
    tableGroup.add(baseMesh);
    disposablesGeo.push(baseGeo);
    disposablesMat.push(baseMat);

    // Padded leather bolster rail around edges
    const leatherMat = new THREE.MeshPhysicalMaterial({
      map: leatherTex,
      roughness: 0.56,
      metalness: 0.04,
      clearcoat: 0.25,
      clearcoatRoughness: 0.45,
    });
    const railLongGeo = new RoundedBoxGeometry(TABLE_W + 1.02, 0.36, 0.56, 4, 0.14);
    const railSideGeo = new RoundedBoxGeometry(0.56, 0.36, TABLE_D + 0.12, 4, 0.14);
    const northRail = new THREE.Mesh(railLongGeo, leatherMat);
    northRail.position.set(0, 0.12, -(TABLE_D / 2 + 0.26));
    northRail.castShadow = !isSoftwareGl;
    northRail.receiveShadow = true;
    const southRail = northRail.clone();
    southRail.position.z = TABLE_D / 2 + 0.26;
    const eastRail = new THREE.Mesh(railSideGeo, leatherMat);
    eastRail.position.set(TABLE_W / 2 + 0.26, 0.12, 0);
    eastRail.castShadow = !isSoftwareGl;
    const westRail = eastRail.clone();
    westRail.position.x = -(TABLE_W / 2 + 0.26);
    tableGroup.add(northRail, southRail, eastRail, westRail);
    disposablesGeo.push(railLongGeo, railSideGeo);
    disposablesMat.push(leatherMat);

    // Outcome glow brass inner trim
    const trimMat = new THREE.MeshStandardMaterial({
      color: 0xdba94c,
      emissive: 0x7a5110,
      emissiveIntensity: 0.3,
      metalness: 0.9,
      roughness: 0.24,
    });
    const trimLongGeo = new THREE.BoxGeometry(TABLE_W + 0.04, 0.045, 0.05);
    const trimSideGeo = new THREE.BoxGeometry(0.05, 0.045, TABLE_D + 0.04);
    const trN = new THREE.Mesh(trimLongGeo, trimMat);
    trN.position.set(0, 0.025, -TABLE_D / 2 + 0.02);
    const trS = trN.clone();
    trS.position.z = TABLE_D / 2 - 0.02;
    const trE = new THREE.Mesh(trimSideGeo, trimMat);
    trE.position.set(TABLE_W / 2 - 0.02, 0.025, 0);
    const trW = trE.clone();
    trW.position.x = -TABLE_W / 2 + 0.02;
    tableGroup.add(trN, trS, trE, trW);
    disposablesGeo.push(trimLongGeo, trimSideGeo);
    disposablesMat.push(trimMat);

    // Wood Dealing Shoe (upper-left)
    const woodMat = new THREE.MeshPhysicalMaterial({
      map: woodTex,
      roughness: 0.38,
      metalness: 0.06,
      clearcoat: 0.35,
      clearcoatRoughness: 0.25,
    });
    const brassMat = new THREE.MeshStandardMaterial({
      color: 0xe3be6b,
      metalness: 0.9,
      roughness: 0.22,
    });
    const shoeGroup = new THREE.Group();
    shoeGroup.position.set(-2.85, 0.01, -1.78);
    shoeGroup.rotation.y = 0.42;
    const shoeBodyGeo = new RoundedBoxGeometry(1.06, 0.48, 1.56, 3, 0.05);
    const shoeBody = new THREE.Mesh(shoeBodyGeo, woodMat);
    shoeBody.position.y = 0.24;
    shoeBody.castShadow = !isSoftwareGl;
    shoeGroup.add(shoeBody);
    const shoeDeckGeo = new THREE.BoxGeometry(0.84, 0.34, 1.15);
    const shoeDeckMat = new THREE.MeshStandardMaterial({
      map: backTex,
      roughness: 0.35,
    });
    const shoeDeck = new THREE.Mesh(shoeDeckGeo, shoeDeckMat);
    shoeDeck.position.set(0, 0.3, 0.22);
    shoeDeck.rotation.x = 0.22;
    shoeGroup.add(shoeDeck);
    const shoeLipGeo = new THREE.BoxGeometry(0.96, 0.14, 0.06);
    const shoeLip = new THREE.Mesh(shoeLipGeo, brassMat);
    shoeLip.position.set(0, 0.14, 0.78);
    shoeGroup.add(shoeLip);
    tableGroup.add(shoeGroup);
    disposablesGeo.push(shoeBodyGeo, shoeDeckGeo, shoeLipGeo);
    disposablesMat.push(woodMat, brassMat, shoeDeckMat);

    // Smoked acrylic discard rack (upper-right)
    const rackGroup = new THREE.Group();
    rackGroup.position.set(2.85, 0.01, -1.78);
    rackGroup.rotation.y = -0.4;
    const acrylicMat = new THREE.MeshPhysicalMaterial({
      color: 0x94a3b8,
      transparent: true,
      opacity: 0.32,
      roughness: 0.12,
      metalness: 0.1,
      clearcoat: 1.0,
    });
    const rackWallGeo = new THREE.BoxGeometry(1.0, 0.5, 0.06);
    const rackBaseGeo = new THREE.BoxGeometry(1.0, 0.05, 1.32);
    const rackBase = new THREE.Mesh(rackBaseGeo, acrylicMat);
    rackBase.position.y = 0.025;
    const rackBack = new THREE.Mesh(rackWallGeo, acrylicMat);
    rackBack.position.set(0, 0.25, -0.63);
    const rackSideGeo = new THREE.BoxGeometry(0.06, 0.5, 1.32);
    const rackL = new THREE.Mesh(rackSideGeo, acrylicMat);
    rackL.position.set(-0.47, 0.25, 0);
    const rackR = rackL.clone();
    rackR.position.x = 0.47;
    const discardStackGeo = new THREE.BoxGeometry(0.84, 0.18, 1.18);
    const discardStack = new THREE.Mesh(discardStackGeo, shoeDeckMat);
    discardStack.position.set(0, 0.14, 0);
    rackGroup.add(rackBase, rackBack, rackL, rackR, discardStack);
    tableGroup.add(rackGroup);
    disposablesGeo.push(rackWallGeo, rackBaseGeo, rackSideGeo, discardStackGeo);
    disposablesMat.push(acrylicMat);

    // 3D Casino Chip Stack inside betting circle
    const chipGroup = new THREE.Group();
    chipGroup.position.set(0, 0.01, 0.26);
    tableGroup.add(chipGroup);

    const chipGeo = new THREE.CylinderGeometry(0.28, 0.28, 0.048, 28);
    const chipColors = [
      { top: createChipTopTexture('#1f2937', '#f5c856', maxAnisotropy), side: 0x111827 },
      { top: createChipTopTexture('#991b1b', '#f8fafc', maxAnisotropy), side: 0x7f1d1d },
      { top: createChipTopTexture('#065f46', '#f8fafc', maxAnisotropy), side: 0x064e3b },
      { top: createChipTopTexture('#1e3a8a', '#f8fafc', maxAnisotropy), side: 0x1e3a8a },
      { top: createChipTopTexture('#6b21a8', '#f5c856', maxAnisotropy), side: 0x581c87 },
    ];
    chipColors.forEach((c) => disposablesTex.push(c.top));
    const chipMats = chipColors.map((c) => {
      const sideMat = new THREE.MeshStandardMaterial({ color: c.side, roughness: 0.35, metalness: 0.15 });
      const topMat = new THREE.MeshStandardMaterial({ map: c.top, roughness: 0.32, metalness: 0.1 });
      disposablesMat.push(sideMat, topMat);
      return [sideMat, topMat, topMat];
    });
    disposablesGeo.push(chipGeo);

    const chipMeshes: THREE.Mesh[] = [];
    const rebuildChips = (betAmt: number) => {
      while (chipMeshes.length > 0) {
        const m = chipMeshes.pop()!;
        chipGroup.remove(m);
      }
      if (betAmt <= 0) return;
      const count = betAmt >= 10000 ? 7 : betAmt >= 5000 ? 5 : betAmt >= 2000 ? 4 : betAmt >= 1000 ? 3 : 2;
      for (let i = 0; i < count; i++) {
        const styleIdx = betAmt >= 10000 ? 4 : betAmt >= 5000 ? 0 : betAmt >= 2000 ? 1 : betAmt >= 1000 ? 2 : 3;
        const m = new THREE.Mesh(chipGeo, chipMats[(styleIdx + (i % 2)) % chipMats.length]);
        m.position.set(
          (i % 2 === 0 ? -1 : 1) * 0.012,
          0.025 + i * 0.05,
          (Math.sin(i * 1.9) * 0.012)
        );
        m.rotation.y = i * 0.55;
        m.castShadow = !isSoftwareGl;
        m.receiveShadow = true;
        chipGroup.add(m);
        chipMeshes.push(m);
      }
    };

    // Card shared geometry & material cache
    const cardGeo = new THREE.BoxGeometry(CARD_W, CARD_THICK, CARD_H);
    const edgeMat = new THREE.MeshStandardMaterial({ color: 0xe2e8f0, roughness: 0.85, metalness: 0.0, envMapIntensity: 0.15 });
    const backMat = new THREE.MeshStandardMaterial({ map: backTex, roughness: 0.72, metalness: 0.02, envMapIntensity: 0.18 });
    const cardShadowGeo = new THREE.PlaneGeometry(CARD_W * 1.24, CARD_H * 1.18);
    disposablesGeo.push(cardGeo, cardShadowGeo);
    disposablesMat.push(edgeMat, backMat);

    const faceTexCache = new Map<string, THREE.CanvasTexture>();
    const faceMatCache = new Map<string, THREE.MeshStandardMaterial>();

    const getFaceMaterial = (card: PlayingCard): THREE.MeshStandardMaterial => {
      const k = `${card.rank}_${card.suit}`;
      let mat = faceMatCache.get(k);
      if (!mat) {
        let tex = faceTexCache.get(k);
        if (!tex) {
          tex = createCardFaceTexture(card, maxAnisotropy);
          faceTexCache.set(k, tex);
        }
        mat = new THREE.MeshStandardMaterial({
          map: tex,
          roughness: 0.9,
          metalness: 0.0,
          envMapIntensity: 0.12,
        });
        faceMatCache.set(k, mat);
      }
      return mat;
    };

    const cardGroup = new THREE.Group();
    scene.add(cardGroup);

    const cardMap = new Map<string, AnimatedCard>();
    const shadowMatsToDispose: THREE.MeshBasicMaterial[] = [];

    let trackedRoundId = -1;
    let disposed = false;
    let rafId = 0;
    let softwareTimerId = 0;
    let lastTime = performance.now();
    const pointerTarget = { x: 0, y: 0 };
    const pointerCurrent = { x: 0, y: 0 };

    const clearCards = () => {
      cardMap.forEach((ac) => {
        cardGroup.remove(ac.mesh);
        cardGroup.remove(ac.shadow);
        (ac.shadow.material as THREE.MeshBasicMaterial).dispose();
      });
      cardMap.clear();
    };

    const renderOnce = () => {
      if (disposed) return;
      camera.position.set(
        baseCamPos.x + pointerCurrent.x * 0.45,
        baseCamPos.y - pointerCurrent.y * 0.28,
        baseCamPos.z + pointerCurrent.y * 0.28
      );
      camera.lookAt(baseLookAt);
      renderer.render(scene, camera);
    };

    const scheduleNext = (cb: FrameRequestCallback) => {
      if (disposed) return;
      if (isSoftwareGl) {
        softwareTimerId = window.setTimeout(() => {
          if (!disposed) rafId = window.requestAnimationFrame(cb);
        }, 16);
      } else {
        rafId = window.requestAnimationFrame(cb);
      }
    };

    const step = (now: number) => {
      if (disposed) return;
      const dt = Math.min(0.045, Math.max(0.001, (now - lastTime) / 1000));
      lastTime = now;

      pointerCurrent.x += (pointerTarget.x - pointerCurrent.x) * Math.min(1, dt * 6);
      pointerCurrent.y += (pointerTarget.y - pointerCurrent.y) * Math.min(1, dt * 6);

      let anyAnimating = false;
      cardMap.forEach((ac) => {
        if (ac.progress < 1) {
          if (ac.delay > 0) {
            ac.delay = Math.max(0, ac.delay - dt);
            anyAnimating = true;
            return;
          }
          ac.progress = Math.min(1, ac.progress + dt / ac.duration);
          const t = ac.progress;
          // Smooth cubic ease-out
          const e = 1 - Math.pow(1 - t, 3);
          ac.mesh.position.lerpVectors(ac.startPos, ac.targetPos, e);
          const arc = Math.sin(t * Math.PI) * ac.liftPeak;
          ac.mesh.position.y += arc;
          ac.mesh.rotation.z = THREE.MathUtils.lerp(ac.startRotZ, ac.targetRotZ, e);
          ac.mesh.rotation.y = THREE.MathUtils.lerp(ac.startYaw, ac.targetYaw, e);

          // Contact shadow tracks beneath card and softens with height
          ac.shadow.position.set(ac.mesh.position.x, 0.006, ac.mesh.position.z);
          const shScale = 1 + arc * 0.35;
          ac.shadow.scale.set(shScale, shScale, 1);
          const shMat = ac.shadow.material as THREE.MeshBasicMaterial;
          shMat.opacity = Math.max(0.1, 0.58 - arc * 0.42);
          if (t < 1) anyAnimating = true;
        }
      });

      renderOnce();

      const pointerMoved =
        Math.abs(pointerTarget.x - pointerCurrent.x) > 0.003 ||
        Math.abs(pointerTarget.y - pointerCurrent.y) > 0.003;

      if (anyAnimating || pointerMoved) {
        scheduleNext(step);
      } else {
        rafId = 0;
      }
    };

    const wakeLoop = () => {
      if (disposed || rafId !== 0) return;
      lastTime = performance.now();
      scheduleNext(step);
    };

    const computeHandSlot = (zone: 'dealer' | 'player', idx: number, total: number) => {
      const spacing = total >= 6 ? 0.56 : total === 5 ? 0.68 : 0.96;
      const startX = -((total - 1) * spacing) / 2;
      const x = startX + idx * spacing;
      const z = zone === 'dealer' ? -1.16 : 1.48;
      const y = 0.02 + idx * 0.012;
      const yaw = zone === 'player' ? (idx - (total - 1) / 2) * -0.025 : (idx - (total - 1) / 2) * 0.018;
      return { pos: new THREE.Vector3(x, y, z), yaw };
    };

    const syncHandCards = (
      zone: 'dealer' | 'player',
      hand: PlayingCard[],
      revealHole: boolean,
      isFreshRound: boolean
    ) => {
      hand.forEach((card, idx) => {
        const key = `${zone}_${idx}`;
        const slot = computeHandSlot(zone, idx, hand.length);
        const shouldBeFaceUp = !(zone === 'dealer' && idx === 1 && !revealHole);
        const desiredRotZ = shouldBeFaceUp ? 0 : Math.PI;

        const existing = cardMap.get(key);
        if (!existing) {
          const faceMat = getFaceMaterial(card);
          // BoxGeometry face order: [+X, -X, +Y (front), -Y (back), +Z, -Z]
          const mesh = new THREE.Mesh(cardGeo, [edgeMat, edgeMat, faceMat, backMat, edgeMat, edgeMat]);
          mesh.castShadow = !isSoftwareGl;
          mesh.receiveShadow = true;

          const shMat = new THREE.MeshBasicMaterial({
            map: shadowTex,
            transparent: true,
            opacity: 0.45,
            depthWrite: false,
          });
          shadowMatsToDispose.push(shMat);
          const shadow = new THREE.Mesh(cardShadowGeo, shMat);
          shadow.rotation.x = -Math.PI / 2;
          shadow.position.set(SHOE_POS.x, 0.006, SHOE_POS.z);

          mesh.position.copy(SHOE_POS);
          mesh.rotation.set(0, 0.42, Math.PI);
          cardGroup.add(mesh, shadow);

          const dealDelay = isFreshRound ? (zone === 'player' ? idx * 0.14 : 0.07 + idx * 0.14) : 0;
          cardMap.set(key, {
            key,
            mesh,
            shadow,
            startPos: SHOE_POS.clone(),
            targetPos: slot.pos,
            startRotZ: Math.PI,
            targetRotZ: desiredRotZ,
            startYaw: 0.42,
            targetYaw: slot.yaw,
            progress: 0,
            duration: 0.46,
            liftPeak: 0.55,
            delay: dealDelay,
            faceMat,
          });
        } else {
          const posChanged = existing.targetPos.distanceToSquared(slot.pos) > 0.0004;
          const rotChanged = Math.abs(existing.targetRotZ - desiredRotZ) > 0.01;
          if (posChanged || rotChanged) {
            existing.startPos.copy(existing.mesh.position);
            existing.targetPos.copy(slot.pos);
            existing.startRotZ = existing.mesh.rotation.z;
            existing.targetRotZ = desiredRotZ;
            existing.startYaw = existing.mesh.rotation.y;
            existing.targetYaw = slot.yaw;
            existing.progress = 0;
            existing.delay = 0;
            existing.duration = rotChanged ? 0.52 : 0.28;
            existing.liftPeak = rotChanged ? 0.68 : 0.14;
          }
        }
      });
    };

    const applyOutcomeGlow = (out: BlackjackOutcome) => {
      if (out === 'win' || out === 'blackjack') {
        trimMat.color.setHex(0x34d399);
        trimMat.emissive.setHex(0x059669);
        trimMat.emissiveIntensity = out === 'blackjack' ? 1.15 : 0.85;
      } else if (out === 'lose') {
        trimMat.color.setHex(0xf43f5e);
        trimMat.emissive.setHex(0xbe123c);
        trimMat.emissiveIntensity = 0.78;
      } else if (out === 'push') {
        trimMat.color.setHex(0x38bdf8);
        trimMat.emissive.setHex(0x0284c7);
        trimMat.emissiveIntensity = 0.68;
      } else {
        trimMat.color.setHex(0xdba94c);
        trimMat.emissive.setHex(0x7a5110);
        trimMat.emissiveIntensity = 0.3;
      }
    };

    const syncState = (
      nextRoundId: number,
      dHand: PlayingCard[],
      pHand: PlayingCard[],
      revealHole: boolean,
      betAmt: number,
      out: BlackjackOutcome
    ) => {
      const isFreshRound = nextRoundId !== trackedRoundId;
      if (isFreshRound) {
        trackedRoundId = nextRoundId;
        clearCards();
      }
      rebuildChips(betAmt);
      syncHandCards('dealer', dHand, revealHole, isFreshRound);
      syncHandCards('player', pHand, true, isFreshRound);
      applyOutcomeGlow(out);
      wakeLoop();
    };

    apiRef.current = { syncState };

    const handlePointerMove = (e: PointerEvent) => {
      const rect = renderer.domElement.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return;
      pointerTarget.x = Math.max(-1, Math.min(1, ((e.clientX - rect.left) / rect.width) * 2 - 1));
      pointerTarget.y = Math.max(-1, Math.min(1, ((e.clientY - rect.top) / rect.height) * 2 - 1));
      wakeLoop();
    };
    const handlePointerLeave = () => {
      pointerTarget.x = 0;
      pointerTarget.y = 0;
      wakeLoop();
    };
    renderer.domElement.addEventListener('pointermove', handlePointerMove);
    renderer.domElement.addEventListener('pointerleave', handlePointerLeave);

    const ro = new ResizeObserver((entries) => {
      for (const entry of entries) {
        const w = Math.max(entry.contentRect.width, 1);
        const h = Math.max(entry.contentRect.height, 1);
        camera.aspect = w / h;
        const aspectBoost = w / h < 1.28 ? (1.28 - w / h) * 3.4 : 0;
        baseCamPos.set(0, 4.95 + aspectBoost * 0.9, 5.05 + aspectBoost * 1.18);
        camera.updateProjectionMatrix();
        renderer.setSize(w, h, false);
        renderOnce();
      }
    });
    ro.observe(container);

    // Sync initial state immediately
    syncState(roundId, dealerHand, playerHand, revealDealerHole, activeBet, outcome);
    renderOnce();

    return () => {
      disposed = true;
      apiRef.current = null;
      if (rafId !== 0) window.cancelAnimationFrame(rafId);
      if (softwareTimerId !== 0) window.clearTimeout(softwareTimerId);
      ro.disconnect();
      renderer.domElement.removeEventListener('pointermove', handlePointerMove);
      renderer.domElement.removeEventListener('pointerleave', handlePointerLeave);
      clearCards();
      shadowMatsToDispose.forEach((m) => m.dispose());
      disposablesGeo.forEach((g) => g.dispose());
      disposablesMat.forEach((m) => m.dispose());
      disposablesTex.forEach((t) => t.dispose());
      faceTexCache.forEach((t) => t.dispose());
      faceMatCache.forEach((m) => m.dispose());
      envTarget.dispose();
      renderer.dispose();
      if (renderer.domElement.parentNode === container) {
        container.removeChild(renderer.domElement);
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    apiRef.current?.syncState(roundId, dealerHand, playerHand, revealDealerHole, activeBet, outcome);
  }, [roundId, dealerHand, playerHand, revealDealerHole, activeBet, outcome]);

  return (
    <div
      ref={mountRef}
      className="w-full h-full select-none touch-none cursor-grab active:cursor-grabbing"
      aria-label="طاولة ورق 21"
    />
  );
}
