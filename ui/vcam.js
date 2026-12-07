// Camera Studio — Modo Câmera (VCam) para celular (iPhone / Android) e WebXR 6DoF.
// Permite segurar o celular como câmera/monitor, mirar com o giroscópio real,
// andar/orbitar pela cena pelo polegar e gravar keyframes ou takes contínuos (● REC).

import * as THREE from "three";

const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const wrapAngle = (a) => Math.atan2(Math.sin(a), Math.cos(a));
const r3 = (v) => v.map((x) => Math.round(x * 1000) / 1000);

const ZEE = new THREE.Vector3(0, 0, 1);
const UP = new THREE.Vector3(0, 1, 0);
const Q1 = new THREE.Quaternion(-Math.sqrt(0.5), 0, 0, Math.sqrt(0.5)); // -PI/2 em X
const Q0 = new THREE.Quaternion();
const EULER = new THREE.Euler();
const DEV_Q = new THREE.Quaternion();
const FWD_V = new THREE.Vector3();

let xr8LoadPromise = null;
function loadXR8() {
  if (window.XR8 && window.XR8.XrController) return Promise.resolve(window.XR8);
  if (xr8LoadPromise) return xr8LoadPromise;
  xr8LoadPromise = new Promise((resolve, reject) => {
    const finish = () => {
      if (window.XR8 && window.XR8.XrController) resolve(window.XR8);
      else if (window.XR8 && window.XR8.loadChunk) {
        window.XR8.loadChunk("slam").then(() => resolve(window.XR8), reject);
      } else {
        reject(new Error("XR8 carregou sem módulo SLAM"));
      }
    };
    window.addEventListener("xrloaded", finish, { once: true });
    const s = document.createElement("script");
    s.src = "./vendor/xr8/xr.js";
    s.async = true;
    s.dataset.preloadChunks = "slam";
    s.onerror = () => {
      xr8LoadPromise = null;
      reject(new Error("Não foi possível carregar ./vendor/xr8/xr.js"));
    };
    document.head.appendChild(s);
  });
  return xr8LoadPromise;
}

function getScreenOrientationRad() {
  const angle =
    (window.screen && window.screen.orientation && typeof window.screen.orientation.angle === "number"
      ? window.screen.orientation.angle
      : typeof window.orientation === "number"
        ? window.orientation
        : 0) || 0;
  return THREE.MathUtils.degToRad(angle);
}

// Converte alpha/beta/gamma do DeviceOrientationEvent em yaw/pitch em mundo Three.js.
function deviceEulerToYawPitch(alphaDeg, betaDeg, gammaDeg) {
  const alpha = THREE.MathUtils.degToRad(alphaDeg || 0);
  const beta = THREE.MathUtils.degToRad(betaDeg || 0);
  const gamma = THREE.MathUtils.degToRad(gammaDeg || 0);
  const orient = getScreenOrientationRad();
  EULER.set(beta, alpha, -gamma, "YXZ");
  DEV_Q.setFromEuler(EULER);
  DEV_Q.multiply(Q1);
  DEV_Q.multiply(Q0.setFromAxisAngle(ZEE, -orient));
  FWD_V.set(0, 0, -1).applyQuaternion(DEV_Q).normalize();
  const yaw = Math.atan2(-FWD_V.x, -FWD_V.z);
  const pitch = Math.asin(clamp(FWD_V.y, -0.985, 0.985));
  return { yaw, pitch };
}

function camToYawPitch(pos, tgt) {
  const dx = tgt.x - pos.x;
  const dy = tgt.y - pos.y;
  const dz = tgt.z - pos.z;
  const dist = Math.max(0.05, Math.hypot(dx, dy, dz));
  const yaw = Math.atan2(-dx / dist, -dz / dist);
  const pitch = Math.asin(clamp(dy / dist, -0.985, 0.985));
  return { yaw, pitch, dist };
}

function applyYawPitch(pos, tgt, yaw, pitch, dist) {
  const cp = Math.cos(pitch);
  const sp = Math.sin(pitch);
  const fx = -Math.sin(yaw) * cp;
  const fy = sp;
  const fz = -Math.cos(yaw) * cp;
  tgt.set(pos.x + fx * dist, pos.y + fy * dist, pos.z + fz * dist);
}

const SMOOTH_LEVELS = {
  hand: { label: "Mão", rate: 18 },
  gimbal: { label: "Gimbal", rate: 8 },
  tripod: { label: "Tripé", rate: 3.5 }
};

export function createVCam(api) {
  const root = document.createElement("div");
  root.id = "vcamHud";
  root.className = "hidden";
  root.innerHTML = `
    <div class="vcam-top">
      <div class="vcam-group">
        <button id="vcamPrev" class="icon" title="Plano anterior">◀</button>
        <span id="vcamShotLabel" class="vcam-pill">S01</span>
        <button id="vcamNext" class="icon" title="Próximo plano">▶</button>
        <span id="vcamTime" class="vcam-mono">00.00s</span>
      </div>
      <div class="vcam-group">
        <div id="vcamLenses" class="vcam-lenses"></div>
        <select id="vcamAim" title="Mirar em"></select>
        <button id="vcamGyroBtn" title="Usa o giroscópio do celular para girar a câmera">Giroscópio</button>
        <button id="vcamXrBtn" title="Caminhar fisicamente na cena usando a câmera traseira (Visual SLAM 6DoF, direto no Safari/Chrome)">🚶 Caminhar</button>
        <button id="vcamFloorBtn" class="hidden" title="Altura fixa no chão (evita flutuar) ou altura livre 1:1">Chão: 1.55m</button>
        <button id="vcamCalibBtn" class="hidden" title="Calibrar proporção da sua sala e altura dos olhos">📐 Calibrar</button>
        <button id="vcamZeroBtn" class="hidden" title="Recalibra posição e frente da câmera">Zerar</button>
        <button id="vcamExitBtn" class="danger">✕ Sair</button>
      </div>
    </div>

    <div class="vcam-sides">
      <div class="vcam-left">
        <div id="vcamMoveMode" class="vcam-seg">
          <button data-mode="walk" class="on">Andar</button>
          <button data-mode="orbit">Orbitar</button>
        </div>
        <div id="vcamJoy" class="vcam-joy" aria-label="Mover câmera">
          <div class="vcam-joy-ring"></div>
          <div id="vcamJoyKnob" class="vcam-joy-knob"></div>
          <span class="vcam-joy-lbl">mover</span>
        </div>
        <div class="vcam-mini-row">
          <button id="vcamSpeedBtn" title="Velocidade de deslocamento">Vel: 1×</button>
          <button id="vcamSmoothBtn" title="Estabilização do giroscópio">Gimbal</button>
        </div>
      </div>

      <div class="vcam-right">
        <button id="vcamUpBtn" class="vcam-ped" title="Subir câmera">▲<small>subir</small></button>
        <button id="vcamDownBtn" class="vcam-ped" title="Descer câmera">▼<small>descer</small></button>
      </div>
    </div>

    <div class="vcam-bottom">
      <button id="vcamUndoBtn" class="icon" title="Desfazer">↶</button>
      <button id="vcamPlayBtn" title="Rever o plano atual">▶ Rever</button>
      <button id="vcamKeyBtn" title="Grava um keyframe na posição atual">+ Keyframe</button>
      <button id="vcamRecBtn" class="vcam-rec" title="Grava seu movimento ao vivo durante o plano">● REC take</button>
    </div>

    <div id="vcamCalib" class="hidden">
      <h4><span>📐 Calibrar espaço de caminhada</span><button id="vcamCalibClose" class="icon">✕</button></h4>

      <div class="vcam-cbox">
        <div class="vcam-crow"><b>1. Medir caminhando (mais preciso)</b><span id="vcamAbStatus" class="vcam-mono">—</span></div>
        <div class="vcam-cinfo">Fique numa ponta do seu espaço real, marque <b>A</b>, caminhe até a outra ponta e marque <b>B</b>. A proporção da cena 3D ajusta sozinha.</div>
        <div class="vcam-cbtns">
          <button id="vcamMarkA">1. Marcar Ponto A</button>
          <button id="vcamMarkB" class="primary" disabled>2. Cheguei no Ponto B</button>
        </div>
      </div>

      <div class="vcam-cbox">
        <div class="vcam-crow"><b>2. Ou informe o tamanho do seu espaço</b><span id="vcamRoomRead" class="vcam-mono">3.0m → 2.0×</span></div>
        <div class="vcam-crow">
          <span>Sua sala</span>
          <input id="vcamRoomRange" type="range" min="1.0" max="8.0" step="0.2" value="3.0">
          <span id="vcamSceneSpan" class="vcam-mono">cena 5.6m</span>
        </div>
        <div class="vcam-crow">
          <span>Altura chão</span>
          <input id="vcamEyeRange" type="range" min="0.8" max="2.0" step="0.05" value="1.55">
          <span id="vcamEyeRead" class="vcam-mono">1.55m</span>
        </div>
        <label class="chk"><input type="checkbox" id="vcamKeepInside" checked>Manter dentro das paredes da sala</label>
      </div>
    </div>
  `;
  document.body.appendChild(root);

  const $v = (sel) => root.querySelector(sel);
  const state = {
    active: false,
    moveMode: "walk", // "walk" | "orbit"
    speedIdx: 1,
    speeds: [0.5, 1.0, 2.0],
    smoothKey: "gimbal",
    gyroOn: false,
    gyroRaw: null,
    gyroCalibrated: false,
    yawOffset: 0,
    pitchOffset: 0,
    curYaw: 0,
    curPitch: 0,
    focusDist: 2.0,
    joy: { active: false, id: null, x: 0, y: 0 },
    pedestal: 0, // -1 | 0 | 1
    recording: false,
    recShot: 0,
    recStart: 0,
    recDur: 0,
    recSamples: [],
    recLastSample: -1,
    // Visual SLAM 6DoF (8th Wall self-hosted — funciona no Safari/Chrome do iPhone sem app!)
    slamOn: false,
    slamLoading: false,
    slamCanvas: null,
    slamCalibrated: false,
    slamOriginPos: new THREE.Vector3(),
    slamAlignQuat: new THREE.Quaternion(),
    slamBaseCamPos: new THREE.Vector3(),
    slamTargetPos: new THREE.Vector3(),
    slamTargetDir: new THREE.Vector3(0, 0, -1),
    slamSmoothPos: new THREE.Vector3(),
    slamSmoothDir: new THREE.Vector3(0, 0, -1),
    slamHasPose: false,
    slamLastRawPos: null,
    slamScale: 1.8,
    slamRoomMeters: 3.0,
    slamHeightMode: "floor", // "floor" (1.55m) | "low" (1.15m) | "free" (1:1 vertical)
    slamFloorY: 1.55,
    slamKeepInside: true,
    calibPointA: null
  };

  const CALIB_KEY = "camera-studio:vcam-calib";
  function loadSavedCalib() {
    try {
      const c = JSON.parse(localStorage.getItem(CALIB_KEY) || "null");
      if (!c) return;
      if (typeof c.scale === "number" && c.scale >= 0.3 && c.scale <= 12) state.slamScale = c.scale;
      if (typeof c.roomMeters === "number" && c.roomMeters >= 1 && c.roomMeters <= 12) state.slamRoomMeters = c.roomMeters;
      if (typeof c.floorY === "number" && c.floorY >= 0.5 && c.floorY <= 2.2) state.slamFloorY = c.floorY;
      if (typeof c.keepInside === "boolean") state.slamKeepInside = c.keepInside;
    } catch (_) {}
  }
  function saveCalib() {
    try {
      localStorage.setItem(
        CALIB_KEY,
        JSON.stringify({
          scale: Math.round(state.slamScale * 100) / 100,
          roomMeters: state.slamRoomMeters,
          floorY: Math.round(state.slamFloorY * 100) / 100,
          keepInside: state.slamKeepInside
        })
      );
    } catch (_) {}
  }
  loadSavedCalib();

  function sceneWalkSpan() {
    const b = (api.getSceneInfo() && api.getSceneInfo().bounds) || { minX: -3, maxX: 3, minZ: -2, maxZ: 3 };
    const sx = Math.max(1.5, b.maxX - b.minX - 0.9);
    const sz = Math.max(1.5, b.maxZ - b.minZ - 0.9);
    return Math.round(((sx + sz) / 2) * 10) / 10;
  }

  function clampInsideBounds(v) {
    if (!state.slamKeepInside) return;
    const b = api.getSceneInfo() && api.getSceneInfo().bounds;
    if (!b) return;
    const margin = 0.42;
    if (b.maxX - b.minX > margin * 2.5) v.x = clamp(v.x, b.minX + margin, b.maxX - margin);
    if (b.maxZ - b.minZ > margin * 2.5) v.z = clamp(v.z, b.minZ + margin, b.maxZ - margin);
  }

  // ---------- controles de lente e mira ----------
  const lensBox = $v("#vcamLenses");
  for (const mm of [24, 35, 50, 85]) {
    const b = document.createElement("button");
    b.textContent = mm + "mm";
    b.dataset.mm = mm;
    b.onclick = () => {
      api.setLens(mm);
      syncUI();
    };
    lensBox.appendChild(b);
  }

  function populateTargets() {
    const info = api.getSceneInfo() || {};
    const sel = $v("#vcamAim");
    const opts = [`<option value="">Mirar…</option>`];
    for (const [id, lt] of Object.entries(info.lookTargets || {})) {
      opts.push(`<option value="${id}">${lt.label || id}</option>`);
    }
    opts.push(`<option value="__center__">Centro</option>`);
    sel.innerHTML = opts.join("");
  }

  $v("#vcamAim").addEventListener("change", (e) => {
    const id = e.target.value;
    e.target.value = "";
    if (!id) return;
    api.aimAtTarget(id);
    calibrateGyroNow();
    if (state.slamOn) state.slamCalibrated = false;
  });

  // ---------- giroscópio ----------
  function onDeviceOrientation(e) {
    if (e.alpha == null && e.beta == null && e.gamma == null) return;
    state.gyroRaw = deviceEulerToYawPitch(e.alpha, e.beta, e.gamma);
    if (!state.gyroCalibrated) calibrateGyroNow();
  }

  function calibrateGyroNow() {
    const free = api.getFree();
    const cur = camToYawPitch(free.pos, free.tgt);
    state.curYaw = cur.yaw;
    state.curPitch = cur.pitch;
    state.focusDist = cur.dist;
    if (state.gyroRaw) {
      state.yawOffset = wrapAngle(cur.yaw - state.gyroRaw.yaw);
      state.pitchOffset = clamp(cur.pitch - state.gyroRaw.pitch, -1.2, 1.2);
      state.gyroCalibrated = true;
    } else {
      state.gyroCalibrated = false;
    }
  }

  async function toggleGyro() {
    if (state.gyroOn) {
      stopGyro();
      return;
    }
    if (typeof DeviceOrientationEvent === "undefined") {
      api.toast("Este dispositivo não expõe giroscópio.", 3200);
      return;
    }
    if (window.isSecureContext === false) {
      api.toast("Giroscópio exige HTTPS (no GitHub Pages funciona direto).", 3800);
      return;
    }
    try {
      if (typeof DeviceOrientationEvent.requestPermission === "function") {
        const res = await DeviceOrientationEvent.requestPermission();
        if (res !== "granted") {
          api.toast("Permissão de movimento negada no iPhone.", 3200);
          return;
        }
      }
    } catch (err) {
      api.toast("Erro ao pedir permissão do giroscópio: " + err.message, 3500);
      return;
    }
    api.enterFree();
    if (state.slamOn) stopSlam();
    state.gyroOn = true;
    state.gyroRaw = null;
    state.gyroCalibrated = false;
    calibrateGyroNow();
    window.addEventListener("deviceorientation", onDeviceOrientation, true);
    $v("#vcamGyroBtn").classList.add("on");
    updateSensorButtons();
    api.toast("Giroscópio ativo · mova o celular para mirar", 2400);
  }

  function stopGyro() {
    if (!state.gyroOn) return;
    state.gyroOn = false;
    window.removeEventListener("deviceorientation", onDeviceOrientation, true);
    $v("#vcamGyroBtn").classList.remove("on");
    updateSensorButtons();
  }

  function updateSensorButtons() {
    $v("#vcamZeroBtn").classList.toggle("hidden", !state.gyroOn && !state.slamOn);
    $v("#vcamCalibBtn").classList.toggle("hidden", !state.slamOn);
    $v("#vcamFloorBtn").classList.toggle("hidden", !state.slamOn);
    updateFloorBtnLabel();
    updateCalibReadout();
  }

  function defaultEyeHeight() {
    const info = api.getSceneInfo() || {};
    return typeof info.eyeHeight === "number" ? info.eyeHeight : 1.55;
  }

  function updateFloorBtnLabel() {
    const b = $v("#vcamFloorBtn");
    if (!b) return;
    if (state.slamHeightMode === "free") b.textContent = "Altura: livre";
    else b.textContent = `Chão: ${state.slamFloorY.toFixed(2)}m`;
  }

  function updateCalibReadout() {
    const span = sceneWalkSpan();
    $v("#vcamCalibBtn").textContent = `📐 ${state.slamScale.toFixed(1)}×`;
    $v("#vcamRoomRange").value = clamp(state.slamRoomMeters, 1, 8);
    $v("#vcamRoomRead").textContent = `${state.slamRoomMeters.toFixed(1)}m → ${state.slamScale.toFixed(2)}×`;
    $v("#vcamSceneSpan").textContent = `cena ${span.toFixed(1)}m`;
    $v("#vcamEyeRange").value = clamp(state.slamFloorY, 0.8, 2.0);
    $v("#vcamEyeRead").textContent = `${state.slamFloorY.toFixed(2)}m`;
    $v("#vcamKeepInside").checked = state.slamKeepInside;
  }

  // ---------- Visual SLAM 6DoF (8th Wall — caminhar fisicamente no Safari/Chrome do iPhone!) ----------
  function calibrateSlamFromPose(rawPos, rawRot) {
    const free = api.getFree();
    // Ao calibrar, mantém a câmera plantada na altura natural do chão (sem flutuar)
    if (state.slamHeightMode !== "free") {
      const dy = state.slamFloorY - free.pos.y;
      free.pos.y = state.slamFloorY;
      free.tgt.y += dy;
    }
    const cur = camToYawPitch(free.pos, free.tgt);
    state.focusDist = cur.dist;
    state.slamBaseCamPos.copy(free.pos);
    state.slamOriginPos.set(rawPos.x, rawPos.y, rawPos.z);
    const q = new THREE.Quaternion(rawRot.x, rawRot.y, rawRot.z, rawRot.w);
    const d = new THREE.Vector3(0, 0, -1).applyQuaternion(q).normalize();
    const slamYaw = Math.atan2(-d.x, -d.z);
    const alignYaw = wrapAngle(cur.yaw - slamYaw);
    state.slamAlignQuat.setFromAxisAngle(UP, alignYaw);
    state.slamSmoothPos.copy(free.pos);
    state.slamTargetPos.copy(free.pos);
    const initDir = free.tgt.clone().sub(free.pos).normalize();
    state.slamSmoothDir.copy(initDir);
    state.slamTargetDir.copy(initDir);
    state.slamCalibrated = true;
  }

  function ensureSlamCanvas() {
    if (state.slamCanvas) return state.slamCanvas;
    const c = document.createElement("canvas");
    c.id = "xr8SlamCanvas";
    c.width = 320;
    c.height = 240;
    c.style.cssText = "position:fixed;left:-9999px;top:0;width:320px;height:240px;opacity:0;pointer-events:none;";
    document.body.appendChild(c);
    state.slamCanvas = c;
    return c;
  }

  async function toggleSlam() {
    if (state.slamOn) {
      stopSlam();
      api.toast("Caminhar 6DoF encerrado");
      return;
    }
    if (state.slamLoading) return;
    if (window.isSecureContext === false) {
      api.toast("Caminhar 6DoF exige HTTPS (use o link do GitHub Pages).", 4000);
      return;
    }
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      api.toast("Este navegador não liberou acesso à câmera traseira.", 3800);
      return;
    }
    // IMPORTANTE no iOS: pedir permissão de movimento/orientação SINCRONAMENTE no toque, antes de qualquer fetch!
    try {
      if (typeof DeviceOrientationEvent !== "undefined" && typeof DeviceOrientationEvent.requestPermission === "function") {
        await DeviceOrientationEvent.requestPermission();
      }
      if (typeof DeviceMotionEvent !== "undefined" && typeof DeviceMotionEvent.requestPermission === "function") {
        await DeviceMotionEvent.requestPermission();
      }
    } catch (_) {}

    state.slamLoading = true;
    const btn = $v("#vcamXrBtn");
    btn.textContent = "Carregando…";
    try {
      stopGyro();
      api.enterFree();
      // Coloca imediatamente o operador em pé no chão (altura natural dos olhos/peito)
      state.slamHeightMode = "floor";
      if (!(state.slamFloorY >= 0.8 && state.slamFloorY <= 2.0)) state.slamFloorY = defaultEyeHeight();
      const free = api.getFree();
      const dyInit = state.slamFloorY - free.pos.y;
      free.pos.y = state.slamFloorY;
      free.tgt.y += dyInit;
      clampInsideBounds(free.pos);
      api.markDirty();
      const XR8 = await loadXR8();
      XR8.clearCameraPipelineModules();
      XR8.XrController.configure({ disableWorldTracking: false, scale: "responsive" });
      state.slamCalibrated = false;
      state.slamHasPose = false;

      const tmpDelta = new THREE.Vector3();
      const tmpQ = new THREE.Quaternion();
      const tmpDir = new THREE.Vector3();

      XR8.addCameraPipelineModules([
        XR8.GlTextureRenderer.pipelineModule(),
        XR8.XrController.pipelineModule(),
        {
          name: "camera-studio-slam",
          onCameraStatusChange: ({ status }) => {
            if (status === "failed") {
              stopSlam();
              api.toast("Permissão da câmera negada ou câmera ocupada.", 4000);
            }
          },
          onUpdate: ({ processCpuResult }) => {
            if (!state.slamOn) return;
            const reality = processCpuResult && processCpuResult.reality;
            if (!reality || !reality.position || !reality.rotation) return;
            const p = reality.position;
            const r = reality.rotation;
            if (!Number.isFinite(p.x) || !Number.isFinite(r.w)) return;
            state.slamLastRawPos = { x: p.x, y: p.y, z: p.z };
            if (!state.slamCalibrated) {
              calibrateSlamFromPose(p, r);
              api.toast(`No chão (${state.slamFloorY.toFixed(2)}m · ${state.slamScale.toFixed(1)}×) · caminhe devagar!`, 2800);
            }
            const sc = state.slamScale;
            // Deslocamento horizontal no plano do chão (multiplicado pela proporção calibrada)
            tmpDelta.set(p.x - state.slamOriginPos.x, 0, p.z - state.slamOriginPos.z);
            tmpDelta.applyQuaternion(state.slamAlignQuat).multiplyScalar(sc);
            // Altura Y: travada no chão por padrão (zero flutuação); no modo "livre" usa 1:1 real (sem multiplicar por sc)
            const targetY =
              state.slamHeightMode === "free"
                ? clamp(state.slamBaseCamPos.y + (p.y - state.slamOriginPos.y), 0.35, 2.45)
                : state.slamFloorY;
            state.slamTargetPos.set(state.slamBaseCamPos.x + tmpDelta.x, targetY, state.slamBaseCamPos.z + tmpDelta.z);
            clampInsideBounds(state.slamTargetPos);

            tmpQ.set(r.x, r.y, r.z, r.w);
            tmpQ.premultiply(state.slamAlignQuat);
            tmpDir.set(0, 0, -1).applyQuaternion(tmpQ).normalize();
            state.slamTargetDir.copy(tmpDir);
            state.slamHasPose = true;
            api.markDirty();
          }
        }
      ]);

      state.slamOn = true;
      btn.classList.add("on");
      btn.textContent = "🚶 6DoF ON";
      updateSensorButtons();

      const canvas = ensureSlamCanvas();
      XR8.run({
        canvas,
        allowedDevices: XR8.XrConfig.device().ANY,
        cameraConfig: { direction: XR8.XrConfig.camera().BACK },
        ownRunLoop: true
      });
    } catch (err) {
      stopSlam();
      api.toast("Não foi possível iniciar Caminhar 6DoF: " + (err && err.message ? err.message : String(err)), 4500);
    } finally {
      state.slamLoading = false;
      if (!state.slamOn) btn.textContent = "🚶 Caminhar";
    }
  }

  function stopSlam() {
    state.slamOn = false;
    state.slamCalibrated = false;
    state.slamHasPose = false;
    state.slamLastRawPos = null;
    state.calibPointA = null;
    $v("#vcamCalib").classList.add("hidden");
    try {
      if (window.XR8) {
        window.XR8.stop();
        window.XR8.clearCameraPipelineModules();
      }
    } catch (_) {}
    const btn = $v("#vcamXrBtn");
    btn.classList.remove("on");
    btn.textContent = "🚶 Caminhar";
    updateSensorButtons();
  }

  // ---------- joystick de polegar (multi-touch) ----------
  const joyEl = $v("#vcamJoy");
  const knobEl = $v("#vcamJoyKnob");
  const JOY_R = 46;

  function updateJoyVisual() {
    knobEl.style.transform = `translate(${state.joy.x * JOY_R}px, ${state.joy.y * JOY_R}px)`;
  }

  function readJoy(e) {
    const r = joyEl.getBoundingClientRect();
    const cx = r.left + r.width / 2;
    const cy = r.top + r.height / 2;
    let dx = (e.clientX - cx) / JOY_R;
    let dy = (e.clientY - cy) / JOY_R;
    const mag = Math.hypot(dx, dy);
    if (mag > 1) {
      dx /= mag;
      dy /= mag;
    }
    state.joy.x = Math.abs(dx) < 0.08 ? 0 : dx;
    state.joy.y = Math.abs(dy) < 0.08 ? 0 : dy;
    updateJoyVisual();
  }

  joyEl.addEventListener("pointerdown", (e) => {
    e.preventDefault();
    e.stopPropagation();
    joyEl.setPointerCapture(e.pointerId);
    state.joy.active = true;
    state.joy.id = e.pointerId;
    api.enterFree();
    readJoy(e);
  });
  joyEl.addEventListener("pointermove", (e) => {
    if (!state.joy.active || e.pointerId !== state.joy.id) return;
    e.preventDefault();
    readJoy(e);
  });
  const endJoy = (e) => {
    if (!state.joy.active || e.pointerId !== state.joy.id) return;
    state.joy.active = false;
    state.joy.id = null;
    state.joy.x = 0;
    state.joy.y = 0;
    updateJoyVisual();
  };
  joyEl.addEventListener("pointerup", endJoy);
  joyEl.addEventListener("pointercancel", endJoy);

  // Pedestal subir / descer
  function bindPedestal(btn, dir) {
    btn.addEventListener("pointerdown", (e) => {
      e.preventDefault();
      e.stopPropagation();
      btn.setPointerCapture(e.pointerId);
      api.enterFree();
      state.pedestal = dir;
    });
    const stop = () => {
      if (state.pedestal === dir) state.pedestal = 0;
    };
    btn.addEventListener("pointerup", stop);
    btn.addEventListener("pointercancel", stop);
  }
  bindPedestal($v("#vcamUpBtn"), 1);
  bindPedestal($v("#vcamDownBtn"), -1);

  // Modo andar / orbitar
  $v("#vcamMoveMode").addEventListener("click", (e) => {
    const b = e.target.closest("button[data-mode]");
    if (!b) return;
    state.moveMode = b.dataset.mode;
    for (const c of $v("#vcamMoveMode").children) c.classList.toggle("on", c === b);
    $v(".vcam-joy-lbl").textContent = state.moveMode === "orbit" ? "orbitar" : "mover";
  });

  $v("#vcamSpeedBtn").onclick = () => {
    state.speedIdx = (state.speedIdx + 1) % state.speeds.length;
    $v("#vcamSpeedBtn").textContent = `Vel: ${state.speeds[state.speedIdx]}×`;
  };
  $v("#vcamSmoothBtn").onclick = () => {
    const order = ["hand", "gimbal", "tripod"];
    state.smoothKey = order[(order.indexOf(state.smoothKey) + 1) % order.length];
    $v("#vcamSmoothBtn").textContent = SMOOTH_LEVELS[state.smoothKey].label;
  };

  // ---------- gravação de take ao vivo (● REC) ----------
  function pushSample(localT) {
    const pose = api.currentPose();
    state.recSamples.push({
      t: Math.round(localT * 1000) / 1000,
      pos: r3(pose.pos),
      tgt: r3(pose.tgt),
      mm: Math.round(pose.mm * 10) / 10,
      curve: "pass"
    });
    state.recLastSample = localT;
  }

  function startTakeRec() {
    const loc = api.locateCurrentShot();
    const shot = api.getPlan().shots[loc.index];
    api.enterFree();
    api.setPlaying(false);
    state.recording = true;
    state.recShot = loc.index;
    state.recStart = loc.start;
    state.recDur = shot.duration;
    state.recSamples = [];
    state.recLastSample = -1;
    api.seek(loc.start, { toPlan: false });
    pushSample(0);
    $v("#vcamRecBtn").classList.add("recording");
    $v("#vcamRecBtn").textContent = "■ Parar (0.0s)";
    api.toast(`Gravando take em S${String(loc.index + 1).padStart(2, "0")} (${shot.duration}s)…`, 2000);
  }

  function finishTakeRec() {
    if (!state.recording) return;
    state.recording = false;
    $v("#vcamRecBtn").classList.remove("recording");
    $v("#vcamRecBtn").textContent = "● REC take";
    if (state.recSamples.length < 2) {
      api.toast("Take muito curto (nada alterado)");
      return;
    }
    const keys = state.recSamples;
    keys[0].t = 0;
    keys[0].curve = "stop";
    keys[keys.length - 1].curve = "stop";
    api.applyShotKeys(state.recShot, keys);
    api.seek(state.recStart, { toPlan: true });
    api.toast(`Take gravado (${keys.length} keyframes)! Toque ▶ Rever para conferir.`, 3200);
  }

  // ---------- botões ----------
  $v("#vcamGyroBtn").onclick = toggleGyro;
  $v("#vcamZeroBtn").onclick = () => {
    if (state.slamOn) {
      state.slamCalibrated = false;
      api.toast("Origem 6DoF zerada na posição atual");
    } else {
      calibrateGyroNow();
      api.toast("Frente recalibrada");
    }
  };
  $v("#vcamFloorBtn").onclick = () => {
    const eye = defaultEyeHeight();
    if (state.slamHeightMode === "floor") {
      state.slamHeightMode = "low";
      state.slamFloorY = 1.15;
    } else if (state.slamHeightMode === "low") {
      state.slamHeightMode = "free";
    } else {
      state.slamHeightMode = "floor";
      state.slamFloorY = eye;
    }
    updateFloorBtnLabel();
    if (state.slamOn) {
      if (state.slamHeightMode !== "free") {
        state.slamBaseCamPos.y = state.slamFloorY;
        state.slamTargetPos.y = state.slamFloorY;
      } else {
        state.slamCalibrated = false;
      }
      api.markDirty();
    }
    api.toast(
      state.slamHeightMode === "free"
        ? "Altura livre (1:1 real · agachar/levantar acompanha)"
        : `Altura travada no chão (${state.slamFloorY.toFixed(2)}m)`
    );
  };
  $v("#vcamCalibBtn").onclick = () => {
    updateCalibReadout();
    $v("#vcamCalib").classList.toggle("hidden");
  };
  $v("#vcamCalibClose").onclick = () => $v("#vcamCalib").classList.add("hidden");
  $v("#vcamMarkA").onclick = () => {
    if (!state.slamLastRawPos) {
      api.toast("Mova o celular um pouco primeiro para o rastreamento travar.", 3000);
      return;
    }
    state.calibPointA = { ...state.slamLastRawPos };
    $v("#vcamMarkB").disabled = false;
    $v("#vcamAbStatus").textContent = "A marcado · caminhe até B";
    api.toast("Ponto A marcado! Caminhe até a outra ponta e toque no Ponto B.", 3000);
  };
  $v("#vcamMarkB").onclick = () => {
    if (!state.calibPointA || !state.slamLastRawPos) return;
    const dx = state.slamLastRawPos.x - state.calibPointA.x;
    const dz = state.slamLastRawPos.z - state.calibPointA.z;
    const distReal = Math.hypot(dx, dz);
    if (distReal < 0.15) {
      api.toast("Distância muito curta — caminhe pelo menos 1 passo até o Ponto B.", 3200);
      return;
    }
    const span = sceneWalkSpan();
    state.slamScale = clamp(span / distReal, 0.4, 8.0);
    state.slamRoomMeters = Math.round(distReal * 10) / 10;
    state.calibPointA = null;
    state.slamCalibrated = false;
    $v("#vcamMarkB").disabled = true;
    $v("#vcamAbStatus").textContent = `Calibrado (${state.slamScale.toFixed(2)}×)`;
    saveCalib();
    updateCalibReadout();
    api.toast(`Espaço calibrado! Seu trajeto equivale a ${span.toFixed(1)}m na cena (${state.slamScale.toFixed(2)}×).`, 3500);
  };
  $v("#vcamRoomRange").addEventListener("input", (e) => {
    state.slamRoomMeters = Number(e.target.value);
    state.slamScale = clamp(sceneWalkSpan() / Math.max(0.5, state.slamRoomMeters), 0.4, 8.0);
    state.slamCalibrated = false;
    saveCalib();
    updateCalibReadout();
  });
  $v("#vcamEyeRange").addEventListener("input", (e) => {
    state.slamFloorY = Number(e.target.value);
    state.slamHeightMode = "floor";
    if (state.slamOn) {
      state.slamBaseCamPos.y = state.slamFloorY;
      state.slamTargetPos.y = state.slamFloorY;
      const free = api.getFree();
      const dy = state.slamFloorY - free.pos.y;
      free.pos.y = state.slamFloorY;
      free.tgt.y += dy;
      api.markDirty();
    }
    saveCalib();
    updateFloorBtnLabel();
    updateCalibReadout();
  });
  $v("#vcamKeepInside").addEventListener("change", (e) => {
    state.slamKeepInside = e.target.checked;
    saveCalib();
  });
  $v("#vcamXrBtn").onclick = toggleSlam;
  $v("#vcamExitBtn").onclick = close;
  $v("#vcamPrev").onclick = () => {
    if (state.recording) finishTakeRec();
    api.gotoShot(-1);
    syncUI();
  };
  $v("#vcamNext").onclick = () => {
    if (state.recording) finishTakeRec();
    api.gotoShot(1);
    syncUI();
  };
  $v("#vcamUndoBtn").onclick = () => {
    api.undo();
    syncUI();
  };
  $v("#vcamPlayBtn").onclick = () => {
    if (state.recording) finishTakeRec();
    api.toggleReplayShot();
    syncUI();
  };
  $v("#vcamKeyBtn").onclick = () => {
    if (state.recording) finishTakeRec();
    api.recordKey();
    syncUI();
  };
  $v("#vcamRecBtn").onclick = () => {
    if (state.recording) finishTakeRec();
    else startTakeRec();
  };

  function syncUI() {
    if (!state.active || !api.getPlan()) return;
    const loc = api.locateCurrentShot();
    const shot = api.getPlan().shots[loc.index];
    $v("#vcamShotLabel").textContent = `S${String(loc.index + 1).padStart(2, "0")} · ${shot.name}`;
    $v("#vcamTime").textContent = `${loc.local.toFixed(2)}s / ${shot.duration.toFixed(1)}s`;
    const mm = Math.round(api.currentPose().mm);
    for (const b of lensBox.children) b.classList.toggle("on", Number(b.dataset.mm) === mm);
    $v("#vcamPlayBtn").textContent = api.isPlaying() ? "❚❚ Pausar" : "▶ Rever";
  }

  // ---------- loop por frame chamado pelo studio.js ----------
  function tick(dt) {
    if (!state.active) return false;
    let moved = false;

    // 1. Visual SLAM 6DoF (posição física + orientação) ou Giroscópio 3DoF
    if (state.slamOn && state.slamHasPose && !api.isPlaying()) {
      const free = api.getFree();
      const alpha = 1 - Math.exp(-SMOOTH_LEVELS[state.smoothKey].rate * dt);
      state.slamSmoothPos.lerp(state.slamTargetPos, alpha);
      state.slamSmoothDir.lerp(state.slamTargetDir, alpha).normalize();
      free.pos.copy(state.slamSmoothPos);
      free.tgt.copy(free.pos).addScaledVector(state.slamSmoothDir, state.focusDist);
      moved = true;
    } else if (state.gyroOn && state.gyroRaw && state.gyroCalibrated && !api.isPlaying()) {
      const free = api.getFree();
      const targetYaw = wrapAngle(state.gyroRaw.yaw + state.yawOffset);
      const targetPitch = clamp(state.gyroRaw.pitch + state.pitchOffset, -1.35, 1.35);
      const alpha = 1 - Math.exp(-SMOOTH_LEVELS[state.smoothKey].rate * dt);
      state.curYaw = wrapAngle(state.curYaw + wrapAngle(targetYaw - state.curYaw) * alpha);
      state.curPitch = state.curPitch + (targetPitch - state.curPitch) * alpha;
      applyYawPitch(free.pos, free.tgt, state.curYaw, state.curPitch, state.focusDist);
      moved = true;
    }

    // 2. Joystick de andar / orbitar + pedestal (também desloca a base quando SLAM 6DoF está ligado!)
    const speed = state.speeds[state.speedIdx] * 1.45 * dt;
    if ((state.joy.x !== 0 || state.joy.y !== 0 || state.pedestal !== 0) && !api.isPlaying()) {
      api.enterFree();
      const free = api.getFree();
      if (state.moveMode === "orbit") {
        const off = free.pos.clone().sub(free.tgt);
        const sph = new THREE.Spherical().setFromVector3(off);
        sph.theta -= state.joy.x * 1.35 * state.speeds[state.speedIdx] * dt;
        sph.radius = clamp(sph.radius * Math.exp(state.joy.y * 0.9 * state.speeds[state.speedIdx] * dt), 0.15, 30);
        off.setFromSpherical(sph);
        const prevPos = free.pos.clone();
        free.pos.copy(free.tgt).add(off);
        if (state.pedestal !== 0) {
          const dy = state.pedestal * speed * 0.7;
          free.pos.y = clamp(free.pos.y + dy, 0.35, 2.45);
          free.tgt.y += dy;
          if (state.slamOn) {
            state.slamFloorY = free.pos.y;
            state.slamBaseCamPos.y = free.pos.y;
            updateFloorBtnLabel();
          }
        }
        if (state.slamOn) {
          state.slamBaseCamPos.x += free.pos.x - prevPos.x;
          state.slamBaseCamPos.z += free.pos.z - prevPos.z;
        }
        calibrateGyroNow();
      } else {
        const fwd = free.tgt.clone().sub(free.pos);
        fwd.y = 0;
        if (fwd.lengthSq() < 1e-6) fwd.set(0, 0, -1);
        fwd.normalize();
        const right = new THREE.Vector3().crossVectors(fwd, new THREE.Vector3(0, 1, 0)).normalize();
        const dy = state.pedestal * speed * 0.7;
        const delta = fwd
          .multiplyScalar(-state.joy.y * speed)
          .add(right.multiplyScalar(state.joy.x * speed));
        free.pos.add(delta);
        free.tgt.add(delta);
        if (dy !== 0) {
          const nextY = clamp(free.pos.y + dy, 0.35, 2.45);
          const actualDy = nextY - free.pos.y;
          free.pos.y = nextY;
          free.tgt.y += actualDy;
          if (state.slamOn) {
            state.slamFloorY = nextY;
            state.slamBaseCamPos.y = nextY;
            updateFloorBtnLabel();
          }
        }
        if (state.slamOn) {
          state.slamBaseCamPos.x += delta.x;
          state.slamBaseCamPos.z += delta.z;
        }
      }
      moved = true;
    }

    // 3. Gravação de take ao vivo (● REC)
    if (state.recording) {
      const nextTime = api.getTime() + dt;
      const local = nextTime - state.recStart;
      if (local >= state.recDur) {
        api.seek(state.recStart + state.recDur, { toPlan: false });
        pushSample(state.recDur);
        finishTakeRec();
      } else {
        api.seek(nextTime, { toPlan: false });
        if (local - state.recLastSample >= 0.2) pushSample(local);
        $v("#vcamRecBtn").textContent = `■ Parar (${local.toFixed(1)}s)`;
      }
      moved = true;
    }

    if (moved || api.isPlaying()) syncUI();
    return moved;
  }

  function open() {
    if (!api.getPlan()) return;
    state.active = true;
    document.body.classList.add("vcam-open");
    root.classList.remove("hidden");
    populateTargets();
    api.enterFree();
    calibrateGyroNow();
    syncUI();
    api.markDirty();
  }

  function close() {
    if (!state.active) return;
    if (state.recording) finishTakeRec();
    stopGyro();
    stopSlam();
    state.active = false;
    document.body.classList.remove("vcam-open");
    root.classList.add("hidden");
    api.markDirty();
  }

  return {
    open,
    close,
    tick,
    syncUI,
    isActive: () => state.active
  };
}
