// Camera Studio — Modo Câmera (VCam) para celular (iPhone / Android) e WebXR 6DoF.
// Permite segurar o celular como câmera/monitor, mirar com o giroscópio real,
// andar/orbitar pela cena pelo polegar e gravar keyframes ou takes contínuos (● REC).

import * as THREE from "three";

const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const wrapAngle = (a) => Math.atan2(Math.sin(a), Math.cos(a));
const r3 = (v) => v.map((x) => Math.round(x * 1000) / 1000);

const ZEE = new THREE.Vector3(0, 0, 1);
const Q1 = new THREE.Quaternion(-Math.sqrt(0.5), 0, 0, Math.sqrt(0.5)); // -PI/2 em X
const Q0 = new THREE.Quaternion();
const EULER = new THREE.Euler();
const DEV_Q = new THREE.Quaternion();
const FWD_V = new THREE.Vector3();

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
        <button id="vcamZeroBtn" class="hidden" title="Recalibra a frente da câmera">Zerar frente</button>
        <button id="vcamXrBtn" title="Andar fisicamente no ambiente (requer WebXR AR)">AR 6DoF</button>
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
    xrSession: null,
    xrRefSpace: null,
    xrOriginPos: null,
    xrBaseCamPos: null,
    xrScale: 1.5
  };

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
    state.gyroOn = true;
    state.gyroRaw = null;
    state.gyroCalibrated = false;
    calibrateGyroNow();
    window.addEventListener("deviceorientation", onDeviceOrientation, true);
    $v("#vcamGyroBtn").classList.add("on");
    $v("#vcamZeroBtn").classList.remove("hidden");
    api.toast("Giroscópio ativo · mova o celular para mirar", 2400);
  }

  function stopGyro() {
    if (!state.gyroOn) return;
    state.gyroOn = false;
    window.removeEventListener("deviceorientation", onDeviceOrientation, true);
    $v("#vcamGyroBtn").classList.remove("on");
    $v("#vcamZeroBtn").classList.add("hidden");
  }

  // ---------- WebXR AR 6DoF (passos físicos quando suportado) ----------
  async function toggleWebXR() {
    if (state.xrSession) {
      await state.xrSession.end().catch(() => {});
      state.xrSession = null;
      $v("#vcamXrBtn").classList.remove("on");
      api.toast("AR 6DoF encerrado");
      return;
    }
    if (!navigator.xr) {
      api.toast("AR 6DoF (WebXR) bloqueado no Safari/Chrome do iOS. Use Giroscópio + polegar ou abra no WebXR Viewer.", 5000);
      return;
    }
    let supported = false;
    try {
      supported = await navigator.xr.isSessionSupported("immersive-ar");
    } catch (_) {}
    if (!supported) {
      api.toast("WebXR AR não disponível neste navegador. Use Giroscópio + polegar para andar na cena.", 4500);
      return;
    }
    try {
      const session = await navigator.xr.requestSession("immersive-ar", {
        optionalFeatures: ["dom-overlay", "local"],
        domOverlay: { root }
      });
      state.xrSession = session;
      state.xrOriginPos = null;
      api.enterFree();
      state.xrBaseCamPos = api.getFree().pos.clone();
      state.xrRefSpace = await session.requestReferenceSpace("local");
      $v("#vcamXrBtn").classList.add("on");
      stopGyro();
      api.toast("AR 6DoF ativo · caminhe para mover a câmera!", 3000);
      session.addEventListener("end", () => {
        state.xrSession = null;
        $v("#vcamXrBtn").classList.remove("on");
      });
      const onXRFrame = (_t, xrFrame) => {
        if (!state.xrSession) return;
        const pose = xrFrame.getViewerPose(state.xrRefSpace);
        if (pose) {
          const p = pose.transform.position;
          const o = pose.transform.orientation;
          if (!state.xrOriginPos) state.xrOriginPos = new THREE.Vector3(p.x, p.y, p.z);
          const free = api.getFree();
          const dx = (p.x - state.xrOriginPos.x) * state.xrScale;
          const dy = (p.y - state.xrOriginPos.y) * state.xrScale;
          const dz = (p.z - state.xrOriginPos.z) * state.xrScale;
          free.pos.set(state.xrBaseCamPos.x + dx, Math.max(0.15, state.xrBaseCamPos.y + dy), state.xrBaseCamPos.z + dz);
          const q = new THREE.Quaternion(o.x, o.y, o.z, o.w);
          const dir = new THREE.Vector3(0, 0, -1).applyQuaternion(q).normalize();
          free.tgt.copy(free.pos).addScaledVector(dir, state.focusDist);
          api.markDirty();
        }
        session.requestAnimationFrame(onXRFrame);
      };
      session.requestAnimationFrame(onXRFrame);
    } catch (err) {
      api.toast("Não foi possível iniciar AR 6DoF: " + err.message, 4000);
    }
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
    calibrateGyroNow();
    api.toast("Frente recalibrada");
  };
  $v("#vcamXrBtn").onclick = toggleWebXR;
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

    // 1. Giroscópio suave
    if (state.gyroOn && state.gyroRaw && state.gyroCalibrated && !api.isPlaying()) {
      const free = api.getFree();
      const targetYaw = wrapAngle(state.gyroRaw.yaw + state.yawOffset);
      const targetPitch = clamp(state.gyroRaw.pitch + state.pitchOffset, -1.35, 1.35);
      const alpha = 1 - Math.exp(-SMOOTH_LEVELS[state.smoothKey].rate * dt);
      state.curYaw = wrapAngle(state.curYaw + wrapAngle(targetYaw - state.curYaw) * alpha);
      state.curPitch = state.curPitch + (targetPitch - state.curPitch) * alpha;
      applyYawPitch(free.pos, free.tgt, state.curYaw, state.curPitch, state.focusDist);
      moved = true;
    }

    // 2. Joystick de andar / orbitar + pedestal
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
        free.pos.copy(free.tgt).add(off);
        if (state.pedestal !== 0) {
          free.pos.y += state.pedestal * speed * 0.7;
          free.tgt.y += state.pedestal * speed * 0.7;
        }
        calibrateGyroNow();
      } else {
        const fwd = free.tgt.clone().sub(free.pos);
        fwd.y = 0;
        if (fwd.lengthSq() < 1e-6) fwd.set(0, 0, -1);
        fwd.normalize();
        const right = new THREE.Vector3().crossVectors(fwd, new THREE.Vector3(0, 1, 0)).normalize();
        const delta = fwd
          .multiplyScalar(-state.joy.y * speed)
          .add(right.multiplyScalar(state.joy.x * speed))
          .add(new THREE.Vector3(0, state.pedestal * speed * 0.7, 0));
        free.pos.add(delta);
        free.tgt.add(delta);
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
    if (state.xrSession) state.xrSession.end().catch(() => {});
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
