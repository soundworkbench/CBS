import {
  isTerminalEncryptedHeader,
  isTerminalEncryptedJsonPayload,
  TERMINAL_ENCRYPTED_ERROR,
} from '../../../shared/drawingPreview';
import { viewerColors } from './viewer.theme';
import type { MutableRefObject } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { OBJLoader } from 'three/examples/jsm/loaders/OBJLoader.js';
import { STLLoader } from 'three/examples/jsm/loaders/STLLoader.js';
import { loadOcctEngine, OcctLoadError, type OcctTreeNode } from '../occtLoader.js';
import { fetchPlmVaultFileArrayBuffer } from '../plmApi.js';
import type {
  PlmFileMarkup,
  PlmMarkupAnchor,
  PlmMarkupCamera,
} from '../../../shared/plm/index.js';

export interface Plm3dViewerFileRef {
  fileId: string;
  fileName: string;
  sapCode: string;
  version?: string;
  lifecycle?: string;
  sizeBytes?: number;
  sha256?: string;
}

export type StandardView = 'iso' | 'front' | 'top' | 'right';
export type SectionAxis = 'x' | 'y' | 'z';

export interface ScenePartNode {
  id: string;
  name: string;
  colorHex: string;
  triangleCount: number;
  mesh: THREE.Mesh;
  edges: THREE.LineSegments;
  wireframe: THREE.Mesh;
  basePosition: THREE.Vector3;
  explodeDir: THREE.Vector3;
}

export interface TreeItemState {
  id: string;
  name: string;
  colorHex: string;
  triangleCount: number;
  visible: boolean;
}

export interface MeasureState {
  p1: THREE.Vector3 | null;
  p2: THREE.Vector3 | null;
}

export interface PendingMarkupDraft {
  anchor: PlmMarkupAnchor;
  camera: PlmMarkupCamera;
}

export interface ViewerSceneContext {
  renderer: THREE.WebGLRenderer;
  scene: THREE.Scene;
  camera: THREE.PerspectiveCamera;
  controls: OrbitControls;
  modelGroup: THREE.Group;
  helperGroup: THREE.Group;
  measureGroup: THREE.Group;
  gridHelper: THREE.GridHelper | null;
  clipPlane: THREE.Plane;
  sectionIndicator: THREE.Group;
  parts: ScenePartNode[];
  assemblyCenter: THREE.Vector3;
  assemblySize: THREE.Vector3;
  assemblyRadius: number;
  assemblyBox: THREE.Box3;
  cameraAnim: {
    startPos: THREE.Vector3;
    endPos: THREE.Vector3;
    startTarget: THREE.Vector3;
    endTarget: THREE.Vector3;
    startTime: number;
    durationMs: number;
  } | null;
}

import { is3dViewableFileName } from './fileTypes';
export { is3dViewableFileName };

const FALLBACK_PART_COLORS = [
  viewerColors.steel,
  viewerColors.indigo,
  viewerColors.slate,
  viewerColors.navy,
  viewerColors.cloud,
  viewerColors.muted,
];

export function detectDarkTheme(): boolean {
  if (typeof document !== 'undefined') {
    const htmlTheme =
      document.documentElement.dataset.theme ||
      document.body?.dataset?.theme ||
      document.querySelector<HTMLElement>('.cry-rd-root')?.dataset?.theme;
    if (htmlTheme === 'dark') return true;
    if (htmlTheme === 'light') return false;
    if (
      document.documentElement.classList.contains('dark') ||
      document.body?.classList.contains('dark')
    ) {
      return true;
    }
  }
  if (typeof window !== 'undefined' && typeof window.matchMedia === 'function') {
    return window.matchMedia('(prefers-color-scheme: dark)').matches;
  }
  return false;
}

function collectMeshNamesFromOcctTree(
  node: OcctTreeNode | undefined,
  nameByIndex: Map<number, string>,
): void {
  if (!node) return;
  if (Array.isArray(node.meshes) && node.name && node.name.trim()) {
    for (const idx of node.meshes) {
      if (!nameByIndex.has(idx)) {
        nameByIndex.set(idx, node.name.trim());
      }
    }
  }
  if (Array.isArray(node.children)) {
    for (const child of node.children) {
      collectMeshNamesFromOcctTree(child, nameByIndex);
    }
  }
}

function rgbArrayToHex(color: [number, number, number] | undefined, fallbackHex: string): string {
  if (!color || color.length < 3) return fallbackHex;
  const c = new THREE.Color();
  c.setRGB(
    Math.min(1, Math.max(0, color[0])),
    Math.min(1, Math.max(0, color[1])),
    Math.min(1, Math.max(0, color[2])),
  );
  // OCCT sometimes exports very dark linear colors; gently lift near-black for CAD readability
  const hsl = { h: 0, s: 0, l: 0 };
  c.getHSL(hsl);
  if (hsl.l < 0.14) {
    c.setHSL(hsl.h, Math.min(hsl.s, 0.45), 0.24);
  }
  return `#${c.getHexString()}`;
}

function getFileExtension(fileName: string): string {
  const m = /\.([a-z0-9]+)$/i.exec(fileName.trim());
  return m?.[1] ? `.${m[1].toLowerCase()}` : '';
}

export function disposeObject3D(obj: THREE.Object3D): void {
  obj.traverse((child) => {
    const mesh = child as THREE.Mesh;
    if (mesh.geometry && typeof mesh.geometry.dispose === 'function') {
      mesh.geometry.dispose();
    }
    const mat = mesh.material;
    if (Array.isArray(mat)) {
      mat.forEach((m) => m && typeof m.dispose === 'function' && m.dispose());
    } else if (mat && typeof mat.dispose === 'function') {
      mat.dispose();
    }
  });
}

function projectToScreen(
  point: THREE.Vector3,
  camera: THREE.Camera,
  width: number,
  height: number,
): { x: number; y: number; visible: boolean } {
  const v = point.clone().project(camera);
  const visible = v.z >= -1 && v.z <= 1;
  return {
    x: (v.x * 0.5 + 0.5) * width,
    y: (-v.y * 0.5 + 0.5) * height,
    visible,
  };
}

export function animateCamera(
  ctx: ViewerSceneContext,
  endPos: THREE.Vector3,
  endTarget: THREE.Vector3,
  durationMs = 420,
): void {
  ctx.cameraAnim = {
    startPos: ctx.camera.position.clone(),
    endPos: endPos.clone(),
    startTarget: ctx.controls.target.clone(),
    endTarget: endTarget.clone(),
    startTime: performance.now(),
    durationMs,
  };
}

export function applyCameraStandardView(
  ctx: ViewerSceneContext,
  view: StandardView,
  immediate = false,
): void {
  const center = ctx.assemblyCenter.clone();
  const dist = Math.max(ctx.assemblyRadius * 3.35, 55);
  let dir = new THREE.Vector3(1, 0.72, 1.05).normalize();
  if (view === 'front') dir = new THREE.Vector3(0, 0, 1);
  else if (view === 'top') dir = new THREE.Vector3(0, 1, 0.001).normalize();
  else if (view === 'right') dir = new THREE.Vector3(1, 0, 0);

  const pos = center.clone().add(dir.multiplyScalar(dist));
  if (immediate) {
    ctx.cameraAnim = null;
    ctx.camera.position.copy(pos);
    ctx.controls.target.copy(center);
    ctx.controls.update();
  } else {
    animateCamera(ctx, pos, center, 400);
  }
}

export function syncSceneTheme(ctx: ViewerSceneContext, isDark: boolean): void {
  ctx.scene.background = new THREE.Color(isDark ? viewerColors.dark : viewerColors.light);
  if (ctx.gridHelper) {
    const mats = Array.isArray(ctx.gridHelper.material)
      ? ctx.gridHelper.material
      : [ctx.gridHelper.material];
    mats.forEach((m) => {
      if ('opacity' in m) {
        (m as THREE.Material).opacity = isDark ? 0.22 : 0.32;
        (m as THREE.Material).transparent = true;
      }
    });
  }
}

export function syncMeasurementObjects(
  ctx: ViewerSceneContext,
  measurePoints: MeasureState,
  isDark: boolean,
): void {
  disposeObject3D(ctx.measureGroup);
  ctx.measureGroup.clear();

  const { p1, p2 } = measurePoints;
  const dotRadius = Math.max(ctx.assemblyRadius * 0.017, 0.9);
  const makeDot = (pt: THREE.Vector3) => {
    const geom = new THREE.SphereGeometry(dotRadius, 18, 18);
    const mat = new THREE.MeshBasicMaterial({
      color: isDark ? 0xc4b5fd : 0x170057,
      depthTest: false,
    });
    const sphere = new THREE.Mesh(geom, mat);
    sphere.position.copy(pt);
    sphere.renderOrder = 20;
    return sphere;
  };

  if (p1) ctx.measureGroup.add(makeDot(p1));
  if (p2) ctx.measureGroup.add(makeDot(p2));
  if (p1 && p2) {
    const lineGeom = new THREE.BufferGeometry().setFromPoints([p1, p2]);
    const lineMat = new THREE.LineBasicMaterial({
      color: isDark ? 0xc4b5fd : 0x170057,
      depthTest: false,
    });
    const line = new THREE.Line(lineGeom, lineMat);
    line.renderOrder = 19;
    ctx.measureGroup.add(line);
  }
}

export function syncExplodeOffsets(
  ctx: ViewerSceneContext,
  explodeOpen: boolean,
  explodePct: number,
): void {
  const factor = (explodeOpen ? explodePct : 0) / 100;
  const travel = ctx.assemblyRadius * 0.72 * factor;
  for (const part of ctx.parts) {
    const targetPos = part.basePosition.clone().addScaledVector(part.explodeDir, travel);
    part.mesh.position.copy(targetPos);
    part.edges.position.copy(targetPos);
    part.wireframe.position.copy(targetPos);
  }
}

export function syncWireframeAndSelection(
  ctx: ViewerSceneContext,
  showWireframe: boolean,
  selectedPartId: string | null,
  isDark: boolean,
): void {
  for (const part of ctx.parts) {
    part.wireframe.visible = showWireframe && part.mesh.visible;
    const mat = part.mesh.material as THREE.MeshStandardMaterial;
    if (selectedPartId && part.id === selectedPartId) {
      mat.emissive.set(isDark ? viewerColors.highlightDark : viewerColors.highlightLight);
      mat.emissiveIntensity = isDark ? 0.35 : 0.22;
    } else {
      mat.emissive.set(viewerColors.black);
      mat.emissiveIntensity = 0;
    }
  }
}

export function syncSectionClipping(
  ctx: ViewerSceneContext,
  sectionOpen: boolean,
  sectionAxis: SectionAxis,
  sectionRatio: number,
  sectionFlip: boolean,
): void {
  const { clipPlane, sectionIndicator, assemblyBox, assemblyCenter, assemblySize, parts } = ctx;

  if (!sectionOpen) {
    sectionIndicator.visible = false;
    for (const part of parts) {
      (part.mesh.material as THREE.Material).clippingPlanes = [];
      (part.edges.material as THREE.Material).clippingPlanes = [];
      (part.wireframe.material as THREE.Material).clippingPlanes = [];
    }
    return;
  }

  const pad = 2;
  const minVal = assemblyBox.min[sectionAxis] - pad;
  const maxVal = assemblyBox.max[sectionAxis] + pad;
  const coord = minVal + (maxVal - minVal) * sectionRatio;

  const normal = new THREE.Vector3(
    sectionAxis === 'x' ? 1 : 0,
    sectionAxis === 'y' ? 1 : 0,
    sectionAxis === 'z' ? 1 : 0,
  );
  if (sectionFlip) {
    normal.negate();
    clipPlane.set(normal, coord);
  } else {
    clipPlane.set(normal, -coord);
  }

  const activePlanes = [clipPlane];
  for (const part of parts) {
    (part.mesh.material as THREE.Material).clippingPlanes = activePlanes;
    (part.edges.material as THREE.Material).clippingPlanes = activePlanes;
    (part.wireframe.material as THREE.Material).clippingPlanes = activePlanes;
  }

  sectionIndicator.visible = true;
  const planeW = Math.max(assemblySize.x, assemblySize.y, assemblySize.z) * 1.05;
  sectionIndicator.scale.set(planeW, planeW, 1);
  sectionIndicator.position.copy(assemblyCenter);
  sectionIndicator.position[sectionAxis] = coord;
  sectionIndicator.rotation.set(0, 0, 0);
  if (sectionAxis === 'x') {
    sectionIndicator.rotation.y = Math.PI / 2;
  } else if (sectionAxis === 'y') {
    sectionIndicator.rotation.x = -Math.PI / 2;
  }
}

export interface MountViewerSceneOptions {
  container: HTMLDivElement;
  fileId: string;
  fileName: string;
  assetBaseUrl?: string;
  modelUrl?: string;
  initialIsDark: boolean;
  sceneRef: MutableRefObject<ViewerSceneContext | null>;
  pinDomRefs: MutableRefObject<Map<string, HTMLButtonElement>>;
  pendingPinDomRef: MutableRefObject<HTMLDivElement | null>;
  measureBadgeDomRef: MutableRefObject<HTMLDivElement | null>;
  markupsRef: MutableRefObject<PlmFileMarkup[]>;
  pendingDraftRef: MutableRefObject<PendingMarkupDraft | null>;
  measureOpenRef: MutableRefObject<boolean>;
  addMarkupModeRef: MutableRefObject<boolean>;
  measurePointsRef: MutableRefObject<MeasureState>;
  sectionActiveRef: MutableRefObject<boolean>;
  onLoadingStage: (stage: string) => void;
  onLoadingChange: (loading: boolean) => void;
  onError: (msg: string | null) => void;
  onActiveViewChange: (view: StandardView | null) => void;
  onPendingDraft: (draft: PendingMarkupDraft) => void;
  onMeasureHit: (point: THREE.Vector3) => void;
  onPartPick: (partId: string) => void;
  onModelLoaded: (payload: {
    dims: { x: number; y: number; z: number };
    bounds: { min: [number, number, number]; max: [number, number, number] };
    treeItems: TreeItemState[];
  }) => void;
}

export function mountViewerScene(options: MountViewerSceneOptions): () => void {
  const {
    container,
    fileId,
    fileName,
    assetBaseUrl,
    modelUrl,
    initialIsDark,
    sceneRef,
    pinDomRefs,
    pendingPinDomRef,
    measureBadgeDomRef,
    markupsRef,
    pendingDraftRef,
    measureOpenRef,
    addMarkupModeRef,
    measurePointsRef,
    sectionActiveRef,
    onLoadingStage,
    onLoadingChange,
    onError,
    onActiveViewChange,
    onPendingDraft,
    onMeasureHit,
    onPartPick,
    onModelLoaded,
  } = options;

  let cancelled = false;
  let rafId = 0;

  onLoadingChange(true);
  onError(null);
  onLoadingStage('正在初始化 WebGL 渲染引擎…');

  const width = Math.max(container.clientWidth || 800, 320);
  const height = Math.max(container.clientHeight || 540, 300);

  let renderer: THREE.WebGLRenderer;
  try {
    renderer = new THREE.WebGLRenderer({
      antialias: true,
      alpha: false,
      preserveDrawingBuffer: true,
      powerPreference: 'high-performance',
    });
  } catch {
    onLoadingChange(false);
    onError('无法启动三维渲染。请检查浏览器是否支持硬件加速，或返回图档仓下载原文件。');
    return () => {};
  }

  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.setSize(width, height);
  renderer.localClippingEnabled = true;
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.06;
  renderer.domElement.className = 'plm-3d-canvas';
  renderer.domElement.setAttribute('data-plm-3d-canvas', 'true');
  container.innerHTML = '';
  container.appendChild(renderer.domElement);

  const scene = new THREE.Scene();
  scene.background = new THREE.Color(initialIsDark ? viewerColors.dark : viewerColors.light);

  const camera = new THREE.PerspectiveCamera(40, width / height, 0.1, 20000);
  camera.position.set(160, 120, 180);

  const controls = new OrbitControls(camera, renderer.domElement);
  controls.enableDamping = true;
  controls.dampingFactor = 0.08;
  controls.rotateSpeed = 0.78;
  controls.panSpeed = 0.85;
  controls.zoomSpeed = 1.05;

  // Soft studio 3-point CAD lighting
  const hemiLight = new THREE.HemisphereLight(0xffffff, 0x94a3b8, 0.92);
  hemiLight.position.set(0, 300, 0);
  scene.add(hemiLight);

  const keyLight = new THREE.DirectionalLight(0xffffff, 1.15);
  keyLight.position.set(180, 260, 220);
  scene.add(keyLight);

  const fillLight = new THREE.DirectionalLight(0xe2e8f0, 0.65);
  fillLight.position.set(-200, 110, -140);
  scene.add(fillLight);

  const rimLight = new THREE.DirectionalLight(0xc7d2fe, 0.45);
  rimLight.position.set(0, -180, -200);
  scene.add(rimLight);

  const modelGroup = new THREE.Group();
  const helperGroup = new THREE.Group();
  const measureGroup = new THREE.Group();
  scene.add(modelGroup, helperGroup, measureGroup);

  const clipPlane = new THREE.Plane(new THREE.Vector3(0, 0, 1), 0);

  // Translucent visual section plane indicator
  const sectionIndicator = new THREE.Group();
  const indGeom = new THREE.PlaneGeometry(1, 1);
  const indMat = new THREE.MeshBasicMaterial({
    color: 0x4f46e5,
    transparent: true,
    opacity: 0.06,
    side: THREE.DoubleSide,
    depthWrite: false,
  });
  const indMesh = new THREE.Mesh(indGeom, indMat);
  const indEdges = new THREE.LineSegments(
    new THREE.EdgesGeometry(indGeom),
    new THREE.LineBasicMaterial({ color: 0x6366f1, transparent: true, opacity: 0.6 }),
  );
  sectionIndicator.add(indMesh, indEdges);
  sectionIndicator.visible = false;
  helperGroup.add(sectionIndicator);

  const ctxObj: ViewerSceneContext = {
    renderer,
    scene,
    camera,
    controls,
    modelGroup,
    helperGroup,
    measureGroup,
    gridHelper: null,
    clipPlane,
    sectionIndicator,
    parts: [],
    assemblyCenter: new THREE.Vector3(),
    assemblySize: new THREE.Vector3(100, 100, 100),
    assemblyRadius: 60,
    assemblyBox: new THREE.Box3(
      new THREE.Vector3(-50, -50, -50),
      new THREE.Vector3(50, 50, 50),
    ),
    cameraAnim: null,
  };
  sceneRef.current = ctxObj;

  const onControlStart = () => {
    ctxObj.cameraAnim = null;
    onActiveViewChange(null);
  };
  controls.addEventListener('start', onControlStart);

  // Surface Raycaster click handler (2-point measurement + 3D markup placement + part pick)
  const raycaster = new THREE.Raycaster();
  let pointerDownPos: { x: number; y: number } | null = null;

  const onPointerDown = (e: PointerEvent) => {
    if (e.button !== 0) return;
    pointerDownPos = { x: e.clientX, y: e.clientY };
  };

  const onPointerUp = (e: PointerEvent) => {
    if (!pointerDownPos || e.button !== 0) return;
    const dx = e.clientX - pointerDownPos.x;
    const dy = e.clientY - pointerDownPos.y;
    pointerDownPos = null;
    if (Math.hypot(dx, dy) > 5) return;

    const rect = renderer.domElement.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;
    const ndc = new THREE.Vector2(
      ((e.clientX - rect.left) / rect.width) * 2 - 1,
      -((e.clientY - rect.top) / rect.height) * 2 + 1,
    );
    raycaster.setFromCamera(ndc, camera);

    const visibleMeshes = ctxObj.parts
      .filter((p) => p.mesh.visible)
      .map((p) => p.mesh);
    const hits = raycaster.intersectObjects(visibleMeshes, false).filter((hit) => {
      if (!sectionActiveRef.current) return true;
      return ctxObj.clipPlane.distanceToPoint(hit.point) >= -0.05;
    });

    if (hits.length === 0) return;
    const hit = hits[0]!;
    const hitPoint = hit.point;

    if (addMarkupModeRef.current) {
      const anchor: PlmMarkupAnchor = {
        x: Number(hitPoint.x.toFixed(2)),
        y: Number(hitPoint.y.toFixed(2)),
        z: Number(hitPoint.z.toFixed(2)),
      };
      const cam: PlmMarkupCamera = {
        pos: [
          Number(camera.position.x.toFixed(2)),
          Number(camera.position.y.toFixed(2)),
          Number(camera.position.z.toFixed(2)),
        ],
        target: [
          Number(controls.target.x.toFixed(2)),
          Number(controls.target.y.toFixed(2)),
          Number(controls.target.z.toFixed(2)),
        ],
      };
      onPendingDraft({ anchor, camera: cam });
      return;
    }

    if (measureOpenRef.current) {
      onMeasureHit(hitPoint.clone());
      return;
    }

    const matchedPart = ctxObj.parts.find((p) => p.mesh === hit.object);
    if (matchedPart) {
      onPartPick(matchedPart.id);
    }
  };

  renderer.domElement.addEventListener('pointerdown', onPointerDown);
  renderer.domElement.addEventListener('pointerup', onPointerUp);

  const resizeObserver = new ResizeObserver((entries) => {
    const entry = entries[0];
    if (!entry) return;
    const w = Math.max(Math.floor(entry.contentRect.width), 200);
    const h = Math.max(Math.floor(entry.contentRect.height), 200);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    renderer.setSize(w, h);
  });
  resizeObserver.observe(container);

  const renderLoop = (now: number) => {
    if (cancelled) return;
    rafId = requestAnimationFrame(renderLoop);

    if (ctxObj.cameraAnim) {
      const anim = ctxObj.cameraAnim;
      const t = Math.min(1, (now - anim.startTime) / anim.durationMs);
      const eased = 1 - Math.pow(1 - t, 3);
      camera.position.lerpVectors(anim.startPos, anim.endPos, eased);
      controls.target.lerpVectors(anim.startTarget, anim.endTarget, eased);
      if (t >= 1) {
        ctxObj.cameraAnim = null;
      }
    }

    controls.update();
    renderer.render(scene, camera);

    const cw = renderer.domElement.clientWidth || width;
    const ch = renderer.domElement.clientHeight || height;

    for (const mkp of markupsRef.current) {
      const el = pinDomRefs.current.get(mkp.markupNo);
      if (!el) continue;
      const proj = projectToScreen(
        new THREE.Vector3(mkp.anchor.x, mkp.anchor.y, mkp.anchor.z),
        camera,
        cw,
        ch,
      );
      if (!proj.visible || proj.x < -30 || proj.x > cw + 30 || proj.y < -30 || proj.y > ch + 30) {
        el.style.opacity = '0';
        el.style.pointerEvents = 'none';
      } else {
        el.style.opacity = '1';
        el.style.pointerEvents = 'auto';
        el.style.transform = `translate3d(${proj.x.toFixed(1)}px, ${proj.y.toFixed(1)}px, 0) translate(-50%, -50%)`;
      }
    }

    const pDraft = pendingDraftRef.current;
    const pEl = pendingPinDomRef.current;
    if (pEl) {
      if (pDraft) {
        const proj = projectToScreen(
          new THREE.Vector3(pDraft.anchor.x, pDraft.anchor.y, pDraft.anchor.z),
          camera,
          cw,
          ch,
        );
        pEl.style.opacity = proj.visible ? '1' : '0';
        pEl.style.transform = `translate3d(${proj.x.toFixed(1)}px, ${proj.y.toFixed(1)}px, 0) translate(-50%, -50%)`;
      } else {
        pEl.style.opacity = '0';
      }
    }

    const mEl = measureBadgeDomRef.current;
    const mp = measurePointsRef.current;
    if (mEl) {
      if (mp.p1 && mp.p2) {
        const mid = mp.p1.clone().add(mp.p2).multiplyScalar(0.5);
        const proj = projectToScreen(mid, camera, cw, ch);
        mEl.style.opacity = proj.visible ? '1' : '0';
        mEl.style.transform = `translate3d(${proj.x.toFixed(1)}px, ${(proj.y - 16).toFixed(1)}px, 0) translate(-50%, -100%)`;
      } else {
        mEl.style.opacity = '0';
      }
    }
  };
  rafId = requestAnimationFrame(renderLoop);

  // Async binary load + geometry parse
  (async () => {
    let failure = '模型下载失败。请重新加载，或返回图档仓确认文件是否可用。';
    try {
      onLoadingStage('正在下载受控三维图档…');
      let arrayBuffer: ArrayBuffer;
      if (modelUrl) {
        const r = await fetch(modelUrl, { credentials: 'same-origin' });
        if (!r.ok) throw new Error(`模型下载失败 (${r.status})`);
        if (r.headers.get('X-RD-Preview-Encrypted') === 'terminal-lock') {
          if (!cancelled) {
            onLoadingChange(false);
            onError(TERMINAL_ENCRYPTED_ERROR);
          }
          return;
        }
        arrayBuffer = await r.arrayBuffer();
      } else {
        arrayBuffer = await fetchPlmVaultFileArrayBuffer(fileId);
      }
      if (cancelled) return;

      if (isTerminalEncryptedHeader(arrayBuffer) || isTerminalEncryptedJsonPayload(arrayBuffer)) {
        onLoadingChange(false);
        onError(TERMINAL_ENCRYPTED_ERROR);
        return;
      }

      failure = '无法解析三维模型。请确认文件格式受支持且内容完整，或返回图档仓下载原文件。';
      const ext = getFileExtension(fileName);
      const builtGeometries: Array<{
        name: string;
        geometry: THREE.BufferGeometry;
        colorHex: string;
      }> = [];

      if (ext === '.step' || ext === '.stp' || ext === '.iges' || ext === '.igs' || ext === '.brep') {
        onLoadingStage('正在加载本地 OpenCASCADE WebAssembly 内核…');
        const occt = await loadOcctEngine(assetBaseUrl);
        if (cancelled) return;

        onLoadingStage('正在解析 B-Rep 实体几何与装配结构…');
        const bytes = new Uint8Array(arrayBuffer);
        const parsed =
          ext === '.iges' || ext === '.igs'
            ? occt.ReadIgesFile(bytes, null)
            : ext === '.brep'
              ? occt.ReadBrepFile(bytes, null)
              : occt.ReadStepFile(bytes, null);

        if (!parsed || !parsed.success || !Array.isArray(parsed.meshes) || parsed.meshes.length === 0) {
          throw new Error('未能从 CAD 文件中解析出有效三维实体，请确认文件为标准 STEP/IGES/BREP 格式');
        }

        const treeNameMap = new Map<number, string>();
        collectMeshNamesFromOcctTree(parsed.root, treeNameMap);

        parsed.meshes.forEach((m, idx) => {
          const posArr = m.attributes?.position?.array;
          if (!posArr || posArr.length < 9) return;
          const geom = new THREE.BufferGeometry();
          geom.setAttribute(
            'position',
            new THREE.Float32BufferAttribute(Float32Array.from(posArr), 3),
          );
          if (m.attributes?.normal?.array?.length) {
            geom.setAttribute(
              'normal',
              new THREE.Float32BufferAttribute(Float32Array.from(m.attributes.normal.array), 3),
            );
          }
          if (m.index?.array?.length) {
            geom.setIndex(Array.from(m.index.array));
          }
          if (!geom.attributes.normal) {
            geom.computeVertexNormals();
          }
          geom.computeBoundingBox();

          const name =
            (m.name && m.name.trim()) ||
            treeNameMap.get(idx) ||
            `实体部件_${idx + 1}`;
          const fallbackHex = FALLBACK_PART_COLORS[idx % FALLBACK_PART_COLORS.length]!;
          const colorHex = rgbArrayToHex(m.color, fallbackHex);
          builtGeometries.push({ name, geometry: geom, colorHex });
        });
      } else if (ext === '.stl') {
        onLoadingStage('正在解析 STL 三角网格…');
        const loader = new STLLoader();
        const geom = loader.parse(arrayBuffer);
        if (!geom.attributes.normal) geom.computeVertexNormals();
        geom.computeBoundingBox();
        builtGeometries.push({
          name: fileName.replace(/\.stl$/i, ''),
          geometry: geom,
          colorHex: FALLBACK_PART_COLORS[0]!,
        });
      } else if (ext === '.obj') {
        onLoadingStage('正在解析 OBJ 三维网格…');
        const text = new TextDecoder('utf-8').decode(arrayBuffer);
        const loader = new OBJLoader();
        const objGroup = loader.parse(text);
        let objIdx = 0;
        objGroup.traverse((child) => {
          const mesh = child as THREE.Mesh;
          if (mesh.isMesh && mesh.geometry) {
            const geom = mesh.geometry.clone();
            if (!geom.attributes.normal) geom.computeVertexNormals();
            geom.computeBoundingBox();
            builtGeometries.push({
              name: mesh.name?.trim() || `OBJ_部件_${objIdx + 1}`,
              geometry: geom,
              colorHex: FALLBACK_PART_COLORS[objIdx % FALLBACK_PART_COLORS.length]!,
            });
            objIdx++;
          }
        });
        disposeObject3D(objGroup);
      } else {
        throw new Error(`暂不支持在线三维预览的文件格式：${ext || fileName}`);
      }

      if (cancelled) {
        builtGeometries.forEach((g) => g.geometry.dispose());
        return;
      }
      if (builtGeometries.length === 0) {
        throw new Error('模型中不包含可渲染的三维几何面片');
      }

      failure = '无法显示三维模型。请重新加载，或返回图档仓下载原文件。';
      const assemblyBox = new THREE.Box3();
      builtGeometries.forEach((item) => {
        item.geometry.computeBoundingBox();
        if (item.geometry.boundingBox) {
          assemblyBox.union(item.geometry.boundingBox);
        }
      });
      const assemblyCenter = new THREE.Vector3();
      const assemblySize = new THREE.Vector3();
      assemblyBox.getCenter(assemblyCenter);
      assemblyBox.getSize(assemblySize);
      const assemblyRadius = Math.max(assemblySize.length() * 0.5, 10);

      const parts: ScenePartNode[] = builtGeometries.map((item, idx) => {
        const mat = new THREE.MeshStandardMaterial({
          color: new THREE.Color(item.colorHex),
          metalness: 0.22,
          roughness: 0.42,
          side: THREE.DoubleSide,
          polygonOffset: true,
          polygonOffsetFactor: 1,
          polygonOffsetUnits: 1,
        });
        const mesh = new THREE.Mesh(item.geometry, mat);
        mesh.name = item.name;

        const edgesGeom = new THREE.EdgesGeometry(item.geometry, 26);
        const edgesMat = new THREE.LineBasicMaterial({
          color: 0x0f172a,
          transparent: true,
          opacity: 0.26,
        });
        const edges = new THREE.LineSegments(edgesGeom, edgesMat);

        const wireMat = new THREE.MeshBasicMaterial({
          color: 0x6366f1,
          wireframe: true,
          transparent: true,
          opacity: 0.35,
        });
        const wireframe = new THREE.Mesh(item.geometry, wireMat);
        wireframe.visible = false;

        modelGroup.add(mesh, edges, wireframe);

        const partCenter = new THREE.Vector3();
        item.geometry.boundingBox?.getCenter(partCenter);
        const explodeDir = partCenter.clone().sub(assemblyCenter);
        if (explodeDir.lengthSq() < 1e-4) {
          const angle = (idx / Math.max(builtGeometries.length, 1)) * Math.PI * 2;
          explodeDir.set(Math.cos(angle), 0.35, Math.sin(angle));
        }
        explodeDir.normalize();

        const triCount = item.geometry.index
          ? Math.floor(item.geometry.index.count / 3)
          : Math.floor((item.geometry.attributes.position?.count ?? 0) / 3);

        return {
          id: `part-${idx}`,
          name: item.name,
          colorHex: item.colorHex,
          triangleCount: triCount,
          mesh,
          edges,
          wireframe,
          basePosition: mesh.position.clone(),
          explodeDir,
        };
      });

      const gridSize = Math.ceil((assemblyRadius * 3.8) / 20) * 20;
      const grid = new THREE.GridHelper(
        Math.max(gridSize, 120),
        20,
        0x94a3b8,
        0xcbd5e1,
      );
      grid.position.set(
        assemblyCenter.x,
        assemblyBox.min.y - Math.max(assemblySize.y * 0.04, 2),
        assemblyCenter.z,
      );
      const gridMats = Array.isArray(grid.material) ? grid.material : [grid.material];
      gridMats.forEach((m) => {
        m.transparent = true;
        m.opacity = initialIsDark ? 0.22 : 0.32;
      });
      helperGroup.add(grid);

      ctxObj.parts = parts;
      ctxObj.gridHelper = grid;
      ctxObj.assemblyBox = assemblyBox;
      ctxObj.assemblyCenter = assemblyCenter;
      ctxObj.assemblySize = assemblySize;
      ctxObj.assemblyRadius = assemblyRadius;

      camera.near = Math.max(assemblyRadius * 0.002, 0.05);
      camera.far = Math.max(assemblyRadius * 80, 5000);
      camera.updateProjectionMatrix();

      const isoDist = Math.max(assemblyRadius * 3.35, 55);
      const isoDir = new THREE.Vector3(1, 0.72, 1.05).normalize();
      camera.position.copy(assemblyCenter).addScaledVector(isoDir, isoDist);
      controls.target.copy(assemblyCenter);
      controls.update();

      onModelLoaded({
        dims: {
          x: Number(assemblySize.x.toFixed(1)),
          y: Number(assemblySize.y.toFixed(1)),
          z: Number(assemblySize.z.toFixed(1)),
        },
        bounds: {
          min: [assemblyBox.min.x, assemblyBox.min.y, assemblyBox.min.z],
          max: [assemblyBox.max.x, assemblyBox.max.y, assemblyBox.max.z],
        },
        treeItems: parts.map((p) => ({
          id: p.id,
          name: p.name,
          colorHex: p.colorHex,
          triangleCount: p.triangleCount,
          visible: true,
        })),
      });
      onActiveViewChange('iso');
      onLoadingChange(false);
    } catch (err) {
      if (cancelled) return;
      onLoadingChange(false);
      onError(err instanceof OcctLoadError ? err.message : failure);
    }
  })();

  return () => {
    cancelled = true;
    cancelAnimationFrame(rafId);
    resizeObserver.disconnect();
    controls.removeEventListener('start', onControlStart);
    renderer.domElement.removeEventListener('pointerdown', onPointerDown);
    renderer.domElement.removeEventListener('pointerup', onPointerUp);
    controls.dispose();
    disposeObject3D(scene);
    renderer.dispose();
    if (renderer.domElement.parentNode === container) {
      container.removeChild(renderer.domElement);
    }
    sceneRef.current = null;
  };
}
