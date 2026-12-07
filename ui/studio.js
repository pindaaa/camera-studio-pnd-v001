// Camera Studio — interface de direção de câmera para maquetes 3D (Three.js + HyperFrames).
import * as THREE from "three";
import { RoundedBoxGeometry } from "../vendor/RoundedBoxGeometry.js";
import * as RT from "../runtime/plan-runtime.js";
import { exportInBrowser } from "./browser-export.js";
import { createVCam } from "./vcam.js";

// ---------- utilidades ----------
const $ = (s, el = document) => el.querySelector(s);
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const round3 = (x) => Math.round(x * 1000) / 1000;
const r3 = (v) => v.map(round3);
const pad = (n) => String(n).padStart(2, "0");
const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
const fmtT = (t) => t.toFixed(2).padStart(5, "0");
const fmtS = (t) => String(Math.round(t * 100) / 100);
const LOOK_COLORS = ["#4cc2ff", "#ffb020", "#3ddc97", "#c56cf0", "#ff8a65", "#f6e58d", "#7ed6df"];
function el(tag, cls, text) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text != null) e.textContent = text;
  return e;
}
function toast(msg, ms = 2200) {
  const t = $("#toast");
  t.textContent = msg;
  t.classList.remove("hidden");
  clearTimeout(toast._t);
  toast._t = setTimeout(() => t.classList.add("hidden"), ms);
}

// ---------- estado ----------
const S = {
  mode: "local", // "local" (server.cjs) | "static" (GitHub Pages / online)
  project: null,
  projects: [],
  sceneMod: null,
  sceneInfo: null,
  world: null,
  plan: null,
  time: 0,
  playing: false,
  camMode: "plan",
  free: { pos: new THREE.Vector3(), tgt: new THREE.Vector3(), mm: 35 },
  selKey: null,
  selLook: null,
  selToggle: null,
  dirty: false,
  undo: [],
  redo: [],
  zoom: 1,
  pathDirty: true,
  pathShot: -1,
  inspShot: -1,
  hiddenInMap: [],
  lastPose: null,
  needsRender: true,
  exportingId: null,
  exportTimer: null,
  lastBrowserExport: null,
  lastPlayheadText: ""
};
const markDirty = () => {
  S.needsRender = true;
};
function disposeObject(root) {
  if (!root) return;
  const mats = new Set();
  const texs = new Set();
  root.traverse((o) => {
    if (o.geometry) o.geometry.dispose();
    const list = Array.isArray(o.material) ? o.material : o.material ? [o.material] : [];
    for (const m of list) {
      mats.add(m);
      for (const v of Object.values(m)) {
        if (v && v.isTexture) texs.add(v);
      }
    }
  });
  texs.forEach((t) => t.dispose());
  mats.forEach((m) => m.dispose());
}

// ---------- renderer ----------
const wrap = $("#canvasWrap");
const glCanvas = $("#gl");
const overlay = $("#overlay");
const octx = overlay.getContext("2d");
const renderer = new THREE.WebGLRenderer({ canvas: glCanvas, antialias: true });
renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.75));
const camera = new THREE.PerspectiveCamera(40, 1, 0.03, 200);
camera.layers.set(0);
const mapCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.1, 80);
mapCam.layers.enable(1);
const view = { w: 1, h: 1, frame: { x: 0, y: 0, w: 1, h: 1 }, map: null };

function resize() {
  const r = wrap.getBoundingClientRect();
  view.w = Math.max(50, r.width);
  view.h = Math.max(50, r.height);
  renderer.setSize(view.w, view.h, false);
  const dpr = renderer.getPixelRatio();
  overlay.width = Math.round(view.w * dpr);
  overlay.height = Math.round(view.h * dpr);
  octx.setTransform(dpr, 0, 0, dpr, 0, 0);
  buildTimeline();
  markDirty();
}
new ResizeObserver(resize).observe(wrap);
new ResizeObserver(() => buildTimeline()).observe($("#tlScroll"));

// Ajudantes visíveis só no mini-mapa (layer 1)
const helpers = new THREE.Group();
const gizmo = new THREE.Group();
const helperMat = (color) => new THREE.MeshBasicMaterial({ color, depthTest: false, transparent: true });
const gizmoBody = new THREE.Mesh(new THREE.ConeGeometry(0.16, 0.34, 4), helperMat(0xff4d6d));
gizmoBody.rotation.x = -Math.PI / 2;
gizmoBody.position.z = 0.17;
gizmoBody.renderOrder = 20;
gizmo.add(gizmoBody);
const aimLine = new THREE.Line(
  new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(), new THREE.Vector3()]),
  new THREE.LineBasicMaterial({ color: 0xff4d6d, depthTest: false, transparent: true })
);
aimLine.renderOrder = 19;
const tgtDot = new THREE.Mesh(new THREE.SphereGeometry(0.06, 12, 8), helperMat(0xff4d6d));
tgtDot.renderOrder = 20;
let pathGroup = new THREE.Group();
const targetMarkers = new THREE.Group();
helpers.add(gizmo, aimLine, tgtDot, pathGroup, targetMarkers);
const onLayer1 = (o) => {
  o.traverse((c) => c.layers.set(1));
  return o;
};
onLayer1(helpers);

// ---------- plano: helpers ----------
const total = () => RT.planDuration(S.plan);
const fps = () => S.plan.fps || 30;
const snapFrame = (t) => Math.round(t * fps()) / fps();
const targetIds = () => [...Object.keys(S.sceneInfo.lookTargets || {}), "camera"];
function targetLabel(id) {
  if (id === "camera") return "Câmera";
  return (S.sceneInfo.lookTargets[id] && S.sceneInfo.lookTargets[id].label) || id;
}
function targetColor(id) {
  const i = targetIds().indexOf(id);
  return LOOK_COLORS[(i < 0 ? 0 : i) % LOOK_COLORS.length];
}
function ensureActions() {
  S.plan.actions = S.plan.actions || {};
  S.plan.actions.look = S.plan.actions.look || [];
  S.plan.actions.toggles = S.plan.actions.toggles || {};
  for (const t of S.sceneInfo.toggles || []) S.plan.actions.toggles[t.id] = S.plan.actions.toggles[t.id] || [];
}
const sortKeys = (shot) => shot.keys.sort((a, b) => a.t - b.t);
function freeKeyTime(shot, key, desiredT) {
  const step = 1 / fps();
  const tol = step * 0.45;
  const base = round3(snapFrame(clamp(desiredT, 0, shot.duration)));
  const taken = (t) => shot.keys.some((other) => other !== key && Math.abs(other.t - t) <= tol);
  if (!taken(base)) return base;
  for (let n = 1; n <= Math.ceil(shot.duration / step) + 2; n++) {
    const up = round3(clamp(base + n * step, 0, shot.duration));
    if (!taken(up)) return up;
    const dn = round3(clamp(base - n * step, 0, shot.duration));
    if (!taken(dn)) return dn;
  }
  return base;
}
const curShotIndex = () => RT.locateShot(S.plan, S.time).index;

function currentPose() {
  if (S.camMode === "free") {
    return { pos: S.free.pos.toArray(), tgt: S.free.tgt.toArray(), mm: S.free.mm };
  }
  return RT.evalCamera(S.plan, S.time);
}

function enterFree() {
  if (S.camMode === "free") return;
  const c = RT.evalCamera(S.plan, S.time);
  S.free.pos.fromArray(c.pos);
  S.free.tgt.fromArray(c.tgt);
  S.free.mm = c.mm;
  S.camMode = "free";
  if (S.playing) setPlaying(false);
  updateBadge();
  markDirty();
}
function exitFree() {
  if (S.camMode !== "free") return;
  S.camMode = "plan";
  updateBadge();
  markDirty();
}
function updateBadge() {
  const b = $("#camBadge");
  if (S.camMode === "free") {
    const loc = RT.locateShot(S.plan, S.time);
    const mobile = window.matchMedia("(max-width: 960px)").matches;
    b.textContent = mobile
      ? `Câmera solta · S${pad(loc.index + 1)} ${fmtT(loc.local)}s`
      : `Câmera solta · K grava keyframe em S${pad(loc.index + 1)} ${fmtT(loc.local)}s · Esc descarta`;
    b.classList.remove("hidden");
  } else b.classList.add("hidden");
}

// ---------- histórico / salvar ----------
function pushHistory() {
  S.undo.push(JSON.stringify(S.plan));
  if (S.undo.length > 150) S.undo.shift();
  S.redo.length = 0;
}
function clearSel() {
  S.selKey = S.selLook = S.selToggle = null;
}
function undo() {
  if (!S.undo.length) return toast("Nada para desfazer");
  S.redo.push(JSON.stringify(S.plan));
  S.plan = JSON.parse(S.undo.pop());
  clearSel();
  exitFree();
  changed();
}
function redo() {
  if (!S.redo.length) return toast("Nada para refazer");
  S.undo.push(JSON.stringify(S.plan));
  S.plan = JSON.parse(S.redo.pop());
  clearSel();
  exitFree();
  changed();
}
const draftKey = () => `camera-studio:draft:${S.project}`;
function changed({ keepInspector = false } = {}) {
  S.dirty = true;
  S.pathDirty = true;
  S.needsRender = true;
  S.time = clamp(S.time, 0, total());
  try {
    localStorage.setItem(draftKey(), JSON.stringify({ at: Date.now(), plan: S.plan }));
  } catch (_) {}
  buildTimeline();
  if (!keepInspector) renderInspector();
  updateSaveState();
  updateBadge();
}
function updateSaveState() {
  const p = $("#saveState");
  if (S.mode === "static") {
    p.textContent = S.dirty ? "rascunho local" : "online";
    p.classList.toggle("dirty", S.dirty);
  } else {
    p.textContent = S.dirty ? "não salvo" : "salvo";
    p.classList.toggle("dirty", S.dirty);
  }
  $("#aspectSelect").value = `${S.plan.width}x${S.plan.height}`;
}
function downloadBlob(blob, filename) {
  const a = document.createElement("a");
  const url = URL.createObjectURL(blob);
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}
function downloadPlanJson() {
  if (!S.plan) return;
  const blob = new Blob([JSON.stringify(S.plan, null, 2) + "\n"], { type: "application/json" });
  downloadBlob(blob, `camera-plan-${RT.slugify(S.project || "projeto")}.json`);
  toast("camera-plan.json baixado");
}
async function save() {
  if (S.mode === "static") {
    try {
      localStorage.setItem(draftKey(), JSON.stringify({ at: Date.now(), plan: S.plan }));
    } catch (_) {}
    S.dirty = false;
    updateSaveState();
    downloadPlanJson();
    return true;
  }
  const res = await fetch(`./api/plan?project=${encodeURIComponent(S.project)}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ plan: S.plan })
  });
  const j = await res.json();
  if (!res.ok) {
    toast("Erro ao salvar: " + (j.error || res.status), 4000);
    return false;
  }
  S.dirty = false;
  localStorage.removeItem(draftKey());
  updateSaveState();
  toast(j.player && j.player.written ? "Salvo · camera-plan.json + index.html do projeto atualizados" : "Salvo · camera-plan.json");
  return true;
}

// ---------- carregar projeto ----------
async function loadProjects() {
  let list = null;
  try {
    const res = await fetch("./api/projects", { cache: "no-store" });
    if (res.ok && (res.headers.get("content-type") || "").includes("json")) {
      const data = await res.json();
      if (Array.isArray(data)) {
        S.mode = "local";
        list = data;
      }
    }
  } catch (_) {}

  if (!list) {
    S.mode = "static";
    const res = await fetch("./scenes/manifest.json", { cache: "no-store" });
    if (!res.ok) throw new Error("Não encontrei /api/projects nem scenes/manifest.json");
    list = await res.json();
    $("#saveBtn").textContent = "Baixar JSON";
    $("#saveBtn").title = "Salva no navegador e baixa camera-plan.json (Ctrl+S)";
    $("#exportBtn").title = "Renderiza MP4s + stills + contact sheet + PLANO.md em ZIP direto no navegador";
  }

  S.projects = list;
  const sel = $("#projectSelect");
  sel.innerHTML = list.map((p) => `<option value="${esc(p.name)}">${esc(p.title || p.name)}</option>`).join("");
  if (!list.length) {
    $("#loading").textContent = "Nenhum projeto com scene.js encontrado";
    return;
  }
  const want = new URLSearchParams(location.search).get("project") || localStorage.getItem("camera-studio:last");
  const pick = list.find((p) => p.name === want) ? want : list[0].name;
  sel.value = pick;
  await loadProject(pick);
}

async function applyLoadedScene(name, mod, saved, { updateUrl = true } = {}) {
  S.project = name;
  S.sceneMod = mod;
  if (updateUrl) {
    localStorage.setItem("camera-studio:last", name);
    history.replaceState(null, "", `?project=${encodeURIComponent(name)}`);
  }
  S.sceneInfo = mod.sceneInfo || { title: name, lookTargets: {}, toggles: [] };
  S.sceneInfo.lookTargets = S.sceneInfo.lookTargets || {};
  S.sceneInfo.toggles = S.sceneInfo.toggles || [];
  let plan = saved;
  let fromDefault = false;
  if (!plan) {
    plan = mod.defaultPlan
      ? JSON.parse(JSON.stringify(mod.defaultPlan))
      : { version: 1, fps: 30, width: 1920, height: 1080, shots: [{ id: "s01", name: "Plano 1", duration: 3, exportSeconds: "auto", notes: "", keys: [{ t: 0, pos: [0, 1.5, 3], tgt: [0, 1.1, 0], mm: 35, curve: "stop" }] }], actions: { look: [], toggles: {} } };
    fromDefault = true;
  }
  try {
    const draft = JSON.parse(localStorage.getItem(`camera-studio:draft:${name}`) || "null");
    if (draft && draft.plan && JSON.stringify(draft.plan) !== JSON.stringify(plan)) {
      if (S.mode === "static") {
        plan = draft.plan;
      } else {
        const when = new Date(draft.at).toLocaleString("pt-BR");
        if (confirm(`Encontrei um rascunho não salvo deste projeto (${when}). Restaurar?`)) plan = draft.plan;
        else localStorage.removeItem(`camera-studio:draft:${name}`);
      }
    }
  } catch (_) {}

  if (S.world && S.world.scene) {
    S.world.scene.remove(helpers);
    disposeObject(S.world.scene);
  }
  S.world = mod.createScene(THREE, { RoundedBoxGeometry, renderer });
  S.world.scene.add(helpers);
  camera.near = S.sceneInfo.cameraNear || 0.03;
  camera.far = S.sceneInfo.cameraFar || 200;
  camera.updateProjectionMatrix();
  S.hiddenInMap = [];
  S.world.scene.traverse((o) => {
    if (o.userData && o.userData.hideInMap) S.hiddenInMap.push(o);
  });
  targetMarkers.clear();
  for (const id of Object.keys(S.sceneInfo.lookTargets)) {
    const m = new THREE.Mesh(new THREE.SphereGeometry(0.05, 10, 8), helperMat(new THREE.Color(targetColor(id))));
    m.position.fromArray(S.sceneInfo.lookTargets[id].pos);
    m.renderOrder = 18;
    targetMarkers.add(m);
  }
  onLayer1(targetMarkers);
  buildAimSelect();

  S.plan = plan;
  ensureActions();
  S.undo = [];
  S.redo = [];
  clearSel();
  S.time = 0;
  S.camMode = "plan";
  S.dirty = S.mode === "local" ? fromDefault || plan !== saved : false;
  S.pathDirty = true;
  S.needsRender = true;
  S.inspShot = -1;
  $("#sceneTitle").textContent = S.sceneInfo.title || "";
  $("#loading").classList.add("hidden");
  buildLensChips();
  buildTimeline();
  renderInspector();
  updateSaveState();
  updateBadge();
  // Em celular, abre direto no Modo Câmera limpo (a menos que ?editor=1 esteja na URL)
  if (!S._autoVcamDone && !new URLSearchParams(location.search).has("editor")) {
    S._autoVcamDone = true;
    const isPhone =
      window.matchMedia("(pointer: coarse)").matches &&
      Math.min(window.innerWidth, window.innerHeight) <= 520;
    if (isPhone) vcam.open();
  }
}

async function loadProject(name) {
  if (S.mode === "local" && S.dirty && S.project && !confirm("Existem alterações não salvas. Trocar mesmo assim?")) {
    $("#projectSelect").value = S.project;
    return;
  }
  $("#loading").classList.remove("hidden");
  $("#loading").textContent = "Carregando maquete…";
  let mod;
  let saved = null;
  if (S.mode === "local") {
    mod = await import(`./p/${encodeURIComponent(name)}/scene.js?v=${Date.now()}`);
    const j = await (await fetch(`./api/plan?project=${encodeURIComponent(name)}`)).json();
    saved = j.plan;
  } else {
    const base = new URL(`./scenes/${encodeURIComponent(name)}/`, location.href).href;
    mod = await import(`${base}scene.js?v=${Date.now()}`);
    try {
      const r = await fetch(`${base}camera-plan.json`, { cache: "no-store" });
      if (r.ok) saved = await r.json();
    } catch (_) {}
  }
  await applyLoadedScene(name, mod, saved);
}

async function loadLocalSceneFile(file) {
  $("#loading").classList.remove("hidden");
  $("#loading").textContent = `Carregando ${file.name}…`;
  const text = await file.text();
  const blobUrl = URL.createObjectURL(new Blob([text], { type: "text/javascript" }));
  try {
    const mod = await import(blobUrl);
    if (!mod.createScene) throw new Error("O arquivo precisa exportar createScene(THREE, opts)");
    const slug = RT.slugify(file.name.replace(/\.(m?js)$/i, "")) || "cena-local";
    await applyLoadedScene(slug, mod, null, { updateUrl: false });
    toast(`Maquete local carregada: ${S.sceneInfo.title || file.name}`);
  } finally {
    URL.revokeObjectURL(blobUrl);
  }
}

// ---------- controles de câmera no visor ----------
const keysDown = new Set();
let drag = null;
function inMap(e) {
  if (!$("#optMap").checked || !view.map) return false;
  const r = wrap.getBoundingClientRect();
  const x = e.clientX - r.left;
  const y = e.clientY - r.top;
  const m = view.map;
  return x >= m.x && x <= m.x + m.w && y >= m.y && y <= m.y + m.h;
}
wrap.addEventListener("contextmenu", (e) => e.preventDefault());
wrap.addEventListener("pointerdown", (e) => {
  if (!S.plan || inMap(e)) return;
  wrap.setPointerCapture(e.pointerId);
  drag = { x: e.clientX, y: e.clientY, button: e.button, shift: e.shiftKey, moved: false };
});
wrap.addEventListener("pointermove", (e) => {
  if (!drag) return;
  const dx = e.clientX - drag.x;
  const dy = e.clientY - drag.y;
  if (!drag.moved && Math.hypot(dx, dy) < 3) return;
  if (!drag.moved) {
    drag.moved = true;
    enterFree();
  }
  drag.x = e.clientX;
  drag.y = e.clientY;
  if (drag.button === 0 && !drag.shift) orbit(dx, dy);
  else if (drag.button === 0 && drag.shift) aim(dx, dy);
  else pan(dx, dy);
  updateBadge();
});
const endDrag = (e) => {
  if (drag && wrap.hasPointerCapture(e.pointerId)) wrap.releasePointerCapture(e.pointerId);
  drag = null;
};
wrap.addEventListener("pointerup", endDrag);
wrap.addEventListener("pointercancel", endDrag);
wrap.addEventListener(
  "wheel",
  (e) => {
    if (!S.plan) return;
    e.preventDefault();
    enterFree();
    if (e.altKey) {
      setLens(clamp(Math.round(S.free.mm - Math.sign(e.deltaY) * 2), 12, 135));
      return;
    }
    const off = S.free.pos.clone().sub(S.free.tgt);
    const len = clamp(off.length() * Math.exp(e.deltaY * 0.0012), 0.05, 60);
    off.setLength(len);
    S.free.pos.copy(S.free.tgt).add(off);
    markDirty();
  },
  { passive: false }
);
const raycaster = new THREE.Raycaster();
wrap.addEventListener("dblclick", (e) => {
  if (!S.world || inMap(e)) return;
  const r = wrap.getBoundingClientRect();
  const nd = new THREE.Vector2(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
  raycaster.setFromCamera(nd, camera);
  const hits = raycaster.intersectObjects(S.world.scene.children, true).filter((h) => h.object.isMesh && h.object.visible);
  if (!hits.length) return;
  enterFree();
  S.free.tgt.copy(hits[0].point);
  markDirty();
  toast("Mira no ponto clicado");
});

function orbit(dx, dy) {
  const off = S.free.pos.clone().sub(S.free.tgt);
  const sph = new THREE.Spherical().setFromVector3(off);
  sph.theta -= dx * 0.006;
  sph.phi = clamp(sph.phi - dy * 0.006, 0.05, Math.PI - 0.05);
  off.setFromSpherical(sph);
  S.free.pos.copy(S.free.tgt).add(off);
  markDirty();
}
function aim(dx, dy) {
  const off = S.free.tgt.clone().sub(S.free.pos);
  const sph = new THREE.Spherical().setFromVector3(off);
  sph.theta -= dx * 0.003;
  sph.phi = clamp(sph.phi + dy * 0.003, 0.05, Math.PI - 0.05);
  off.setFromSpherical(sph);
  S.free.tgt.copy(S.free.pos).add(off);
  markDirty();
}
function pan(dx, dy) {
  const dist = S.free.pos.distanceTo(S.free.tgt);
  camera.updateMatrixWorld();
  const right = new THREE.Vector3().setFromMatrixColumn(camera.matrixWorld, 0);
  const up = new THREE.Vector3().setFromMatrixColumn(camera.matrixWorld, 1);
  const k = dist * 0.0018;
  const move = right.multiplyScalar(-dx * k).add(up.multiplyScalar(dy * k));
  S.free.pos.add(move);
  S.free.tgt.add(move);
  markDirty();
}
function fly(dt) {
  const map = { KeyW: [0, 0, 1], KeyS: [0, 0, -1], KeyD: [1, 0, 0], KeyA: [-1, 0, 0], KeyE: [0, 1, 0], KeyQ: [0, -1, 0] };
  let mx = 0, my = 0, mz = 0;
  for (const k of keysDown) {
    if (map[k]) {
      mx += map[k][0];
      my += map[k][1];
      mz += map[k][2];
    }
  }
  if (!mx && !my && !mz) return;
  enterFree();
  const fwd = S.free.tgt.clone().sub(S.free.pos);
  fwd.y = 0;
  if (fwd.lengthSq() < 1e-6) fwd.set(0, 0, -1);
  fwd.normalize();
  const right = new THREE.Vector3().crossVectors(fwd, new THREE.Vector3(0, 1, 0)).normalize();
  const speed = (keysDown.has("ShiftLeft") || keysDown.has("ShiftRight") ? 3 : 1) * 1.1 * dt;
  const move = fwd.multiplyScalar(mz * speed).add(right.multiplyScalar(mx * speed)).add(new THREE.Vector3(0, my * speed, 0));
  S.free.pos.add(move);
  S.free.tgt.add(move);
}

// ---------- lente ----------
function buildLensChips() {
  const box = $("#lensChips");
  box.innerHTML = "";
  for (const mm of [18, 24, 35, 50, 85]) {
    const b = el("button", null, String(mm));
    b.dataset.mm = mm;
    b.title = `${mm}mm`;
    b.onclick = () => setLens(mm);
    box.appendChild(b);
  }
}
function setLens(mm) {
  enterFree();
  S.free.mm = mm;
  updateBadge();
  markDirty();
}
function getFocusTargets() {
  const info = S.sceneInfo || {};
  const list = [];
  const seen = new Set();
  for (const src of [info.focusTargets, info.lookTargets]) {
    for (const [id, item] of Object.entries(src || {})) {
      if (seen.has(id) || !item || !Array.isArray(item.pos)) continue;
      seen.add(id);
      list.push({ id, label: item.label || id, pos: item.pos });
    }
  }
  const b = info.bounds || { minX: -2, maxX: 2, minZ: -2, maxZ: 2 };
  list.push({ id: "__center__", label: "Centro da cena", pos: [(b.minX + b.maxX) / 2, 1.1, (b.minZ + b.maxZ) / 2] });
  list.push({ id: "__current__", label: "Mira atual da câmera", pos: null });
  return list;
}
function resolveFocusPos(id) {
  if (id === "__current__") return currentPose().tgt.slice();
  const found = getFocusTargets().find((t) => t.id === id);
  return found && found.pos ? found.pos.slice() : [0, 1.1, 0];
}
function buildAimSelect() {
  const sel = $("#aimSelect");
  const opts = [`<option value="">Mirar em…</option>`];
  for (const t of getFocusTargets()) {
    if (t.id === "__current__") continue;
    opts.push(`<option value="${esc(t.id)}">${esc(t.label)}</option>`);
  }
  sel.innerHTML = opts.join("");
}
function aimAtTarget(id) {
  if (!id || !S.sceneInfo) return;
  const item = getFocusTargets().find((t) => t.id === id);
  if (!item || !item.pos) return;
  enterFree();
  S.free.tgt.fromArray(item.pos);
  markDirty();
  toast(`Mira em ${item.label}`);
}
$("#aimSelect").addEventListener("change", (e) => {
  const id = e.target.value;
  e.target.value = "";
  aimAtTarget(id);
});
$("#lensSlider").addEventListener("input", (e) => setLens(Number(e.target.value)));
function stepLens(dir) {
  const cur = currentPose().mm;
  const list = RT.LENS_PRESETS;
  let next = dir > 0 ? list.find((m) => m > cur + 0.5) : [...list].reverse().find((m) => m < cur - 0.5);
  if (next == null) next = dir > 0 ? list[list.length - 1] : list[0];
  setLens(next);
}

// ---------- keyframes ----------
function recordKey() {
  if (!S.plan) return;
  const pose = currentPose();
  const loc = RT.locateShot(S.plan, S.time);
  const shot = S.plan.shots[loc.index];
  pushHistory();
  const tol = 0.5 / fps();
  const data = { pos: r3(pose.pos), tgt: r3(pose.tgt), mm: Math.round(pose.mm * 10) / 10 };
  let k = shot.keys.find((key) => Math.abs(key.t - loc.local) <= tol);
  if (k) {
    Object.assign(k, data);
    toast(`Keyframe atualizado em S${pad(loc.index + 1)} · ${fmtT(k.t)}s`);
  } else {
    const t = round3(snapFrame(loc.local));
    const before = shot.keys.length;
    const lastKey = shot.keys[before - 1];
    const firstKey = shot.keys[0];
    k = { t, ...data, curve: "pass" };
    shot.keys.push(k);
    sortKeys(shot);
    const idx = shot.keys.indexOf(k);
    if (idx === shot.keys.length - 1) {
      k.curve = "stop";
      if (before >= 2 && lastKey && lastKey.curve === "stop") lastKey.curve = "pass";
    } else if (idx === 0) {
      k.curve = "stop";
      if (before >= 2 && firstKey && firstKey.curve === "stop") firstKey.curve = "pass";
    }
    toast(`Keyframe gravado em S${pad(loc.index + 1)} · ${fmtT(t)}s`);
  }
  S.camMode = "plan";
  clearSel();
  S.selKey = k;
  changed();
}
function deleteKey(shot, key) {
  if (shot.keys.length < 2) return toast("Um plano precisa de pelo menos 1 keyframe");
  pushHistory();
  shot.keys.splice(shot.keys.indexOf(key), 1);
  if (S.selKey === key) S.selKey = null;
  changed();
}
function updateKeyWithCamera(shot, key) {
  const pose = currentPose();
  pushHistory();
  key.pos = r3(pose.pos);
  key.tgt = r3(pose.tgt);
  key.mm = Math.round(pose.mm * 10) / 10;
  S.camMode = "plan";
  changed();
  toast("Keyframe substituído pela câmera atual");
}

// ---------- planos ----------
function remapActions(fn) {
  for (const k of S.plan.actions.look) k.t = round3(fn(k.t));
  for (const arr of Object.values(S.plan.actions.toggles)) for (const ev of arr) ev.t = round3(fn(ev.t));
}
function setShotDuration(i, newD) {
  const shot = S.plan.shots[i];
  const oldD = shot.duration;
  newD = round3(clamp(newD, 0.3, 120));
  if (Math.abs(newD - oldD) < 1e-6) return;
  const start = RT.shotStarts(S.plan)[i];
  const end = start + oldD;
  const f = newD / oldD;
  const delta = newD - oldD;
  shot.keys.forEach((k) => (k.t = round3(k.t * f)));
  remapActions((t) => (t >= end - 1e-6 ? t + delta : t > start + 1e-6 ? start + (t - start) * f : t));
  shot.duration = newD;
}
function newShotId() {
  let n = S.plan.shots.length + 1;
  const ids = new Set(S.plan.shots.map((s) => s.id));
  while (ids.has("s" + pad(n))) n++;
  return "s" + pad(n);
}
function insertShot(afterIndex, shot) {
  const starts = RT.shotStarts(S.plan);
  const end = starts[afterIndex] + S.plan.shots[afterIndex].duration;
  remapActions((t) => (t >= end - 1e-6 ? t + shot.duration : t));
  S.plan.shots.splice(afterIndex + 1, 0, shot);
  S.time = end + 1e-4;
}
function addShotAfter(i) {
  const pose = currentPose();
  pushHistory();
  insertShot(i, {
    id: newShotId(),
    name: `Plano ${S.plan.shots.length + 1}`,
    duration: 2.5,
    exportSeconds: "auto",
    notes: "",
    keys: [{ t: 0, pos: r3(pose.pos), tgt: r3(pose.tgt), mm: Math.round(pose.mm * 10) / 10, curve: "stop" }]
  });
  exitFree();
  clearSel();
  changed();
  toast("Plano novo criado com a câmera atual. Mova a câmera, avance o tempo e grave keyframes.", 3500);
}
function duplicateShot(i) {
  pushHistory();
  const copy = JSON.parse(JSON.stringify(S.plan.shots[i]));
  copy.id = newShotId();
  copy.name = copy.name + " (cópia)";
  insertShot(i, copy);
  clearSel();
  changed();
}
function deleteShot(i) {
  if (S.plan.shots.length < 2) return;
  if (!confirm(`Apagar o plano S${pad(i + 1)} · ${S.plan.shots[i].name}?`)) return;
  pushHistory();
  const start = RT.shotStarts(S.plan)[i];
  const d = S.plan.shots[i].duration;
  const end = start + d;
  S.plan.actions.look = S.plan.actions.look.filter((k) => k.t < start - 1e-6 || k.t >= end - 1e-6);
  for (const id of Object.keys(S.plan.actions.toggles)) {
    S.plan.actions.toggles[id] = S.plan.actions.toggles[id].filter((ev) => ev.t < start - 1e-6 || ev.t >= end - 1e-6);
  }
  remapActions((t) => (t >= end - 1e-6 ? t - d : t));
  S.plan.shots.splice(i, 1);
  S.time = Math.min(start, total());
  clearSel();
  changed();
}

// ---------- ações ----------
function addLook(target, dur) {
  pushHistory();
  const t = round3(snapFrame(S.time));
  const tol = 0.5 / fps();
  let k = S.plan.actions.look.find((x) => Math.abs(x.t - t) <= tol);
  if (k) {
    k.target = target;
    k.dur = dur;
  } else {
    k = { t, target, dur };
    S.plan.actions.look.push(k);
  }
  S.plan.actions.look.sort((a, b) => a.t - b.t);
  clearSel();
  S.selLook = k;
  changed();
  toast(`Olhar para ${targetLabel(target)} em ${fmtT(t)}s`);
}
function addToggle(id, on) {
  pushHistory();
  const t = round3(snapFrame(S.time));
  const arr = S.plan.actions.toggles[id];
  const tol = 0.5 / fps();
  let ev = arr.find((x) => Math.abs(x.t - t) <= tol);
  if (ev) ev.on = on;
  else {
    ev = { t, on };
    arr.push(ev);
  }
  arr.sort((a, b) => a.t - b.t);
  clearSel();
  S.selToggle = { id, ev };
  changed();
}
function deleteSelection() {
  if (S.selKey) {
    const shot = S.plan.shots.find((s) => s.keys.includes(S.selKey));
    if (shot) deleteKey(shot, S.selKey);
  } else if (S.selLook) {
    pushHistory();
    S.plan.actions.look.splice(S.plan.actions.look.indexOf(S.selLook), 1);
    S.selLook = null;
    changed();
  } else if (S.selToggle) {
    pushHistory();
    const arr = S.plan.actions.toggles[S.selToggle.id];
    arr.splice(arr.indexOf(S.selToggle.ev), 1);
    S.selToggle = null;
    changed();
  }
}

// ---------- tempo ----------
function seek(t, { toPlan = true } = {}) {
  S.time = clamp(t, 0, total());
  if (toPlan) exitFree();
  updateBadge();
  markDirty();
}
function setPlaying(p) {
  S.playing = p;
  $("#playBtn").textContent = p ? "❚❚" : "▶";
  if (p) {
    exitFree();
    if (S.time >= total() - 1e-3 && !$("#optLoopShot").checked) S.time = 0;
  }
  markDirty();
}
function advance(dt) {
  const loopShot = $("#optLoopShot").checked;
  const loop = $("#optLoop").checked;
  let a = 0;
  let b = total();
  if (loopShot) {
    const loc = RT.locateShot(S.plan, S.time);
    a = loc.start;
    b = loc.start + S.plan.shots[loc.index].duration;
  }
  let t = S.time + dt;
  if (t >= b - 1e-4) {
    if (loopShot || loop) t = a + ((t - a) % Math.max(1e-3, b - a));
    else {
      t = b;
      setPlaying(false);
    }
  }
  S.time = t;
}
function gotoShot(dir) {
  const loc = RT.locateShot(S.plan, S.time);
  const starts = RT.shotStarts(S.plan);
  if (dir < 0) {
    const target = S.time - loc.start > 0.15 ? loc.index : Math.max(0, loc.index - 1);
    seek(starts[target]);
  } else {
    const n = Math.min(S.plan.shots.length - 1, loc.index + 1);
    seek(n === loc.index ? total() : starts[n]);
  }
}

// ---------- timeline ----------
const TL = { pps: 100, rows: [] };
function rowsLayout() {
  const rows = [
    { id: "ruler", label: "", h: 22 },
    { id: "shots", label: "Planos", h: 38 },
    { id: "keys", label: "Câmera", h: 26 },
    { id: "look", label: "Olhar", h: 28 }
  ];
  for (const t of S.sceneInfo.toggles || []) rows.push({ id: "tg:" + t.id, label: t.label, h: 24, toggle: t.id });
  let y = 0;
  for (const r of rows) {
    r.y = y;
    y += r.h;
  }
  return { rows, height: y };
}
function buildTimeline() {
  if (!S.plan) return;
  const T = total();
  const scroll = $("#tlScroll");
  const avail = Math.max(200, scroll.clientWidth - 28);
  TL.pps = (avail / T) * S.zoom;
  const { rows, height } = rowsLayout();
  TL.rows = rows;
  const R = (id) => rows.find((r) => r.id === id);
  const tracks = $("#tlTracks");
  const labels = $("#tlLabels");
  tracks.innerHTML = "";
  labels.innerHTML = "";
  tracks.style.width = T * TL.pps + "px";
  tracks.style.height = height + "px";
  for (const r of rows) {
    const l = el("div", "tl-label", r.label);
    l.style.top = r.y + "px";
    l.style.height = r.h + "px";
    labels.appendChild(l);
    if (r.id !== "ruler") {
      const bg = el("div", "tl-rowbg");
      bg.style.top = r.y + "px";
      bg.style.height = r.h + "px";
      tracks.appendChild(bg);
    }
  }
  const step = TL.pps > 90 ? 0.5 : TL.pps > 35 ? 1 : TL.pps > 15 ? 2 : 5;
  for (let s = 0; s <= T + 1e-6; s += step) {
    const major = Math.abs(s - Math.round(s)) < 1e-6;
    const tk = el("div", "tl-tick" + (major ? " major" : ""));
    tk.style.left = s * TL.pps + "px";
    if (major) tk.textContent = Math.round(s) + "s";
    tracks.appendChild(tk);
  }
  const starts = RT.shotStarts(S.plan);
  const cur = curShotIndex();
  const sr = R("shots");
  const kr = R("keys");
  S.plan.shots.forEach((shot, i) => {
    const b = el("div", "tl-shot" + (i === cur ? " current" : ""));
    b.dataset.kind = "shot";
    b.dataset.shot = i;
    b.style.left = starts[i] * TL.pps + "px";
    b.style.width = Math.max(6, shot.duration * TL.pps - 2) + "px";
    b.style.top = sr.y + 3 + "px";
    b.style.height = sr.h - 6 + "px";
    const lenses = [...new Set(shot.keys.map((k) => Math.round(k.mm)))].join("→");
    b.innerHTML = `<span class="tl-shot-name">S${pad(i + 1)} · ${esc(shot.name)}</span><span class="tl-shot-meta">${fmtS(shot.duration)}s · ${lenses}mm · exporta ${RT.exportSecondsFor(shot)}s</span><span class="tl-handle" data-kind="handle" data-shot="${i}" title="Arraste para mudar a duração"></span>`;
    tracks.appendChild(b);
    shot.keys.forEach((k, j) => {
      const d = el("div", `tl-key curve-${k.curve || "pass"}${S.selKey === k ? " selected" : ""}`);
      d.dataset.kind = "key";
      d.dataset.shot = i;
      d.dataset.key = j;
      d.style.left = (starts[i] + k.t) * TL.pps + "px";
      d.style.top = kr.y + kr.h / 2 + "px";
      d.title = `${fmtT(k.t)}s · ${Math.round(k.mm)}mm · ${RT.CURVES[k.curve || "pass"]}`;
      tracks.appendChild(d);
    });
  });
  const lr = R("look");
  S.plan.actions.look.forEach((k, li) => {
    const color = targetColor(k.target);
    if (k.dur > 0) {
      const tr = el("div", "tl-look-tr");
      tr.style.left = k.t * TL.pps + "px";
      tr.style.width = Math.max(2, k.dur * TL.pps) + "px";
      tr.style.top = lr.y + lr.h / 2 + "px";
      tr.style.background = color;
      tracks.appendChild(tr);
    }
    const m = el("div", "tl-look" + (S.selLook === k ? " selected" : ""), targetLabel(k.target));
    m.dataset.kind = "look";
    m.dataset.index = li;
    m.style.left = k.t * TL.pps + "px";
    m.style.top = lr.y + lr.h / 2 + "px";
    m.style.background = color;
    m.title = `${fmtT(k.t)}s · olha ${targetLabel(k.target)} · transição ${k.dur}s`;
    tracks.appendChild(m);
  });
  for (const r of rows.filter((x) => x.toggle)) {
    const evs = S.plan.actions.toggles[r.toggle] || [];
    const sorted = evs.slice().sort((a, b) => a.t - b.t);
    let onAt = null;
    const bars = [];
    for (const ev of sorted) {
      if (ev.on && onAt == null) onAt = ev.t;
      if (!ev.on && onAt != null) {
        bars.push([onAt, ev.t]);
        onAt = null;
      }
    }
    if (onAt != null) bars.push([onAt, T]);
    for (const [a, b] of bars) {
      const bar = el("div", "tl-tg-bar");
      bar.style.left = a * TL.pps + "px";
      bar.style.width = Math.max(2, (b - a) * TL.pps) + "px";
      bar.style.top = r.y + r.h / 2 + "px";
      tracks.appendChild(bar);
    }
    evs.forEach((ev, ei) => {
      const m = el("div", "tl-tg-ev" + (ev.on ? "" : " off") + (S.selToggle && S.selToggle.ev === ev ? " selected" : ""));
      m.dataset.kind = "toggle";
      m.dataset.id = r.toggle;
      m.dataset.index = ei;
      m.style.left = ev.t * TL.pps + "px";
      m.style.top = r.y + r.h / 2 + "px";
      m.title = `${fmtT(ev.t)}s · ${ev.on ? "liga" : "desliga"}`;
      tracks.appendChild(m);
    });
  }
  const ph = el("div", "tl-playhead");
  ph.id = "tlPlayhead";
  ph.style.height = height + "px";
  tracks.appendChild(ph);
  updatePlayhead();
  markDirty();
}
function updatePlayhead() {
  const ph = $("#tlPlayhead");
  if (!ph || !S.plan) return;
  ph.style.left = S.time * TL.pps + "px";
  const loc = RT.locateShot(S.plan, S.time);
  const txt = `${fmtT(S.time)} / ${fmtT(total())} · S${pad(loc.index + 1)} ${fmtT(loc.local)}s · f${pad(Math.round(S.time * fps()))}`;
  if (txt !== S.lastPlayheadText) {
    S.lastPlayheadText = txt;
    $("#timeDisplay").textContent = txt;
    const lookBtn = $("#lookAddBtn");
    if (lookBtn) lookBtn.textContent = `+ Agora (${fmtT(S.time)}s)`;
    const hintTime = $("#keyHintTime");
    if (hintTime) hintTime.textContent = `${fmtT(loc.local)}s`;
  }
  if (S.playing) {
    const sc = $("#tlScroll");
    const x = S.time * TL.pps + 12;
    if (x < sc.scrollLeft + 20 || x > sc.scrollLeft + sc.clientWidth - 40) sc.scrollLeft = x - sc.clientWidth / 3;
  }
}
function startDrag(onMove, onUp) {
  const mv = (e) => onMove(e);
  const up = (e) => {
    window.removeEventListener("pointermove", mv);
    window.removeEventListener("pointerup", up);
    if (onUp) onUp(e);
  };
  window.addEventListener("pointermove", mv);
  window.addEventListener("pointerup", up);
}
const tracksEl = $("#tlTracks");
tracksEl.addEventListener("pointerdown", (e) => {
  if (!S.plan || e.button !== 0) return;
  e.preventDefault();
  const T = total();
  const target = e.target.closest("[data-kind]");
  const kind = target && target.dataset.kind;
  const x0 = e.clientX;
  const timeAt = (cx) => clamp((cx - tracksEl.getBoundingClientRect().left) / TL.pps, 0, T);
  const starts = RT.shotStarts(S.plan);

  if (kind === "handle") {
    const i = Number(target.dataset.shot);
    const snap = JSON.stringify(S.plan);
    const d0 = S.plan.shots[i].duration;
    let moved = false;
    startDrag(
      (ev) => {
        const dx = ev.clientX - x0;
        if (!moved && Math.abs(dx) < 3) return;
        if (!moved) {
          S.undo.push(snap);
          S.redo.length = 0;
          moved = true;
        }
        S.plan = JSON.parse(snap);
        clearSel();
        setShotDuration(i, Math.round((d0 + dx / TL.pps) * 10) / 10);
        S.time = clamp(RT.shotStarts(S.plan)[i] + S.plan.shots[i].duration - 1e-3, 0, total());
        exitFree();
        buildTimeline();
      },
      () => moved && changed()
    );
    return;
  }
  if (kind === "key") {
    const i = Number(target.dataset.shot);
    const shot = S.plan.shots[i];
    const key = shot.keys[Number(target.dataset.key)];
    clearSel();
    S.selKey = key;
    seek(starts[i] + key.t);
    const t0 = key.t;
    let moved = false;
    renderInspector();
    buildTimeline();
    startDrag(
      (ev) => {
        const dx = ev.clientX - x0;
        if (!moved && Math.abs(dx) < 3) return;
        if (!moved) {
          pushHistory();
          moved = true;
        }
        key.t = freeKeyTime(shot, key, t0 + dx / TL.pps);
        seek(starts[i] + key.t);
        S.pathDirty = true;
        buildTimeline();
      },
      () => {
        if (moved) {
          sortKeys(shot);
          changed();
        }
      }
    );
    return;
  }
  if (kind === "look" || kind === "toggle") {
    const item =
      kind === "look"
        ? S.plan.actions.look[Number(target.dataset.index)]
        : S.plan.actions.toggles[target.dataset.id][Number(target.dataset.index)];
    clearSel();
    if (kind === "look") S.selLook = item;
    else S.selToggle = { id: target.dataset.id, ev: item };
    seek(item.t);
    const t0 = item.t;
    let moved = false;
    renderInspector();
    buildTimeline();
    startDrag(
      (ev) => {
        const dx = ev.clientX - x0;
        if (!moved && Math.abs(dx) < 3) return;
        if (!moved) {
          pushHistory();
          moved = true;
        }
        item.t = round3(snapFrame(clamp(t0 + dx / TL.pps, 0, T)));
        seek(item.t);
        buildTimeline();
      },
      () => moved && changed()
    );
    return;
  }
  // clique em plano ou área vazia: posiciona o tempo e arrasta (scrub)
  clearSel();
  seek(timeAt(e.clientX));
  buildTimeline();
  renderInspector();
  startDrag((ev) => seek(timeAt(ev.clientX)));
});
$("#tlScroll").addEventListener(
  "wheel",
  (e) => {
    if (!e.ctrlKey) return;
    e.preventDefault();
    S.zoom = clamp(S.zoom * (e.deltaY < 0 ? 1.2 : 1 / 1.2), 1, 12);
    buildTimeline();
  },
  { passive: false }
);

function applyTemplate({ targetId, targetBId, framing, move, asNewShot = false, autoPlay = false }) {
  if (!S.plan) return;
  const loc = RT.locateShot(S.plan, S.time);
  const shotI = loc.index;
  const duration = asNewShot ? 3.0 : S.plan.shots[shotI].duration;
  const target = resolveFocusPos(targetId);
  const targetB = targetBId ? resolveFocusPos(targetBId) : null;
  const keys = RT.buildShotTemplate({
    target,
    targetB,
    framing,
    move,
    duration,
    bounds: S.sceneInfo && S.sceneInfo.bounds
  });
  const mv = RT.CAMERA_MOVES.find((m) => m.id === move);
  const tgtItem = getFocusTargets().find((t) => t.id === targetId);
  pushHistory();
  let targetShotStart = loc.start;
  if (asNewShot) {
    const label = `${(mv && mv.label.split("(")[0].trim()) || "Plano"} · ${(tgtItem && tgtItem.label.split("(")[0].trim()) || ""}`.trim();
    insertShot(shotI, {
      id: newShotId(),
      name: label,
      duration,
      exportSeconds: "auto",
      notes: "",
      keys
    });
    targetShotStart = RT.shotStarts(S.plan)[shotI + 1];
  } else {
    S.plan.shots[shotI].keys = keys;
  }
  S.camMode = "plan";
  clearSel();
  seek(targetShotStart, { toPlan: true });
  changed();
  if (autoPlay) {
    $("#optLoopShot").checked = true;
    setPlaying(true);
  }
  toast(`${asNewShot ? "Novo plano criado" : "Template aplicado"}: ${mv ? mv.label : move}`, 2400);
}

// ---------- inspetor ----------
function renderInspector() {
  if (!S.plan) return;
  const ins = $("#inspector");
  const loc = RT.locateShot(S.plan, S.time);
  const i = loc.index;
  const shot = S.plan.shots[i];
  S.inspShot = i;
  const E = RT.exportSecondsFor(shot);
  const expVal = String(shot.exportSeconds ?? "auto");
  const ids = targetIds();
  const prevTarget = ($("#lookTarget") && $("#lookTarget").value) || ids[0];
  const prevDur = ($("#lookDur") && $("#lookDur").value) || "0.5";
  const focusList = getFocusTargets();
  const prevTplTgt = ($("#tplTarget") && $("#tplTarget").value) || (focusList[0] && focusList[0].id) || "__center__";
  const prevTplTgtB = ($("#tplTargetB") && $("#tplTargetB").value) || (focusList.find((x) => x.id === "phone") || focusList[1] || focusList[0]).id;
  const prevTplFraming = ($("#tplFraming") && $("#tplFraming").value) || "medium";
  const prevTplMove = ($("#tplMove") && $("#tplMove").value) || "orbit-left";
  const needsB = !!(RT.CAMERA_MOVES.find((m) => m.id === prevTplMove) || {}).needsSecondTarget;
  const moveCats = [...new Set(RT.CAMERA_MOVES.map((m) => m.cat))];
  const moveOpts = moveCats
    .map(
      (cat) =>
        `<optgroup label="${esc(cat)}">${RT.CAMERA_MOVES.filter((m) => m.cat === cat)
          .map((m) => `<option value="${m.id}" ${prevTplMove === m.id ? "selected" : ""}>${esc(m.label)}</option>`)
          .join("")}</optgroup>`
    )
    .join("");
  const looks = S.plan.actions.look.map((k, li) => ({ k, li })).sort((a, b) => a.k.t - b.k.t);
  const s0 = loc.start;
  const s1 = s0 + shot.duration;
  let h = "";

  h += `<section class="card">
    <div class="card-h"><span class="tag">S${pad(i + 1)}</span><input class="title-in" type="text" data-act="shot-name" value="${esc(shot.name)}" title="Nome do plano"></div>
    <div class="grid2">
      <label>Duração no filme<span class="unit"><input type="number" step="0.1" min="0.3" data-act="shot-dur" value="${shot.duration}">s</span></label>
      <label>Exportar pro Omni<select data-act="shot-exp">${["auto", 3, 4, 5, 6, 8, 10, 12]
        .map((v) => `<option value="${v}" ${expVal === String(v) ? "selected" : ""}>${v === "auto" ? `auto (${E}s)` : v + "s"}</option>`)
        .join("")}</select></label>
    </div>
    <label>Ação / o que acontece (vai pro prompt)<textarea rows="2" data-act="shot-notes">${esc(shot.notes || "")}</textarea></label>
    <div class="row-btns">
      <button data-act="shot-add" title="Cria um plano depois deste com a câmera atual">+ Plano depois</button>
      <button data-act="shot-dup">Duplicar</button>
      <button data-act="shot-del" class="danger" ${S.plan.shots.length < 2 ? "disabled" : ""}>Apagar</button>
    </div>
  </section>`;

  h += `<section class="card">
    <div class="card-h"><b>🎬 Templates de câmera</b><span class="muted small">1 clique</span></div>
    <div class="grid2">
      <label>Objeto principal<select id="tplTarget">${focusList
        .map((t) => `<option value="${esc(t.id)}" ${prevTplTgt === t.id ? "selected" : ""}>${esc(t.label)}</option>`)
        .join("")}</select></label>
      <label>Enquadramento<select id="tplFraming">${RT.CAMERA_FRAMINGS.map(
        (f) => `<option value="${f.id}" ${prevTplFraming === f.id ? "selected" : ""}>${esc(f.label)}</option>`
      ).join("")}</select></label>
    </div>
    <label>Movimento<select id="tplMove" data-act="tpl-move-change">${moveOpts}</select></label>
    <label id="tplTargetBWrap" class="${needsB ? "" : "hidden"}">2º objeto (vai e volta)<select id="tplTargetB">${focusList
      .map((t) => `<option value="${esc(t.id)}" ${prevTplTgtB === t.id ? "selected" : ""}>${esc(t.label)}</option>`)
      .join("")}</select></label>
    <div class="row-btns">
      <button data-act="tpl-apply" class="primary" title="Aplica o template no plano atual e dá Play">Aplicar em S${pad(i + 1)}</button>
      <button data-act="tpl-new" title="Cria um plano novo logo depois com este template">+ Novo plano</button>
    </div>
  </section>`;

  h += `<section class="card">
    <div class="card-h"><b>Keyframes de câmera</b><span class="muted">${shot.keys.length}</span></div>
    <div class="keys">`;
  shot.keys.forEach((k, j) => {
    h += `<div class="krow ${S.selKey === k ? "selected" : ""}">
      <button class="kgo" data-act="key-go" data-j="${j}" title="Ir para este keyframe">◆</button>
      <input type="number" step="0.05" min="0" max="${shot.duration}" data-act="key-t" data-j="${j}" value="${k.t.toFixed(2)}" title="Tempo dentro do plano (s)">
      <span class="kmm">${Math.round(k.mm)}mm</span>
      <select data-act="key-curve" data-j="${j}" title="Como a câmera passa por este keyframe">${Object.entries(RT.CURVES)
        .map(([v, l]) => `<option value="${v}" ${(k.curve || "pass") === v ? "selected" : ""}>${l}</option>`)
        .join("")}</select>
      <button data-act="key-update" data-j="${j}" title="Substituir pela câmera atual">⟳</button>
      <button data-act="key-del" data-j="${j}" class="danger" title="Apagar keyframe" ${shot.keys.length < 2 ? "disabled" : ""}>✕</button>
    </div>`;
  });
  h += `</div><p class="hint">Mova a câmera no visor e aperte <kbd>K</kbd> pra gravar em <span id="keyHintTime">${fmtT(loc.local)}s</span> deste plano. ⟳ troca um keyframe pela câmera atual.</p></section>`;

  h += `<section class="card">
    <div class="card-h"><b>Ações · ${esc(S.sceneInfo.character || "personagem")}</b></div>
    <div class="look-add">Olhar para
      <select id="lookTarget">${ids.map((id) => `<option value="${id}" ${prevTarget === id ? "selected" : ""}>${esc(targetLabel(id))}</option>`).join("")}</select>
      virando em <input id="lookDur" type="number" step="0.1" min="0" value="${esc(prevDur)}">s
      <button id="lookAddBtn" data-act="look-add">+ Agora (${fmtT(S.time)}s)</button>
    </div>
    <div class="looks">`;
  if (!looks.length) h += `<p class="hint">Nenhuma ação de olhar ainda.</p>`;
  for (const { k, li } of looks) {
    const inShot = k.t >= s0 - 1e-6 && k.t < s1 - 1e-6;
    h += `<div class="lrow ${S.selLook === k ? "selected" : ""}" style="${inShot ? "" : "opacity:.55"}">
      <span class="ldot" style="background:${targetColor(k.target)}"></span>
      <input type="number" step="0.05" min="0" data-act="look-t" data-li="${li}" value="${k.t.toFixed(2)}" title="Tempo no filme (s)">
      <select data-act="look-target" data-li="${li}">${ids.map((id) => `<option value="${id}" ${k.target === id ? "selected" : ""}>${esc(targetLabel(id))}</option>`).join("")}</select>
      <input type="number" step="0.1" min="0" data-act="look-dur" data-li="${li}" value="${k.dur}" title="Tempo de virada (s)">
      <button data-act="look-del" data-li="${li}" class="danger" title="Apagar">✕</button>
    </div>`;
  }
  h += `</div>`;
  for (const tg of S.sceneInfo.toggles || []) {
    const evs = (S.plan.actions.toggles[tg.id] || []).map((ev, ei) => ({ ev, ei })).sort((a, b) => a.ev.t - b.ev.t);
    h += `<div class="tg"><b>${esc(tg.label)}</b>
      <button data-act="tg-on" data-id="${tg.id}">Liga agora</button>
      <button data-act="tg-off" data-id="${tg.id}">Desliga agora</button></div>
      <div class="tg-ev">${evs
        .map(({ ev, ei }) => {
          const isSel = S.selToggle && S.selToggle.id === tg.id && S.selToggle.ev === ev;
          return `<span class="chip${isSel ? " selected" : ""}"><span class="chip-go" data-act="tg-go" data-id="${tg.id}" data-ei="${ei}" title="Ir para este tempo">${ev.on ? "liga" : "desliga"} ${fmtT(ev.t)}s</span><button data-act="tg-del" data-id="${tg.id}" data-ei="${ei}" title="Apagar">✕</button></span>`;
        })
        .join("")}</div>`;
  }
  h += `</section>`;

  const legend = S.sceneInfo.legend || [];
  h += `<section class="card">
    <div class="card-h"><b>Projeto</b><span class="muted">${S.plan.shots.length} planos · ${fmtS(total())}s · ${S.plan.width}×${S.plan.height}</span></div>
    <div class="row-btns">
      ${
        S.mode === "local"
          ? `<button data-act="open-folder" title="exports/upload_flow">Abrir pasta de exportação</button>
             <button data-act="reload">Recarregar do disco</button>`
          : `<button data-act="dl-json" title="Baixar camera-plan.json">Baixar JSON</button>
             <button data-act="load-json" title="Importar camera-plan.json">Importar JSON</button>
             <button data-act="load-scene" title="Abrir um arquivo scene.js do seu computador">Abrir scene.js</button>
             <button data-act="reload">Resetar plano</button>`
      }
    </div>
    ${legend.length ? `<details><summary>Legenda da maquete</summary><ul>${legend.map((l) => `<li>${esc(l)}</li>`).join("")}</ul></details>` : ""}
  </section>`;
  ins.innerHTML = h;
}

const inspector = $("#inspector");
inspector.addEventListener("change", (e) => {
  const a = e.target.dataset.act;
  if (!a) return;
  if (a === "tpl-move-change") {
    const mv = RT.CAMERA_MOVES.find((m) => m.id === e.target.value);
    const wrapB = $("#tplTargetBWrap");
    if (wrapB) wrapB.classList.toggle("hidden", !(mv && mv.needsSecondTarget));
    return;
  }
  const shotI = curShotIndex();
  const shot = S.plan.shots[shotI];
  const v = e.target.value;
  pushHistory();
  if (a === "shot-name") shot.name = v.trim() || shot.name;
  else if (a === "shot-dur") setShotDuration(shotI, Number(v) || shot.duration);
  else if (a === "shot-exp") shot.exportSeconds = v === "auto" ? "auto" : Number(v);
  else if (a === "shot-notes") shot.notes = v;
  else if (a === "key-t") {
    const k = shot.keys[Number(e.target.dataset.j)];
    k.t = freeKeyTime(shot, k, Number(v) || 0);
    sortKeys(shot);
    seek(RT.shotStarts(S.plan)[shotI] + k.t);
  } else if (a === "key-curve") shot.keys[Number(e.target.dataset.j)].curve = v;
  else if (a === "look-t") {
    S.plan.actions.look[Number(e.target.dataset.li)].t = round3(snapFrame(clamp(Number(v) || 0, 0, total())));
    S.plan.actions.look.sort((x, y) => x.t - y.t);
  } else if (a === "look-target") S.plan.actions.look[Number(e.target.dataset.li)].target = v;
  else if (a === "look-dur") S.plan.actions.look[Number(e.target.dataset.li)].dur = Math.max(0, Number(v) || 0);
  else {
    S.undo.pop();
    return;
  }
  changed();
});
inspector.addEventListener("click", (e) => {
  const btn = e.target.closest("[data-act]");
  if (!btn || (btn.tagName !== "BUTTON" && btn.dataset.act !== "tg-go")) return;
  const a = btn.dataset.act;
  const shotI = curShotIndex();
  const shot = S.plan.shots[shotI];
  const j = Number(btn.dataset.j);
  if (a === "shot-add") addShotAfter(shotI);
  else if (a === "shot-dup") duplicateShot(shotI);
  else if (a === "shot-del") deleteShot(shotI);
  else if (a === "tpl-apply" || a === "tpl-new") {
    applyTemplate({
      targetId: $("#tplTarget").value,
      targetBId: $("#tplTargetB") ? $("#tplTargetB").value : null,
      framing: $("#tplFraming").value,
      move: $("#tplMove").value,
      asNewShot: a === "tpl-new",
      autoPlay: true
    });
  } else if (a === "key-go") {
    clearSel();
    S.selKey = shot.keys[j];
    seek(RT.shotStarts(S.plan)[shotI] + shot.keys[j].t);
    buildTimeline();
    renderInspector();
  } else if (a === "key-update") updateKeyWithCamera(shot, shot.keys[j]);
  else if (a === "key-del") deleteKey(shot, shot.keys[j]);
  else if (a === "look-add") addLook($("#lookTarget").value, Math.max(0, Number($("#lookDur").value) || 0));
  else if (a === "look-del") {
    pushHistory();
    const k = S.plan.actions.look[Number(btn.dataset.li)];
    S.plan.actions.look.splice(Number(btn.dataset.li), 1);
    if (S.selLook === k) S.selLook = null;
    changed();
  } else if (a === "tg-on") addToggle(btn.dataset.id, true);
  else if (a === "tg-off") addToggle(btn.dataset.id, false);
  else if (a === "tg-go") {
    const ev = (S.plan.actions.toggles[btn.dataset.id] || [])[Number(btn.dataset.ei)];
    if (!ev) return;
    clearSel();
    S.selToggle = { id: btn.dataset.id, ev };
    seek(ev.t);
    buildTimeline();
    renderInspector();
  } else if (a === "tg-del") {
    pushHistory();
    S.plan.actions.toggles[btn.dataset.id].splice(Number(btn.dataset.ei), 1);
    S.selToggle = null;
    changed();
  } else if (a === "open-folder") {
    fetch(`./api/open-folder?project=${encodeURIComponent(S.project)}`, { method: "POST" }).then(() => toast("Abrindo exports/upload_flow no Explorer"));
  } else if (a === "dl-json") {
    downloadPlanJson();
  } else if (a === "load-json") {
    $("#filePlanInput").click();
  } else if (a === "load-scene") {
    $("#fileSceneInput").click();
  } else if (a === "reload") {
    if (S.dirty && !confirm("Descartar alterações não salvas e recarregar o plano original?")) return;
    localStorage.removeItem(draftKey());
    S.dirty = false;
    loadProject(S.project);
  }
});

// ---------- exportação ----------
async function doExport() {
  const modal = $("#modal");
  const log = $("#modalLog");
  const result = $("#modalResult");
  const btn = $("#exportBtn");
  if (S.exportingId) {
    modal.classList.remove("hidden");
    return;
  }
  if (S.camMode === "free" && !confirm("A câmera está solta (posição atual não foi gravada com K). Exportar mesmo assim?")) {
    return;
  }
  $("#modalTitle").textContent = "Exportando referência";
  log.textContent = S.mode === "static" ? "Preparando render no navegador…\n" : "Salvando o plano e iniciando o render…\n";
  result.innerHTML = "";
  modal.classList.remove("hidden");
  btn.textContent = "Exportando…";

  if (S.mode === "static") {
    S.exportingId = "browser";
    if (S.lastBrowserExport) {
      S.lastBrowserExport.revokeAll();
      S.lastBrowserExport = null;
    }
    const lines = [];
    try {
      const out = await exportInBrowser({
        name: S.project || "projeto",
        plan: S.plan,
        sceneMod: S.sceneMod,
        log: (l) => {
          lines.push(l);
          log.textContent = lines.join("\n");
          log.scrollTop = log.scrollHeight;
        }
      });
      S.lastBrowserExport = out;
      S.dirty = false;
      updateSaveState();
      $("#modalTitle").textContent = "Referência exportada (ZIP)";
      result.innerHTML = `<div class="files">
        ${out.fullUrl ? `<a href="${out.fullUrl}" target="_blank">▶ Blockout completo (MP4)</a>` : ""}
        <a href="${out.contactSheetUrl}" target="_blank">▦ Folha de contato (PNG)</a>
        <a href="${out.planMdUrl}" target="_blank">✎ PLANO.md (rascunho de prompt por plano)</a>
        ${out.outputs
          .filter((o) => o.url)
          .map((o) => `<a href="${o.url}" target="_blank">▶ ${esc(o.clip)}</a>`)
          .join("")}
      </div><button id="downloadZipBtn" class="primary">⬇ Baixar ${esc(out.zipName)}</button>`;
      $("#downloadZipBtn").onclick = () => downloadBlob(out.zipBlob, out.zipName);
      downloadBlob(out.zipBlob, out.zipName);
    } catch (err) {
      $("#modalTitle").textContent = "Exportação falhou";
      log.textContent += "\nERRO: " + (err && err.message ? err.message : String(err));
    } finally {
      S.exportingId = null;
      btn.textContent = "Exportar referência";
    }
    return;
  }

  const res = await fetch(`./api/export?project=${encodeURIComponent(S.project)}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ plan: S.plan })
  });
  const j = await res.json();
  if (!res.ok) {
    btn.textContent = "Exportar referência";
    log.textContent += "ERRO: " + (j.error || res.status);
    return;
  }
  S.exportingId = j.id;
  S.dirty = false;
  localStorage.removeItem(draftKey());
  updateSaveState();
  const poll = async () => {
    try {
      const st = await (await fetch(`./api/export?id=${j.id}`)).json();
      log.textContent = st.log.join("\n");
      log.scrollTop = log.scrollHeight;
      if (!st.done) {
        S.exportTimer = setTimeout(poll, 700);
        return;
      }
      S.exportingId = null;
      S.exportTimer = null;
      btn.textContent = "Exportar referência";
      if (!st.ok) {
        $("#modalTitle").textContent = "Exportação falhou";
        return;
      }
      $("#modalTitle").textContent = "Referência exportada";
      const base = `./p/${encodeURIComponent(S.project)}`;
      const up = `${base}/exports/upload_flow`;
      result.innerHTML = `<div class="files">
        <a href="${base}/${st.result.blockout}" target="_blank">▶ Blockout completo</a>
        <a href="${up}/contact_sheet.png" target="_blank">▦ Folha de contato</a>
        <a href="${up}/PLANO.md" target="_blank">✎ PLANO.md (rascunho de prompt por plano)</a>
        ${st.result.outputs.map((o) => `<a href="${up}/${o.clip}" target="_blank">▶ ${esc(o.clip)}</a>`).join("")}
      </div><button id="openFolderBtn" class="primary">Abrir pasta exports/upload_flow</button>`;
      $("#openFolderBtn").onclick = () => fetch(`./api/open-folder?project=${encodeURIComponent(S.project)}`, { method: "POST" });
    } catch (err) {
      S.exportingId = null;
      S.exportTimer = null;
      btn.textContent = "Exportar referência";
      $("#modalTitle").textContent = "Exportação falhou";
      log.textContent += "\nERRO de conexão: " + err.message;
    }
  };
  clearTimeout(S.exportTimer);
  poll();
}

// ---------- Modo Câmera (VCam) ----------
const vcam = createVCam({
  getPlan: () => S.plan,
  getSceneInfo: () => S.sceneInfo,
  getFocusTargets,
  applyTemplate,
  getFree: () => S.free,
  getTime: () => S.time,
  isPlaying: () => S.playing,
  currentPose,
  enterFree,
  exitFree,
  seek,
  setPlaying,
  setLens,
  aimAtTarget,
  recordKey,
  gotoShot,
  undo,
  toast,
  markDirty,
  locateCurrentShot: () => RT.locateShot(S.plan, S.time),
  setAspect: (w, h) => {
    pushHistory();
    S.plan.width = w;
    S.plan.height = h;
    changed();
  },
  triggerExport: () => doExport(),
  toggleReplayShot: () => {
    $("#optLoopShot").checked = true;
    setPlaying(!S.playing);
  },
  applyShotKeys: (shotIndex, keys) => {
    pushHistory();
    S.plan.shots[shotIndex].keys = keys;
    S.camMode = "plan";
    clearSel();
    changed();
  }
});

$("#filePlanInput").addEventListener("change", async (e) => {
  const f = e.target.files && e.target.files[0];
  e.target.value = "";
  if (!f) return;
  try {
    const parsed = JSON.parse(await f.text());
    if (!parsed || !Array.isArray(parsed.shots) || !parsed.shots.length) throw new Error("JSON sem planos (shots)");
    pushHistory();
    S.plan = parsed;
    ensureActions();
    clearSel();
    exitFree();
    changed();
    toast("camera-plan.json importado!");
  } catch (err) {
    toast("JSON inválido: " + err.message, 4000);
  }
});
$("#fileSceneInput").addEventListener("change", async (e) => {
  const f = e.target.files && e.target.files[0];
  e.target.value = "";
  if (!f) return;
  try {
    await loadLocalSceneFile(f);
  } catch (err) {
    $("#loading").classList.add("hidden");
    toast("Erro ao abrir scene.js: " + err.message, 4500);
  }
});
$("#vcamBtn").onclick = () => vcam.open();

// ---------- topo e transporte ----------
$("#projectSelect").addEventListener("change", (e) => loadProject(e.target.value));
$("#aspectSelect").addEventListener("change", (e) => {
  const [w, h] = e.target.value.split("x").map(Number);
  pushHistory();
  S.plan.width = w;
  S.plan.height = h;
  changed();
});
$("#undoBtn").onclick = undo;
$("#redoBtn").onclick = redo;
$("#saveBtn").onclick = save;
$("#exportBtn").onclick = doExport;
$("#helpBtn").onclick = () => $("#help").classList.remove("hidden");
$("#helpClose").onclick = () => $("#help").classList.add("hidden");
$("#modalClose").onclick = () => $("#modal").classList.add("hidden");
$("#recordBtn").onclick = recordKey;
$("#playBtn").onclick = () => setPlaying(!S.playing);
$("#prevBtn").onclick = () => gotoShot(-1);
$("#nextBtn").onclick = () => gotoShot(1);
$("#zoomIn").onclick = () => {
  S.zoom = clamp(S.zoom * 1.4, 1, 12);
  buildTimeline();
};
$("#zoomOut").onclick = () => {
  S.zoom = clamp(S.zoom / 1.4, 1, 12);
  buildTimeline();
};
for (const id of ["#optThirds", "#optSafe", "#optMap"]) $(id).addEventListener("change", markDirty);
window.addEventListener("beforeunload", (e) => {
  if (S.dirty) {
    e.preventDefault();
    e.returnValue = "";
  }
});

window.addEventListener("keydown", (e) => {
  const tag = (e.target.tagName || "").toLowerCase();
  const typing = tag === "input" || tag === "textarea" || tag === "select";
  const ctrl = e.ctrlKey || e.metaKey;
  if (ctrl && e.key.toLowerCase() === "s") {
    e.preventDefault();
    if (typing) e.target.blur();
    save();
    return;
  }
  if (typing) {
    if (e.key === "Escape") e.target.blur();
    return;
  }
  if (!S.plan) return;
  if (ctrl && e.key.toLowerCase() === "z") {
    e.preventDefault();
    e.shiftKey ? redo() : undo();
    return;
  }
  if (ctrl && e.key.toLowerCase() === "y") {
    e.preventDefault();
    redo();
    return;
  }
  if (ctrl) return;
  const f = 1 / fps();
  switch (e.code) {
    case "Space":
      e.preventDefault();
      setPlaying(!S.playing);
      break;
    case "KeyK":
      recordKey();
      break;
    case "Escape":
      if (vcam.isActive()) vcam.close();
      else if (!$("#help").classList.contains("hidden")) $("#help").classList.add("hidden");
      else if (S.camMode === "free") exitFree();
      else {
        clearSel();
        buildTimeline();
        renderInspector();
      }
      break;
    case "Delete":
    case "Backspace":
      deleteSelection();
      break;
    case "ArrowLeft":
      seek(S.time - (e.shiftKey ? 1 : f));
      break;
    case "ArrowRight":
      seek(S.time + (e.shiftKey ? 1 : f));
      break;
    case "Home":
      gotoShot(-1);
      break;
    case "End":
      gotoShot(1);
      break;
    case "BracketLeft":
      stepLens(-1);
      break;
    case "BracketRight":
      stepLens(1);
      break;
    case "KeyG":
      $("#optThirds").checked = !$("#optThirds").checked;
      markDirty();
      break;
    case "KeyM":
      $("#optMap").checked = !$("#optMap").checked;
      markDirty();
      break;
    default:
      if (["KeyW", "KeyA", "KeyS", "KeyD", "KeyQ", "KeyE", "ShiftLeft", "ShiftRight"].includes(e.code)) {
        keysDown.add(e.code);
        markDirty();
      }
      if (e.key === "?") $("#help").classList.remove("hidden");
  }
});
window.addEventListener("keyup", (e) => keysDown.delete(e.code));
window.addEventListener("blur", () => keysDown.clear());

// ---------- desenho ----------
function rebuildPaths() {
  helpers.remove(pathGroup);
  disposeObject(pathGroup);
  pathGroup = new THREE.Group();
  const cur = curShotIndex();
  S.plan.shots.forEach((shot, i) => {
    const pts = RT.sampleShotPath(shot, 48).map((c) => new THREE.Vector3(c.pos[0], c.pos[1], c.pos[2]));
    const line = new THREE.Line(
      new THREE.BufferGeometry().setFromPoints(pts),
      new THREE.LineBasicMaterial({ color: i === cur ? 0x4cc2ff : 0x9aa3b2, depthTest: false, transparent: true, opacity: i === cur ? 1 : 0.55 })
    );
    line.renderOrder = 15;
    pathGroup.add(line);
    const kp = new THREE.Points(
      new THREE.BufferGeometry().setFromPoints(shot.keys.map((k) => new THREE.Vector3(k.pos[0], k.pos[1], k.pos[2]))),
      new THREE.PointsMaterial({ color: 0xffb020, size: i === cur ? 7 : 5, sizeAttenuation: false, depthTest: false, transparent: true })
    );
    kp.renderOrder = 16;
    pathGroup.add(kp);
  });
  onLayer1(pathGroup);
  helpers.add(pathGroup);
  S.pathDirty = false;
  S.pathShot = cur;
}

const MAP = { w: 250, h: 170, pad: 12 };
// Se houver espaço, reserva a lateral direita para o mini-mapa e o quadro do filme não fica coberto.
function mapReserve() {
  if (vcam.isActive() || !$("#optMap").checked || view.w < 700 || view.h < 320) return 0;
  const reserve = MAP.w + MAP.pad * 2;
  return view.w - reserve > view.w * 0.58 ? reserve : 0;
}
function frameRect() {
  const A = S.plan.width / S.plan.height;
  const m = vcam.isActive() ? 4 : view.w < 700 ? 8 : 22;
  const right = mapReserve();
  const areaW = view.w - right;
  const aw = areaW - m * 2;
  const ah = view.h - m * 2;
  const fw = Math.min(aw, ah * A);
  const fh = fw / A;
  return { x: (areaW - fw) / 2, y: (view.h - fh) / 2, w: fw, h: fh, A };
}

function renderMain(pose) {
  const fr = frameRect();
  view.frame = fr;
  // A câmera cobre o canvas inteiro, mas o centro óptico fica no centro do quadro do filme (setViewOffset).
  const vF = (RT.lensVFov(pose.mm, fr.A) * Math.PI) / 180;
  const fullH = view.h;
  const vC = 2 * Math.atan(Math.tan(vF / 2) * (fullH / fr.h));
  camera.aspect = view.w / view.h;
  camera.fov = (vC * 180) / Math.PI;
  const cx = fr.x + fr.w / 2;
  const cy = fr.y + fr.h / 2;
  camera.setViewOffset(view.w, view.h, view.w / 2 - cx, view.h / 2 - cy, view.w, view.h);
  camera.position.fromArray(pose.pos);
  camera.lookAt(pose.tgt[0], pose.tgt[1], pose.tgt[2]);
  camera.updateProjectionMatrix();
  renderer.setScissorTest(false);
  renderer.setViewport(0, 0, view.w, view.h);
  renderer.render(S.world.scene, camera);
}

function renderMap(pose) {
  if (vcam.isActive() || !$("#optMap").checked || view.w < 700 || view.h < 320) {
    view.map = null;
    return;
  }
  const b = S.sceneInfo.bounds || { minX: -4, maxX: 4, minZ: -4, maxZ: 4 };
  const mw = MAP.w;
  const mh = MAP.h;
  const mx = view.w - mw - MAP.pad;
  const my = MAP.pad;
  view.map = { x: mx, y: my, w: mw, h: mh };
  const cx = (b.minX + b.maxX) / 2;
  const cz = (b.minZ + b.maxZ) / 2;
  const spanX = (b.maxX - b.minX) * 1.06;
  const spanZ = (b.maxZ - b.minZ) * 1.06;
  const asp = mw / mh;
  let hw;
  let hh;
  if (spanX / spanZ > asp) {
    hw = spanX / 2;
    hh = hw / asp;
  } else {
    hh = spanZ / 2;
    hw = hh * asp;
  }
  Object.assign(mapCam, { left: -hw, right: hw, top: hh, bottom: -hh });
  mapCam.position.set(cx, 30, cz);
  mapCam.up.set(0, 0, -1);
  mapCam.lookAt(cx, 0, cz);
  mapCam.updateProjectionMatrix();
  const sc = Math.max(hw, hh) / 5;
  gizmo.position.fromArray(pose.pos);
  gizmo.lookAt(pose.tgt[0], pose.tgt[1], pose.tgt[2]);
  gizmo.scale.setScalar(sc);
  tgtDot.position.fromArray(pose.tgt);
  tgtDot.scale.setScalar(sc * 0.8);
  targetMarkers.children.forEach((m) => m.scale.setScalar(sc * 0.9));
  const pa = aimLine.geometry.attributes.position;
  pa.setXYZ(0, pose.pos[0], pose.pos[1], pose.pos[2]);
  pa.setXYZ(1, pose.tgt[0], pose.tgt[1], pose.tgt[2]);
  pa.needsUpdate = true;
  const scene = S.world.scene;
  const fog = scene.fog;
  scene.fog = null;
  S.hiddenInMap.forEach((o) => (o.visible = false));
  const y = view.h - my - mh;
  renderer.setScissorTest(true);
  renderer.setScissor(mx, y, mw, mh);
  renderer.setViewport(mx, y, mw, mh);
  renderer.render(scene, mapCam);
  renderer.setScissorTest(false);
  renderer.setViewport(0, 0, view.w, view.h);
  scene.fog = fog;
  S.hiddenInMap.forEach((o) => (o.visible = true));
}

function drawOverlay(pose) {
  const c = octx;
  const { w, h } = view;
  const f = view.frame;
  c.clearRect(0, 0, w, h);
  c.fillStyle = "rgba(7,8,11,0.68)";
  c.beginPath();
  c.rect(0, 0, w, h);
  c.rect(f.x, f.y, f.w, f.h);
  c.fill("evenodd");
  c.strokeStyle = S.camMode === "free" ? "rgba(255,77,109,0.95)" : "rgba(255,255,255,0.55)";
  c.lineWidth = S.camMode === "free" ? 2 : 1;
  c.strokeRect(f.x + 0.5, f.y + 0.5, f.w - 1, f.h - 1);
  if ($("#optThirds").checked) {
    c.strokeStyle = "rgba(255,255,255,0.22)";
    c.lineWidth = 1;
    c.beginPath();
    for (const k of [1 / 3, 2 / 3]) {
      c.moveTo(f.x + f.w * k, f.y);
      c.lineTo(f.x + f.w * k, f.y + f.h);
      c.moveTo(f.x, f.y + f.h * k);
      c.lineTo(f.x + f.w, f.y + f.h * k);
    }
    c.stroke();
    const cx = f.x + f.w / 2;
    const cy = f.y + f.h / 2;
    c.beginPath();
    c.moveTo(cx - 8, cy);
    c.lineTo(cx + 8, cy);
    c.moveTo(cx, cy - 8);
    c.lineTo(cx, cy + 8);
    c.stroke();
  }
  if ($("#optSafe").checked) {
    c.setLineDash([6, 5]);
    c.strokeStyle = "rgba(255,210,90,0.6)";
    c.strokeRect(f.x + f.w * 0.05, f.y + f.h * 0.05, f.w * 0.9, f.h * 0.9);
    c.setLineDash([]);
  }
  if (!vcam.isActive()) {
    const loc = RT.locateShot(S.plan, S.time);
    const shot = S.plan.shots[loc.index];
    c.font = "600 12px Segoe UI, system-ui, sans-serif";
    const label = `S${pad(loc.index + 1)} · ${shot.name}`;
    const meta = `${Math.round(pose.mm)}mm · ${fmtT(S.time)}s`;
    c.fillStyle = "rgba(10,12,16,0.72)";
    const tw = Math.max(c.measureText(label).width, c.measureText(meta).width) + 18;
    c.fillRect(f.x + 10, f.y + 10, tw, 38);
    c.fillStyle = "#fff";
    c.fillText(label, f.x + 19, f.y + 26);
    c.fillStyle = "rgba(220,226,236,0.8)";
    c.font = "11px ui-monospace, Consolas, monospace";
    c.fillText(meta, f.x + 19, f.y + 41);
  }
  if (view.map) {
    const m = view.map;
    c.strokeStyle = "rgba(255,255,255,0.35)";
    c.lineWidth = 1;
    c.strokeRect(m.x + 0.5, m.y + 0.5, m.w - 1, m.h - 1);
    c.fillStyle = "rgba(10,12,16,0.75)";
    c.fillRect(m.x, m.y + m.h, 84, 18);
    c.fillStyle = "rgba(220,226,236,0.85)";
    c.font = "11px Segoe UI, system-ui, sans-serif";
    c.fillText("Mapa (de cima)", m.x + 6, m.y + m.h + 13);
  }
}

function syncLensUI(mm) {
  const r = Math.round(mm);
  if (Number($("#lensSlider").value) !== r && document.activeElement !== $("#lensSlider")) $("#lensSlider").value = r;
  $("#lensValue").textContent = r + "mm";
  for (const b of $("#lensChips").children) b.classList.toggle("on", Number(b.dataset.mm) === r);
}

let last = performance.now();
function frame(now) {
  const dt = Math.min(0.1, (now - last) / 1000);
  last = now;
  if (S.plan && S.world) {
    if (S.playing) {
      advance(dt);
      S.needsRender = true;
    }
    if (keysDown.size) {
      fly(dt);
      S.needsRender = true;
    }
    if (vcam.tick(dt)) {
      S.needsRender = true;
    }
    const cur = curShotIndex();
    if (S.pathDirty || cur !== S.pathShot) {
      const shotChanged = cur !== S.pathShot;
      rebuildPaths();
      if (shotChanged) buildTimeline();
      S.needsRender = true;
    }
    if (cur !== S.inspShot && !inspector.contains(document.activeElement)) {
      renderInspector();
      S.needsRender = true;
    }
    if (S.needsRender) {
      S.needsRender = false;
      const pose = currentPose();
      S.world.update(S.time, RT.evalActions(S.plan, S.time, pose, S.sceneInfo.lookTargets, (S.sceneInfo.toggles || []).map((t) => t.id)));
      renderMain(pose);
      renderMap(pose);
      drawOverlay(pose);
      updatePlayhead();
      syncLensUI(pose.mm);
      if (S.camMode === "free" && S.playing === false) updateBadgeThrottled();
    }
  }
  requestAnimationFrame(frame);
}
let badgeT = 0;
function updateBadgeThrottled() {
  const n = performance.now();
  if (n - badgeT > 250) {
    badgeT = n;
    updateBadge();
  }
}

// API de depuração/automação
window.__studio = { S, seek, recordKey, save, setLens, enterFree, exitFree, addLook, vcam, RT };
window.__view = view;

loadProjects().catch((e) => {
  console.error(e);
  $("#loading").textContent = "Erro ao carregar: " + e.message;
});
requestAnimationFrame(frame);
