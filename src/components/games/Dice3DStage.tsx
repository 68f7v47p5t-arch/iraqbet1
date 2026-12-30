import { useEffect, useRef } from 'react';
import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';

interface Dice3DStageProps {
  rollTrigger: number;
  targetValues: [number, number];
  wonState: boolean | null;
  onBounce?: (intensity: number) => void;
  onSettled?: () => void;
}

const DIE_SIZE = 0.96;
const DIE_HALF = DIE_SIZE / 2;
const INNER_X = 2.85;
const INNER_Z = 1.7;
const WALL_LIMIT_X = INNER_X - DIE_HALF - 0.14;
const WALL_LIMIT_Z = INNER_Z - DIE_HALF - 0.14;
const MIN_DIE_DIST = DIE_SIZE * 1.32;
const GRAVITY = -22;
const ROLL_DURATION = 1.48;

const UP_AXIS = new THREE.Vector3(0, 1, 0);

// Face layout on each die (opposite faces sum to 7):
// +Y = 1, -Y = 6, +Z = 2, -Z = 5, +X = 3, -X = 4
function getFaceUpQuaternion(value: number, yaw: number, out: THREE.Quaternion): THREE.Quaternion {
  const qFace = new THREE.Quaternion();
  const euler = new THREE.Euler(0, 0, 0, 'XYZ');
  switch (value) {
    case 1:
      euler.set(0, 0, 0);
      break;
    case 2:
      euler.set(-Math.PI / 2, 0, 0);
      break;
    case 3:
      euler.set(0, 0, Math.PI / 2);
      break;
    case 4:
      euler.set(0, 0, -Math.PI / 2);
      break;
    case 5:
      euler.set(Math.PI / 2, 0, 0);
      break;
    case 6:
    default:
      euler.set(Math.PI, 0, 0);
      break;
  }
  qFace.setFromEuler(euler);
  const qYaw = new THREE.Quaternion().setFromAxisAngle(UP_AXIS, yaw);
  return out.copy(qYaw).multiply(qFace);
}

function createFeltTexture(maxAnisotropy: number): THREE.CanvasTexture {
  const w = 1024;
  const h = 640;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d')!;

  // Rich emerald casino baize with subtle table spotlight gradient
  const grad = ctx.createRadialGradient(w / 2, h / 2, 40, w / 2, h / 2, w * 0.62);
  grad.addColorStop(0, '#0f5c47');
  grad.addColorStop(0.55, '#0b4234');
  grad.addColorStop(1, '#06261f');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, w, h);

  // Subtle woven baize fiber texture
  for (let i = 0; i < 6500; i++) {
    const x = Math.random() * w;
    const y = Math.random() * h;
    const alpha = Math.random() * 0.045;
    ctx.fillStyle = i % 2 === 0 ? `rgba(255,255,255,${alpha})` : `rgba(0,0,0,${alpha * 1.4})`;
    ctx.fillRect(x, y, 2 + Math.random() * 3, 1.5);
  }

  // Outer gold double inlay border
  ctx.strokeStyle = 'rgba(218, 178, 92, 0.55)';
  ctx.lineWidth = 4;
  roundRectPath(ctx, 44, 44, w - 88, h - 88, 34);
  ctx.stroke();

  ctx.strokeStyle = 'rgba(218, 178, 92, 0.25)';
  ctx.lineWidth = 2;
  roundRectPath(ctx, 60, 60, w - 120, h - 120, 26);
  ctx.stroke();

  // Center subtle geometric casino medallion
  ctx.save();
  ctx.translate(w / 2, h / 2);
  ctx.strokeStyle = 'rgba(218, 178, 92, 0.22)';
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.arc(0, 0, 128, 0, Math.PI * 2);
  ctx.stroke();

  ctx.strokeStyle = 'rgba(218, 178, 92, 0.14)';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.arc(0, 0, 148, 0, Math.PI * 2);
  ctx.stroke();

  // Inner diamond ornament
  ctx.strokeStyle = 'rgba(218, 178, 92, 0.18)';
  ctx.beginPath();
  ctx.moveTo(0, -68);
  ctx.lineTo(68, 0);
  ctx.lineTo(0, 68);
  ctx.lineTo(-68, 0);
  ctx.closePath();
  ctx.stroke();

  // Cardinal tick accents
  ctx.strokeStyle = 'rgba(218, 178, 92, 0.25)';
  ctx.lineWidth = 2;
  for (let i = 0; i < 4; i++) {
    ctx.rotate(Math.PI / 2);
    ctx.beginPath();
    ctx.moveTo(0, -158);
    ctx.lineTo(0, -176);
    ctx.stroke();
  }
  ctx.restore();

  // Corner diamond inlays
  const corners = [
    [98, 98],
    [w - 98, 98],
    [98, h - 98],
    [w - 98, h - 98],
  ];
  ctx.fillStyle = 'rgba(218, 178, 92, 0.35)';
  for (const [cx, cy] of corners) {
    ctx.beginPath();
    ctx.moveTo(cx, cy - 10);
    ctx.lineTo(cx + 10, cy);
    ctx.lineTo(cx, cy + 10);
    ctx.lineTo(cx - 10, cy);
    ctx.closePath();
    ctx.fill();
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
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

  ctx.fillStyle = '#3a1f14';
  ctx.fillRect(0, 0, w, h);

  for (let y = 0; y < h; y++) {
    const wave = Math.sin(y * 0.22) * 0.5 + 0.5;
    const tone = Math.floor(28 + wave * 24 + (Math.random() - 0.5) * 8);
    ctx.fillStyle = `rgb(${tone + 30}, ${Math.floor(tone * 0.92)}, ${Math.floor(tone * 0.55)})`;
    ctx.fillRect(0, y, w, 1.5);
  }
  // Fine darker streaks
  for (let i = 0; i < 65; i++) {
    ctx.fillStyle = `rgba(18, 8, 4, ${0.12 + Math.random() * 0.16})`;
    const yy = Math.random() * h;
    ctx.fillRect(0, yy, w, 1 + Math.random() * 1.8);
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.anisotropy = maxAnisotropy;
  return tex;
}

function createContactShadowTexture(): THREE.CanvasTexture {
  const size = 128;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  const grad = ctx.createRadialGradient(size / 2, size / 2, 6, size / 2, size / 2, size / 2);
  grad.addColorStop(0, 'rgba(0, 0, 0, 0.56)');
  grad.addColorStop(0.55, 'rgba(0, 0, 0, 0.22)');
  grad.addColorStop(1, 'rgba(0, 0, 0, 0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, size, size);
  const tex = new THREE.CanvasTexture(canvas);
  return tex;
}

function roundRectPath(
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

const PIP_OFFSET = 0.245;

function getPipLayout(count: number): [number, number][] {
  switch (count) {
    case 1:
      return [[0, 0]];
    case 2:
      return [
        [-PIP_OFFSET, -PIP_OFFSET],
        [PIP_OFFSET, PIP_OFFSET],
      ];
    case 3:
      return [
        [-PIP_OFFSET, -PIP_OFFSET],
        [0, 0],
        [PIP_OFFSET, PIP_OFFSET],
      ];
    case 4:
      return [
        [-PIP_OFFSET, -PIP_OFFSET],
        [PIP_OFFSET, -PIP_OFFSET],
        [-PIP_OFFSET, PIP_OFFSET],
        [PIP_OFFSET, PIP_OFFSET],
      ];
    case 5:
      return [
        [-PIP_OFFSET, -PIP_OFFSET],
        [PIP_OFFSET, -PIP_OFFSET],
        [0, 0],
        [-PIP_OFFSET, PIP_OFFSET],
        [PIP_OFFSET, PIP_OFFSET],
      ];
    case 6:
      return [
        [-PIP_OFFSET, -PIP_OFFSET],
        [PIP_OFFSET, -PIP_OFFSET],
        [-PIP_OFFSET, 0],
        [PIP_OFFSET, 0],
        [-PIP_OFFSET, PIP_OFFSET],
        [PIP_OFFSET, PIP_OFFSET],
      ];
    default:
      return [];
  }
}

interface DieAssets {
  group: THREE.Group;
  disposables: (THREE.BufferGeometry | THREE.Material)[];
}

function createCasinoDie(palette: 'ivory' | 'crimson', castShadow: boolean): DieAssets {
  const group = new THREE.Group();
  const disposables: (THREE.BufferGeometry | THREE.Material)[] = [];

  const bodyGeo = new RoundedBoxGeometry(DIE_SIZE, DIE_SIZE, DIE_SIZE, 4, 0.13);
  const bodyMat = new THREE.MeshPhysicalMaterial(
    palette === 'ivory'
      ? {
          color: 0xf7f1e3,
          roughness: 0.16,
          metalness: 0.02,
          clearcoat: 1.0,
          clearcoatRoughness: 0.06,
          envMapIntensity: 1.15,
        }
      : {
          color: 0x9b122b,
          roughness: 0.15,
          metalness: 0.05,
          clearcoat: 1.0,
          clearcoatRoughness: 0.05,
          envMapIntensity: 1.2,
        }
  );
  const bodyMesh = new THREE.Mesh(bodyGeo, bodyMat);
  bodyMesh.castShadow = castShadow;
  bodyMesh.receiveShadow = true;
  group.add(bodyMesh);
  disposables.push(bodyGeo, bodyMat);

  const pipGeo = new THREE.CylinderGeometry(0.086, 0.092, 0.024, 20);
  const pipRingGeo = new THREE.RingGeometry(0.084, 0.104, 20);
  const mainPipMat = new THREE.MeshStandardMaterial(
    palette === 'ivory'
      ? { color: 0x111827, roughness: 0.25, metalness: 0.1 }
      : { color: 0xfaf0d7, roughness: 0.22, metalness: 0.25 }
  );
  const acePipMat = new THREE.MeshStandardMaterial(
    palette === 'ivory'
      ? { color: 0xc81e36, roughness: 0.22, metalness: 0.15 }
      : { color: 0xf5c856, roughness: 0.22, metalness: 0.72 }
  );
  const ringMat = new THREE.MeshStandardMaterial({
    color: palette === 'ivory' ? 0xd8cfc0 : 0x5f0a19,
    roughness: 0.5,
    metalness: 0.1,
    polygonOffset: true,
    polygonOffsetFactor: -1,
    side: THREE.DoubleSide,
  });

  disposables.push(pipGeo, pipRingGeo, mainPipMat, acePipMat, ringMat);

  // Opposite faces sum to 7:
  // +Y = 1, -Y = 6, +Z = 2, -Z = 5, +X = 3, -X = 4
  const faces: {
    value: number;
    normal: THREE.Vector3;
    quat: THREE.Quaternion;
  }[] = [
    {
      value: 1,
      normal: new THREE.Vector3(0, 1, 0),
      quat: new THREE.Quaternion(),
    },
    {
      value: 6,
      normal: new THREE.Vector3(0, -1, 0),
      quat: new THREE.Quaternion().setFromEuler(new THREE.Euler(Math.PI, 0, 0)),
    },
    {
      value: 2,
      normal: new THREE.Vector3(0, 0, 1),
      quat: new THREE.Quaternion().setFromEuler(new THREE.Euler(Math.PI / 2, 0, 0)),
    },
    {
      value: 5,
      normal: new THREE.Vector3(0, 0, -1),
      quat: new THREE.Quaternion().setFromEuler(new THREE.Euler(-Math.PI / 2, 0, 0)),
    },
    {
      value: 3,
      normal: new THREE.Vector3(1, 0, 0),
      quat: new THREE.Quaternion().setFromEuler(new THREE.Euler(0, 0, -Math.PI / 2)),
    },
    {
      value: 4,
      normal: new THREE.Vector3(-1, 0, 0),
      quat: new THREE.Quaternion().setFromEuler(new THREE.Euler(0, 0, Math.PI / 2)),
    },
  ];

  const surfaceOffset = DIE_HALF - 0.004;

  for (const face of faces) {
    const faceGroup = new THREE.Group();
    faceGroup.position.copy(face.normal).multiplyScalar(surfaceOffset);
    faceGroup.quaternion.copy(face.quat);
    const coords = getPipLayout(face.value);
    const isAce = face.value === 1;

    for (const [px, pz] of coords) {
      const pip = new THREE.Mesh(pipGeo, isAce ? acePipMat : mainPipMat);
      pip.position.set(px, 0.003, pz);
      if (isAce) {
        pip.scale.set(1.38, 1.0, 1.38);
      }
      faceGroup.add(pip);

      const ring = new THREE.Mesh(pipRingGeo, ringMat);
      ring.rotation.x = -Math.PI / 2;
      ring.position.set(px, 0.0055, pz);
      if (isAce) {
        ring.scale.set(1.38, 1.38, 1.0);
      }
      faceGroup.add(ring);
    }
    group.add(faceGroup);
  }

  return { group, disposables };
}

interface DieSim {
  pos: THREE.Vector3;
  vel: THREE.Vector3;
  angVel: THREE.Vector3;
  startQuat: THREE.Quaternion;
  spinQuat: THREE.Quaternion;
  targetQuat: THREE.Quaternion;
  targetPos: THREE.Vector3;
  mesh: THREE.Group;
  shadowMesh: THREE.Mesh;
}

export function Dice3DStage({
  rollTrigger,
  targetValues,
  wonState,
  onBounce,
  onSettled,
}: Dice3DStageProps) {
  const mountRef = useRef<HTMLDivElement | null>(null);
  const onBounceRef = useRef(onBounce);
  const onSettledRef = useRef(onSettled);
  onBounceRef.current = onBounce;
  onSettledRef.current = onSettled;

  const sceneApiRef = useRef<{
    startRoll: (d1: number, d2: number) => void;
    setOutcomeGlow: (won: boolean | null) => void;
  } | null>(null);
  const lastTriggerRef = useRef(rollTrigger);

  useEffect(() => {
    const container = mountRef.current;
    if (!container) return;

    const renderer = new THREE.WebGLRenderer({
      antialias: true,
      alpha: false,
      powerPreference: 'high-performance',
    });

    // Software WebGL guard (never UA sniffing)
    const gl = renderer.getContext();
    const dbg = gl.getExtension('WEBGL_debug_renderer_info');
    const glRenderer = dbg ? String(gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL)) : '';
    const isSoftwareGl = /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(glRenderer);

    const maxAnisotropy = Math.min(renderer.capabilities.getMaxAnisotropy(), isSoftwareGl ? 2 : 8);
    renderer.setPixelRatio(isSoftwareGl ? 1 : Math.min(window.devicePixelRatio || 1, 2));
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.1;
    renderer.shadowMap.enabled = !isSoftwareGl;
    renderer.shadowMap.type = THREE.PCFShadowMap;

    const width = Math.max(container.clientWidth, 1);
    const height = Math.max(container.clientHeight, 1);
    renderer.setSize(width, height, false);
    renderer.domElement.style.width = '100%';
    renderer.domElement.style.height = '100%';
    renderer.domElement.style.display = 'block';
    container.appendChild(renderer.domElement);

    const scene = new THREE.Scene();
    scene.background = new THREE.Color(0x060d18);
    scene.fog = new THREE.FogExp2(0x060d18, 0.04);

    // Procedural studio reflections
    const pmrem = new THREE.PMREMGenerator(renderer);
    const roomEnv = new RoomEnvironment();
    const envTarget = pmrem.fromScene(roomEnv, 0.04);
    scene.environment = envTarget.texture;
    roomEnv.dispose();
    pmrem.dispose();

    const camera = new THREE.PerspectiveCamera(34, width / height, 0.1, 60);
    const baseCamPos = new THREE.Vector3(0, 6.2, 5.25);
    const baseLookAt = new THREE.Vector3(0, 0.25, 0.1);
    camera.position.copy(baseCamPos);
    camera.lookAt(baseLookAt);

    // Lighting rig: warm key, cool sky/emerald fill, subtle champagne rim
    const hemi = new THREE.HemisphereLight(0x9bc0ff, 0x16382b, 0.85);
    scene.add(hemi);

    const keyLight = new THREE.DirectionalLight(0xfff1d6, 2.5);
    keyLight.position.set(3.4, 7.8, 4.0);
    keyLight.castShadow = !isSoftwareGl;
    if (!isSoftwareGl) {
      keyLight.shadow.mapSize.set(1024, 1024);
      keyLight.shadow.camera.near = 2;
      keyLight.shadow.camera.far = 18;
      keyLight.shadow.camera.left = -4.6;
      keyLight.shadow.camera.right = 4.6;
      keyLight.shadow.camera.top = 3.6;
      keyLight.shadow.camera.bottom = -3.6;
      keyLight.shadow.bias = -0.0005;
      keyLight.shadow.normalBias = 0.025;
    }
    scene.add(keyLight);

    const rimLight = new THREE.DirectionalLight(0xffcb7a, 0.95);
    rimLight.position.set(-4.5, 4.0, -4.4);
    scene.add(rimLight);

    const tableSpot = new THREE.PointLight(0xffe6ba, 5.5, 11, 2);
    tableSpot.position.set(0, 3.8, 0.5);
    scene.add(tableSpot);

    const disposableGeos: THREE.BufferGeometry[] = [];
    const disposableMats: THREE.Material[] = [];
    const disposableTex: THREE.Texture[] = [];

    // Casino Dice Arena
    const arena = new THREE.Group();
    scene.add(arena);

    const feltTex = createFeltTexture(maxAnisotropy);
    const woodTex = createWoodTexture(maxAnisotropy);
    const contactTex = createContactShadowTexture();
    disposableTex.push(feltTex, woodTex, contactTex);

    // Table surface
    const feltGeo = new THREE.PlaneGeometry(INNER_X * 2, INNER_Z * 2);
    const feltMat = new THREE.MeshStandardMaterial({
      map: feltTex,
      roughness: 0.92,
      metalness: 0.0,
    });
    const feltMesh = new THREE.Mesh(feltGeo, feltMat);
    feltMesh.rotation.x = -Math.PI / 2;
    feltMesh.receiveShadow = true;
    arena.add(feltMesh);
    disposableGeos.push(feltGeo);
    disposableMats.push(feltMat);

    // Solid base plinth beneath table
    const baseGeo = new RoundedBoxGeometry(INNER_X * 2 + 1.05, 0.6, INNER_Z * 2 + 1.05, 3, 0.12);
    const baseMat = new THREE.MeshStandardMaterial({
      color: 0x1a0e0a,
      roughness: 0.65,
      metalness: 0.08,
    });
    const baseMesh = new THREE.Mesh(baseGeo, baseMat);
    baseMesh.position.y = -0.32;
    baseMesh.receiveShadow = true;
    arena.add(baseMesh);
    disposableGeos.push(baseGeo);
    disposableMats.push(baseMat);

    // Beveled walnut rails around all 4 sides
    const railMat = new THREE.MeshPhysicalMaterial({
      map: woodTex,
      roughness: 0.38,
      metalness: 0.05,
      clearcoat: 0.35,
      clearcoatRoughness: 0.28,
    });
    const railH = 0.62;
    const railThick = 0.44;
    const railLongGeo = new RoundedBoxGeometry(INNER_X * 2 + railThick * 2 + 0.04, railH, railThick, 3, 0.09);
    const railSideGeo = new RoundedBoxGeometry(railThick, railH, INNER_Z * 2 + 0.12, 3, 0.09);

    const northRail = new THREE.Mesh(railLongGeo, railMat);
    northRail.position.set(0, railH / 2 - 0.08, -(INNER_Z + railThick / 2));
    northRail.castShadow = !isSoftwareGl;
    northRail.receiveShadow = true;
    const southRail = northRail.clone();
    southRail.position.z = INNER_Z + railThick / 2;
    const eastRail = new THREE.Mesh(railSideGeo, railMat);
    eastRail.position.set(INNER_X + railThick / 2, railH / 2 - 0.08, 0);
    eastRail.castShadow = !isSoftwareGl;
    eastRail.receiveShadow = true;
    const westRail = eastRail.clone();
    westRail.position.x = -(INNER_X + railThick / 2);
    arena.add(northRail, southRail, eastRail, westRail);
    disposableGeos.push(railLongGeo, railSideGeo);
    disposableMats.push(railMat);

    // Inner glowing accent trim strip (gold idle, emerald win, rose loss)
    const accentMat = new THREE.MeshStandardMaterial({
      color: 0xd9a84e,
      emissive: 0x8a5d10,
      emissiveIntensity: 0.35,
      metalness: 0.88,
      roughness: 0.24,
    });
    const trimLongGeo = new THREE.BoxGeometry(INNER_X * 2 + 0.08, 0.06, 0.055);
    const trimSideGeo = new THREE.BoxGeometry(0.055, 0.06, INNER_Z * 2 + 0.08);
    const tN = new THREE.Mesh(trimLongGeo, accentMat);
    tN.position.set(0, 0.06, -INNER_Z + 0.02);
    const tS = tN.clone();
    tS.position.z = INNER_Z - 0.02;
    const tE = new THREE.Mesh(trimSideGeo, accentMat);
    tE.position.set(INNER_X - 0.02, 0.06, 0);
    const tW = tE.clone();
    tW.position.x = -INNER_X + 0.02;
    arena.add(tN, tS, tE, tW);
    disposableGeos.push(trimLongGeo, trimSideGeo);
    disposableMats.push(accentMat);

    // Brushed gold corner caps + decorative studs
    const goldMat = new THREE.MeshStandardMaterial({
      color: 0xe3be6b,
      metalness: 0.92,
      roughness: 0.22,
    });
    const cornerGeo = new RoundedBoxGeometry(0.56, 0.67, 0.56, 2, 0.06);
    const studGeo = new THREE.CylinderGeometry(0.055, 0.065, 0.04, 14);
    disposableGeos.push(cornerGeo, studGeo);
    disposableMats.push(goldMat);

    const cornerPositions = [
      [-INNER_X - railThick / 2, -INNER_Z - railThick / 2],
      [INNER_X + railThick / 2, -INNER_Z - railThick / 2],
      [-INNER_X - railThick / 2, INNER_Z + railThick / 2],
      [INNER_X + railThick / 2, INNER_Z + railThick / 2],
    ];
    for (const [cx, cz] of cornerPositions) {
      const cap = new THREE.Mesh(cornerGeo, goldMat);
      cap.position.set(cx, railH / 2 - 0.07, cz);
      cap.castShadow = !isSoftwareGl;
      arena.add(cap);

      const stud = new THREE.Mesh(studGeo, goldMat);
      stud.position.set(cx, railH - 0.05, cz);
      arena.add(stud);
    }

    // Two casino dice + contact shadows
    const die1Assets = createCasinoDie('ivory', !isSoftwareGl);
    const die2Assets = createCasinoDie('crimson', !isSoftwareGl);
    scene.add(die1Assets.group, die2Assets.group);
    disposableGeos.push(...(die1Assets.disposables.filter((d) => d instanceof THREE.BufferGeometry) as THREE.BufferGeometry[]));
    disposableMats.push(...(die1Assets.disposables.filter((d) => d instanceof THREE.Material) as THREE.Material[]));
    disposableGeos.push(...(die2Assets.disposables.filter((d) => d instanceof THREE.BufferGeometry) as THREE.BufferGeometry[]));
    disposableMats.push(...(die2Assets.disposables.filter((d) => d instanceof THREE.Material) as THREE.Material[]));

    const shadowGeo = new THREE.PlaneGeometry(1.58, 1.58);
    const shadowMat1 = new THREE.MeshBasicMaterial({
      map: contactTex,
      transparent: true,
      opacity: 0.75,
      depthWrite: false,
    });
    const shadowMat2 = shadowMat1.clone();
    const shadowMesh1 = new THREE.Mesh(shadowGeo, shadowMat1);
    shadowMesh1.rotation.x = -Math.PI / 2;
    shadowMesh1.position.y = 0.008;
    const shadowMesh2 = new THREE.Mesh(shadowGeo, shadowMat2);
    shadowMesh2.rotation.x = -Math.PI / 2;
    shadowMesh2.position.y = 0.008;
    scene.add(shadowMesh1, shadowMesh2);
    disposableGeos.push(shadowGeo);
    disposableMats.push(shadowMat1, shadowMat2);

    const dice: [DieSim, DieSim] = [
      {
        pos: new THREE.Vector3(-0.92, DIE_HALF, 0.08),
        vel: new THREE.Vector3(),
        angVel: new THREE.Vector3(),
        startQuat: new THREE.Quaternion(),
        spinQuat: new THREE.Quaternion(),
        targetQuat: new THREE.Quaternion(),
        targetPos: new THREE.Vector3(-0.92, DIE_HALF, 0.08),
        mesh: die1Assets.group,
        shadowMesh: shadowMesh1,
      },
      {
        pos: new THREE.Vector3(0.92, DIE_HALF, -0.06),
        vel: new THREE.Vector3(),
        angVel: new THREE.Vector3(),
        startQuat: new THREE.Quaternion(),
        spinQuat: new THREE.Quaternion(),
        targetQuat: new THREE.Quaternion(),
        targetPos: new THREE.Vector3(0.92, DIE_HALF, -0.06),
        mesh: die2Assets.group,
        shadowMesh: shadowMesh2,
      },
    ];

    getFaceUpQuaternion(targetValues[0], 0.22, dice[0].targetQuat);
    getFaceUpQuaternion(targetValues[1], -0.26, dice[1].targetQuat);
    dice[0].mesh.position.copy(dice[0].pos);
    dice[0].mesh.quaternion.copy(dice[0].targetQuat);
    dice[1].mesh.position.copy(dice[1].pos);
    dice[1].mesh.quaternion.copy(dice[1].targetQuat);

    // Pre-allocated scratch math objects (zero per-frame GC)
    const _deltaQuat = new THREE.Quaternion();
    const _deltaEuler = new THREE.Euler();
    const _diff = new THREE.Vector3();
    const _look = new THREE.Vector3();

    let isRolling = false;
    let rollElapsed = 0;
    let lastTime = performance.now();
    let rafId = 0;
    let softwareTimerId = 0;
    let disposed = false;

    const pointerTarget = { x: 0, y: 0 };
    const pointerCurrent = { x: 0, y: 0 };

    const updateShadowsAndMesh = () => {
      for (const d of dice) {
        d.mesh.position.copy(d.pos);
        const height = Math.max(0, d.pos.y - DIE_HALF);
        d.shadowMesh.position.set(d.pos.x, 0.008, d.pos.z);
        const scale = 1 + height * 0.24;
        d.shadowMesh.scale.set(scale, scale, 1);
        const mat = d.shadowMesh.material as THREE.MeshBasicMaterial;
        mat.opacity = Math.max(0.12, 0.78 - height * 0.22);
      }
    };

    const renderOnce = () => {
      if (disposed) return;
      camera.position.set(
        baseCamPos.x + pointerCurrent.x * 0.55,
        baseCamPos.y - pointerCurrent.y * 0.35,
        baseCamPos.z + pointerCurrent.y * 0.32
      );
      _look.copy(baseLookAt);
      if (isRolling) {
        const pull = Math.sin(Math.min(1, rollElapsed / ROLL_DURATION) * Math.PI) * 0.35;
        camera.position.y += pull * 0.6;
        camera.position.z += pull * 0.5;
      }
      camera.lookAt(_look);
      updateShadowsAndMesh();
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
      const dt = Math.min(0.04, Math.max(0.001, (now - lastTime) / 1000));
      lastTime = now;

      // Smooth pointer parallax
      pointerCurrent.x += (pointerTarget.x - pointerCurrent.x) * Math.min(1, dt * 6);
      pointerCurrent.y += (pointerTarget.y - pointerCurrent.y) * Math.min(1, dt * 6);

      if (isRolling) {
        rollElapsed += dt;
        const progress = Math.min(1, rollElapsed / ROLL_DURATION);

        for (let i = 0; i < 2; i++) {
          const d = dice[i];
          d.vel.y += GRAVITY * dt;
          d.pos.addScaledVector(d.vel, dt);

          // Floor bounce
          if (d.pos.y < DIE_HALF) {
            d.pos.y = DIE_HALF;
            if (Math.abs(d.vel.y) > 1.15) {
              const intensity = Math.min(1, Math.abs(d.vel.y) / 9);
              d.vel.y = -d.vel.y * 0.44;
              d.vel.x *= 0.78;
              d.vel.z *= 0.78;
              d.angVel.multiplyScalar(0.72);
              onBounceRef.current?.(intensity);
            } else {
              d.vel.y = 0;
              d.vel.x *= Math.pow(0.08, dt);
              d.vel.z *= Math.pow(0.08, dt);
            }
          }

          // Wooden wall rebounds
          if (d.pos.x < -WALL_LIMIT_X) {
            d.pos.x = -WALL_LIMIT_X;
            d.vel.x = Math.abs(d.vel.x) * 0.62;
            onBounceRef.current?.(0.45);
          } else if (d.pos.x > WALL_LIMIT_X) {
            d.pos.x = WALL_LIMIT_X;
            d.vel.x = -Math.abs(d.vel.x) * 0.62;
            onBounceRef.current?.(0.45);
          }
          if (d.pos.z < -WALL_LIMIT_Z) {
            d.pos.z = -WALL_LIMIT_Z;
            d.vel.z = Math.abs(d.vel.z) * 0.62;
            onBounceRef.current?.(0.45);
          } else if (d.pos.z > WALL_LIMIT_Z) {
            d.pos.z = WALL_LIMIT_Z;
            d.vel.z = -Math.abs(d.vel.z) * 0.62;
            onBounceRef.current?.(0.45);
          }

          // Spin integration
          _deltaEuler.set(d.angVel.x * dt, d.angVel.y * dt, d.angVel.z * dt);
          _deltaQuat.setFromEuler(_deltaEuler);
          d.spinQuat.premultiply(_deltaQuat);
        }

        // Prevent dice overlap with elastic horizontal separation
        _diff.subVectors(dice[1].pos, dice[0].pos);
        _diff.y = 0;
        const dist = _diff.length();
        if (dist < MIN_DIE_DIST && dist > 0.0001) {
          const push = (MIN_DIE_DIST - dist) * 0.5;
          _diff.divideScalar(dist);
          dice[0].pos.addScaledVector(_diff, -push);
          dice[1].pos.addScaledVector(_diff, push);
          const relVx = dice[1].vel.x - dice[0].vel.x;
          const relVz = dice[1].vel.z - dice[0].vel.z;
          const vn = relVx * _diff.x + relVz * _diff.z;
          if (vn < 0) {
            const imp = -vn * 0.72;
            dice[0].vel.x -= _diff.x * imp;
            dice[0].vel.z -= _diff.z * imp;
            dice[1].vel.x += _diff.x * imp;
            dice[1].vel.z += _diff.z * imp;
            onBounceRef.current?.(0.55);
          }
        }

        // Smooth ease into exact winning face-up orientation during final 46%
        const alignT = progress <= 0.52 ? 0 : Math.min(1, (progress - 0.52) / 0.48);
        const smoothAlign = alignT * alignT * (3 - 2 * alignT);
        for (const d of dice) {
          d.mesh.quaternion.copy(d.spinQuat).slerp(d.targetQuat, smoothAlign);
          if (alignT > 0) {
            // Gently glide resting height onto felt cleanly
            d.pos.y = THREE.MathUtils.lerp(d.pos.y, DIE_HALF, smoothAlign * 0.35);
          }
        }

        renderOnce();

        if (progress >= 1) {
          isRolling = false;
          for (const d of dice) {
            d.pos.y = DIE_HALF;
            d.vel.set(0, 0, 0);
            d.mesh.quaternion.copy(d.targetQuat);
          }
          // Guarantee final separation so resting dice never touch awkwardly
          _diff.subVectors(dice[1].pos, dice[0].pos);
          _diff.y = 0;
          const fdist = _diff.length();
          if (fdist < MIN_DIE_DIST) {
            const dir = fdist > 0.001 ? _diff.divideScalar(fdist) : _diff.set(1, 0, 0);
            const push = (MIN_DIE_DIST - fdist) * 0.52;
            dice[0].pos.addScaledVector(dir, -push);
            dice[1].pos.addScaledVector(dir, push);
          }
          renderOnce();
          rafId = 0;
          onSettledRef.current?.();
          return;
        }
        scheduleNext(step);
      } else {
        renderOnce();
        const moved =
          Math.abs(pointerTarget.x - pointerCurrent.x) > 0.003 ||
          Math.abs(pointerTarget.y - pointerCurrent.y) > 0.003;
        if (moved) {
          scheduleNext(step);
        } else {
          rafId = 0;
        }
      }
    };

    const wakeLoop = () => {
      if (disposed || rafId !== 0) return;
      lastTime = performance.now();
      scheduleNext(step);
    };

    const startRoll = (d1: number, d2: number) => {
      // Reset accent strip to warm champagne gold during flight
      accentMat.color.setHex(0xd9a84e);
      accentMat.emissive.setHex(0x8a5d10);
      accentMat.emissiveIntensity = 0.45;

      const yaws: [number, number] = [
        (Math.random() - 0.5) * 0.65,
        (Math.random() - 0.5) * 0.65,
      ];
      getFaceUpQuaternion(d1, yaws[0], dice[0].targetQuat);
      getFaceUpQuaternion(d2, yaws[1], dice[1].targetQuat);

      // Launch from opposite lower/side corners into the center arena
      const side = Math.random() > 0.5 ? 1 : -1;
      dice[0].pos.set(-1.75 * side, 1.85, 0.95);
      dice[0].vel.set(2.45 * side + (Math.random() - 0.5) * 0.9, 4.9 + Math.random() * 1.1, -1.65 + (Math.random() - 0.5) * 0.7);
      dice[0].angVel.set(9 + Math.random() * 5, 7 + Math.random() * 5, (Math.random() > 0.5 ? 1 : -1) * (8 + Math.random() * 4));
      dice[0].spinQuat.copy(dice[0].mesh.quaternion);

      dice[1].pos.set(1.65 * side, 2.05, 0.78);
      dice[1].vel.set(-2.35 * side + (Math.random() - 0.5) * 0.9, 5.4 + Math.random() * 1.1, -1.45 + (Math.random() - 0.5) * 0.7);
      dice[1].angVel.set(-(8 + Math.random() * 5), -(6 + Math.random() * 5), (Math.random() > 0.5 ? 1 : -1) * (9 + Math.random() * 4));
      dice[1].spinQuat.copy(dice[1].mesh.quaternion);

      rollElapsed = 0;
      isRolling = true;
      lastTime = performance.now();
      if (rafId !== 0) {
        window.cancelAnimationFrame(rafId);
        rafId = 0;
      }
      if (softwareTimerId !== 0) {
        window.clearTimeout(softwareTimerId);
        softwareTimerId = 0;
      }
      scheduleNext(step);
    };

    const setOutcomeGlow = (won: boolean | null) => {
      if (won === true) {
        accentMat.color.setHex(0x34d399);
        accentMat.emissive.setHex(0x059669);
        accentMat.emissiveIntensity = 0.85;
      } else if (won === false) {
        accentMat.color.setHex(0xf43f5e);
        accentMat.emissive.setHex(0xbe123c);
        accentMat.emissiveIntensity = 0.72;
      } else {
        accentMat.color.setHex(0xd9a84e);
        accentMat.emissive.setHex(0x8a5d10);
        accentMat.emissiveIntensity = 0.35;
      }
      renderOnce();
    };

    sceneApiRef.current = { startRoll, setOutcomeGlow };

    const handlePointerMove = (e: PointerEvent) => {
      const rect = renderer.domElement.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return;
      const nx = ((e.clientX - rect.left) / rect.width) * 2 - 1;
      const ny = ((e.clientY - rect.top) / rect.height) * 2 - 1;
      pointerTarget.x = Math.max(-1, Math.min(1, nx));
      pointerTarget.y = Math.max(-1, Math.min(1, ny));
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
        // Adjust distance cleanly on narrow phone screens so full arena stays in frame
        const aspectFactor = w / h < 1.25 ? (1.25 - w / h) * 3.1 : 0;
        baseCamPos.set(0, 6.2 + aspectFactor * 0.9, 5.25 + aspectFactor * 1.15);
        camera.updateProjectionMatrix();
        renderer.setSize(w, h, false);
        renderOnce();
      }
    });
    ro.observe(container);

    // Initial render
    setOutcomeGlow(wonState);
    renderOnce();

    return () => {
      disposed = true;
      sceneApiRef.current = null;
      if (rafId !== 0) window.cancelAnimationFrame(rafId);
      if (softwareTimerId !== 0) window.clearTimeout(softwareTimerId);
      ro.disconnect();
      renderer.domElement.removeEventListener('pointermove', handlePointerMove);
      renderer.domElement.removeEventListener('pointerleave', handlePointerLeave);
      disposableGeos.forEach((g) => g.dispose());
      disposableMats.forEach((m) => m.dispose());
      disposableTex.forEach((t) => t.dispose());
      envTarget.dispose();
      renderer.dispose();
      if (renderer.domElement.parentNode === container) {
        container.removeChild(renderer.domElement);
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (rollTrigger === lastTriggerRef.current) return;
    lastTriggerRef.current = rollTrigger;
    sceneApiRef.current?.startRoll(targetValues[0], targetValues[1]);
  }, [rollTrigger, targetValues]);

  useEffect(() => {
    sceneApiRef.current?.setOutcomeGlow(wonState);
  }, [wonState]);

  return (
    <div
      ref={mountRef}
      className="w-full h-full select-none touch-none cursor-grab active:cursor-grabbing"
      aria-label="ساحة النرد"
    />
  );
}
