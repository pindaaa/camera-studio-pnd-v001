// Camera Studio — runtime do plano de câmera.
// Matemática pura e determinística (sem DOM, sem THREE, sem Math.random).
// É usado igual pelo Studio (interface) e pelo player do HyperFrames (render do MP4),
// então o que você vê no Studio é exatamente o que sai no render.
//
// Formato do plano (camera-plan.json):
// {
//   version: 1, fps: 30, width: 1920, height: 1080,
//   shots: [{ id, name, duration, exportSeconds: "auto" | number, notes,
//             keys: [{ t, pos:[x,y,z], tgt:[x,y,z], mm, curve: "stop"|"pass"|"linear"|"hold" }] }],
//   actions: { look: [{ t, target, dur }], toggles: { <id>: [{ t, on }] } }
// }
// Tempos dos keyframes de câmera são locais ao plano. Tempos das ações são globais.

export const LENS_PRESETS = [14, 18, 24, 28, 35, 50, 65, 85, 100, 135];
export const CURVES = {
  stop: "Para suave",
  pass: "Passa contínuo",
  linear: "Velocidade constante",
  hold: "Segura (corte)"
};

const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const smooth = (u) => u * u * (3 - 2 * u);

export function planDuration(plan) {
  return plan.shots.reduce((acc, s) => acc + s.duration, 0);
}

export function shotStarts(plan) {
  const out = [];
  let acc = 0;
  for (const s of plan.shots) {
    out.push(acc);
    acc += s.duration;
  }
  return out;
}

export function locateShot(plan, t) {
  const starts = shotStarts(plan);
  const n = plan.shots.length;
  for (let i = 0; i < n; i++) {
    const s0 = starts[i];
    const s1 = s0 + plan.shots[i].duration;
    if (t < s1 - 1e-9 || i === n - 1) {
      return { index: i, start: s0, local: clamp(t - s0, 0, plan.shots[i].duration) };
    }
  }
  return { index: 0, start: 0, local: 0 };
}

// FOV vertical igual ao PerspectiveCamera.setFocalLength do three.js (filmGauge 36mm).
export function lensVFov(mm, aspect, gauge = 36) {
  const filmH = gauge / Math.max(aspect, 1);
  return (2 * Math.atan((0.5 * filmH) / mm) * 180) / Math.PI;
}

export function exportSecondsFor(shot) {
  const d = shot.duration;
  if (typeof shot.exportSeconds === "number" && shot.exportSeconds > 0) return shot.exportSeconds;
  if (d <= 2.5) return 4;
  if (d <= 4) return 5;
  return Math.min(12, Math.ceil(d));
}

function sortedKeys(shot) {
  const sorted = (shot.keys || []).slice().sort((a, b) => a.t - b.t);
  const out = [];
  for (const k of sorted) {
    if (out.length && Math.abs(k.t - out[out.length - 1].t) <= 1e-4) out[out.length - 1] = k;
    else out.push(k);
  }
  return out;
}

function segmentSlope(keys, i, hSeg) {
  const mode = keys[i].curve || "pass";
  const n = keys.length;
  if (mode === "stop" || mode === "hold") return 0;
  if (mode === "linear") return 1;
  // pass: atravessa contínuo (nas pontas ou após hold, desacelera suave)
  if (i <= 0 || i >= n - 1) return 0;
  if ((keys[i - 1].curve || "pass") === "hold") return 0;
  const hPrev = Math.max(1e-4, keys[i].t - keys[i - 1].t);
  const hNext = Math.max(1e-4, keys[i + 1].t - keys[i].t);
  return hSeg * (2 / (hPrev + hNext));
}

// Parâmetro contínuo s ∈ [0, n-1] ao longo dos keyframes, com Hermite monotônico (sem overshoot).
function paramAt(keys, t) {
  const n = keys.length;
  if (n === 1 || t <= keys[0].t) return 0;
  if (t >= keys[n - 1].t) return n - 1;
  let i = 0;
  while (i < n - 2 && t >= keys[i + 1].t) i++;
  const c0 = keys[i].curve || "pass";
  const c1 = keys[i + 1].curve || "pass";
  if (c0 === "hold") return i;
  const h = Math.max(1e-4, keys[i + 1].t - keys[i].t);
  const u = clamp((t - keys[i].t) / h, 0, 1);
  if (c0 === "linear" && c1 === "linear") return i + u;
  let a = clamp(segmentSlope(keys, i, h), 0, 3);
  let b = clamp(segmentSlope(keys, i + 1, h), 0, 3);
  // Condição de Fritsch-Carlson: garante curva estritamente crescente em [i, i+1].
  const r = Math.hypot(a, b);
  if (r > 3) {
    a = (a * 3) / r;
    b = (b * 3) / r;
  }
  const u2 = u * u;
  const u3 = u2 * u;
  const local = (u3 - 2 * u2 + u) * a + (-2 * u3 + 3 * u2) + (u3 - u2) * b;
  return i + clamp(local, 0, 1);
}

function vecTangent(pts, keys, idx, segA, segB) {
  const n = pts.length;
  const chord = [pts[segB][0] - pts[segA][0], pts[segB][1] - pts[segA][1], pts[segB][2] - pts[segA][2]];
  const mode = keys[idx].curve || "pass";
  if (mode !== "pass" || idx <= 0 || idx >= n - 1 || (keys[idx - 1].curve || "pass") === "hold") {
    return chord;
  }
  const t = [0.5 * (pts[idx + 1][0] - pts[idx - 1][0]), 0.5 * (pts[idx + 1][1] - pts[idx - 1][1]), 0.5 * (pts[idx + 1][2] - pts[idx - 1][2])];
  const chordLen = Math.hypot(chord[0], chord[1], chord[2]);
  const tLen = Math.hypot(t[0], t[1], t[2]);
  if (chordLen < 1e-5) return [0, 0, 0];
  if (tLen > chordLen * 1.5) {
    const k = (chordLen * 1.5) / tLen;
    return [t[0] * k, t[1] * k, t[2] * k];
  }
  return t;
}

function hermiteVec(p1, p2, t0, t1, u) {
  const u2 = u * u;
  const u3 = u2 * u;
  const h00 = 2 * u3 - 3 * u2 + 1;
  const h10 = u3 - 2 * u2 + u;
  const h01 = -2 * u3 + 3 * u2;
  const h11 = u3 - u2;
  return [
    h00 * p1[0] + h10 * t0[0] + h01 * p2[0] + h11 * t1[0],
    h00 * p1[1] + h10 * t0[1] + h01 * p2[1] + h11 * t1[1],
    h00 * p1[2] + h10 * t0[2] + h01 * p2[2] + h11 * t1[2]
  ];
}

function splineAt(points, keys, s) {
  const n = points.length;
  if (n === 1) return points[0].slice();
  const i = clamp(Math.floor(s), 0, n - 2);
  const u = clamp(s - i, 0, 1);
  const t0 = vecTangent(points, keys, i, i, i + 1);
  const t1 = vecTangent(points, keys, i + 1, i, i + 1);
  return hermiteVec(points[i], points[i + 1], t0, t1, u);
}

const FALLBACK = { pos: [0, 1.5, 3], tgt: [0, 1.1, 0], mm: 35 };

export function evalShotCamera(shot, local) {
  const keys = sortedKeys(shot);
  if (!keys.length) return { ...FALLBACK, pos: FALLBACK.pos.slice(), tgt: FALLBACK.tgt.slice() };
  const s = paramAt(keys, local);
  const pos = splineAt(keys.map((k) => k.pos), keys, s);
  const tgt = splineAt(keys.map((k) => k.tgt), keys, s);
  const i = clamp(Math.floor(s), 0, Math.max(0, keys.length - 2));
  const u = keys.length > 1 ? clamp(s - i, 0, 1) : 0;
  const mmA = keys[i].mm;
  const mmB = keys[Math.min(keys.length - 1, i + 1)].mm;
  return { pos, tgt, mm: mmA + (mmB - mmA) * u };
}

export function evalCamera(plan, t) {
  const loc = locateShot(plan, t);
  const shot = plan.shots[loc.index];
  const cam = evalShotCamera(shot, loc.local);
  return { ...cam, shot: loc.index, local: loc.local, start: loc.start };
}

export function evalLook(plan, t) {
  const keys = ((plan.actions && plan.actions.look) || []).slice().sort((a, b) => a.t - b.t);
  if (!keys.length) return null;
  let i = -1;
  for (let j = 0; j < keys.length; j++) if (keys[j].t <= t + 1e-6) i = j;
  if (i < 0) return { from: keys[0].target, to: keys[0].target, blend: 1 };
  const cur = keys[i];
  const prev = i > 0 ? keys[i - 1].target : cur.target;
  const dur = Math.max(0, cur.dur == null ? 0.5 : cur.dur);
  const raw = dur <= 0 ? 1 : clamp((t - cur.t) / dur, 0, 1);
  return { from: prev, to: cur.target, blend: smooth(raw) };
}

export function evalToggle(plan, id, t, fade = 0.25) {
  const ev = (((plan.actions && plan.actions.toggles) || {})[id] || []).slice().sort((a, b) => a.t - b.t);
  let i = -1;
  for (let j = 0; j < ev.length; j++) if (ev[j].t <= t + 1e-6) i = j;
  if (i < 0) return 0;
  const on = !!ev[i].on;
  const prevOn = i > 0 ? !!ev[i - 1].on : false;
  if (on === prevOn) return on ? 1 : 0;
  const k = smooth(clamp((t - ev[i].t) / fade, 0, 1));
  return on ? k : 1 - k;
}

// Resolve as ações num estado simples que a cena entende.
// lookTargets: { id: { label, pos:[x,y,z] } } — o alvo "camera" é sempre a câmera atual.
export function evalActions(plan, t, cam, lookTargets, toggleIds) {
  const look = evalLook(plan, t);
  let lookState = null;
  if (look) {
    const P = (id) => {
      if (id === "camera") return cam.pos;
      const lt = lookTargets && lookTargets[id];
      return lt ? lt.pos : null;
    };
    const a = P(look.from) || P(look.to);
    const b = P(look.to) || a;
    if (a && b) {
      lookState = {
        from: look.from,
        to: look.to,
        blend: look.blend,
        point: [0, 1, 2].map((k) => a[k] + (b[k] - a[k]) * look.blend)
      };
    }
  }
  const toggles = {};
  for (const id of toggleIds || []) toggles[id] = evalToggle(plan, id, t);
  return { look: lookState, toggles };
}

// Peso (0..1) de um alvo de olhar no estado atual.
export function lookWeight(lookState, id) {
  if (!lookState) return 0;
  let w = 0;
  if (lookState.to === id) w += lookState.blend;
  if (lookState.from === id) w += 1 - lookState.blend;
  return clamp(w, 0, 1);
}

export function sampleShotPath(shot, steps = 40) {
  const out = [];
  for (let i = 0; i <= steps; i++) {
    const local = (shot.duration * i) / steps;
    out.push(evalShotCamera(shot, local));
  }
  return out;
}

// ---------- Leitura automática do movimento (rascunho de prompt) ----------
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const len = (v) => Math.hypot(v[0], v[1], v[2]);
const wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a));

function nearestTarget(point, lookTargets) {
  let best = null;
  let bestD = Infinity;
  for (const [id, lt] of Object.entries(lookTargets || {})) {
    const d = len(sub(point, lt.pos));
    if (d < bestD) {
      bestD = d;
      best = { id, label: lt.label, en: lt.en || lt.label, d };
    }
  }
  return best;
}

export function analyzeShot(plan, index, lookTargets) {
  const shot = plan.shots[index];
  const samples = sampleShotPath(shot, 48);
  const first = samples[0];
  const last = samples[samples.length - 1];
  const center = [0, 1, 2].map((k) => samples.reduce((a, s) => a + s.tgt[k], 0) / samples.length);

  let sweep = 0;
  for (let i = 1; i < samples.length; i++) {
    const a0 = Math.atan2(samples[i - 1].pos[0] - center[0], samples[i - 1].pos[2] - center[2]);
    const a1 = Math.atan2(samples[i].pos[0] - center[0], samples[i].pos[2] - center[2]);
    sweep += wrap(a1 - a0);
  }
  const sweepDeg = (sweep * 180) / Math.PI;
  let pathLen = 0;
  for (let i = 1; i < samples.length; i++) pathLen += len(sub(samples[i].pos, samples[i - 1].pos));
  const d0 = len(sub(first.pos, first.tgt));
  const d1 = len(sub(last.pos, last.tgt));
  const dy = last.pos[1] - first.pos[1];

  let maxTgtShift = 0;
  let farTgt = first.tgt;
  for (const s of samples) {
    const d = len(sub(s.tgt, first.tgt));
    if (d > maxTgtShift) {
      maxTgtShift = d;
      farTgt = s.tgt;
    }
  }
  const endShift = len(sub(last.tgt, first.tgt));

  const en = [];
  const pt = [];
  if (Math.abs(sweepDeg) > 20) {
    const dir = sweepDeg > 0 ? "to the right" : "to the left";
    const dirPt = sweepDeg > 0 ? "para a direita" : "para a esquerda";
    en.push(`smooth continuous ${Math.round(Math.abs(sweepDeg))}-degree orbital arc around the subject, moving ${dir}`);
    pt.push(`órbita de ${Math.round(Math.abs(sweepDeg))}° ${dirPt}`);
  } else if (d1 < d0 * 0.85) {
    en.push("smooth slow dolly push-in toward the subject");
    pt.push("dolly-in (aproxima)");
  } else if (d1 > d0 * 1.15) {
    en.push("smooth slow dolly pull-out away from the subject");
    pt.push("dolly-out (afasta)");
  } else if (pathLen > 0.3) {
    en.push("smooth lateral tracking move");
    pt.push("travelling lateral");
  }
  if (maxTgtShift > 0.3) {
    const far = nearestTarget(farTgt, lookTargets);
    const what = far && far.d < 0.6 ? far.en : "the lower part of the frame";
    const whatPt = far && far.d < 0.6 ? far.label : "outro ponto";
    if (endShift < maxTgtShift * 0.35) {
      en.push(`the camera sweeps in a clean arc to frame ${what}, holds briefly, then sweeps back to the starting framing`);
      pt.push(`vai até ${whatPt} e volta`);
    } else {
      const end = nearestTarget(last.tgt, lookTargets);
      const endWhat = end && end.d < 0.6 ? end.en : what;
      en.push(`the camera re-frames from the starting subject to ${endWhat}`);
      pt.push(`reenquadra até ${end && end.d < 0.6 ? end.label : whatPt}`);
    }
  }
  if (dy > 0.25) {
    en.push("rising crane move");
    pt.push("grua subindo");
  } else if (dy < -0.25) {
    en.push("descending crane move");
    pt.push("grua descendo");
  }
  if (!en.length) {
    en.push("locked-off static camera with only subtle natural movement");
    pt.push("câmera parada");
  }
  const mmStart = Math.round(first.mm);
  const mmEnd = Math.round(last.mm);
  if (Math.abs(mmEnd - mmStart) > 3) {
    en.push(`optical zoom from ${mmStart}mm to ${mmEnd}mm`);
    pt.push(`zoom ${mmStart}→${mmEnd}mm`);
  }

  const starts = shotStarts(plan);
  const s0 = starts[index];
  const s1 = s0 + shot.duration;
  const looks = ((plan.actions && plan.actions.look) || [])
    .filter((k) => k.t >= s0 - 1e-6 && k.t < s1 - 1e-6)
    .sort((a, b) => a.t - b.t);
  const lookLabel = (id) => (id === "camera" ? "the camera" : (lookTargets[id] && (lookTargets[id].en || lookTargets[id].label)) || id);
  const lookLabelPt = (id) => (id === "camera" ? "câmera" : (lookTargets[id] && lookTargets[id].label) || id);
  const startLook = s0 > 1e-4 ? evalLook(plan, s0 - 1e-4) : evalLook(plan, 0);
  const startTarget = startLook ? startLook.to : null;
  const turnLooks = looks.filter((k) => {
    const atStart = Math.abs(k.t - s0) <= 1e-4;
    if (!atStart) return true;
    // Se já começa instantaneamente nesse alvo (ou já vinha olhando pra ele), não repete como "0.0s olha ..."
    return k.target !== startTarget && (k.dur == null || k.dur > 0);
  });

  return {
    lensStart: mmStart,
    lensEnd: mmEnd,
    sweepDeg,
    en,
    pt,
    looksEn: [
      ...(startTarget ? [`at the start the subject looks at ${lookLabel(startTarget)}`] : []),
      ...turnLooks.map((k) => `at ${(k.t - s0).toFixed(1)}s the subject turns to look at ${lookLabel(k.target)}`)
    ],
    looksPt: [
      ...(startTarget ? [`começa olhando ${lookLabelPt(startTarget)}`] : []),
      ...turnLooks.map((k) => `${(k.t - s0).toFixed(1)}s olha ${lookLabelPt(k.target)}`)
    ]
  };
}

export function slugify(s) {
  return (
    String(s || "plano")
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 32) || "plano"
  );
}

export function buildPlanMarkdown(plan, info = {}, outputs = [], { name = "projeto", now = new Date() } = {}) {
  const fmt = (n) => (Math.round(n * 100) / 100).toFixed(2);
  const fps = plan.fps || 30;
  const total = planDuration(plan);
  const lookTargets = info.lookTargets || {};
  const lines = [];
  lines.push(`# Plano de câmera · ${info.title || name}`);
  lines.push("");
  lines.push(`- Gerado pelo Camera Studio em ${now.toLocaleString("pt-BR")}`);
  lines.push(`- Formato: ${plan.width}×${plan.height} · ${fps} fps · duração total ${fmt(total)}s · ${plan.shots.length} planos`);
  lines.push(`- Blockout completo: \`blockout_completo.mp4\` · folha de contato: \`contact_sheet.png\``);
  if (info.legend && info.legend.length) {
    lines.push("");
    lines.push("## Legenda da maquete (o que cada forma vira na IA)");
    for (const l of info.legend) lines.push(`- ${l}`);
  }
  lines.push("");
  lines.push("## Como usar no Flow (Omni 1.2 Flash · Vídeo → Elementos)");
  lines.push("1. Anexe a foto de referência do personagem + a imagem-âncora aprovada do ambiente.");
  lines.push("2. Anexe o MP4 do plano (`Sxx_..._Ns.mp4`). A duração é puxada do vídeo.");
  lines.push("3. Cole o prompt base do plano e complete a descrição do personagem e do ambiente.");
  lines.push("4. Na montagem, volte cada clipe para a duração original indicada abaixo.");
  const negativeHint =
    info.negativeHint || "no 3D blockout geometry, no flat untextured primitives, no placeholder colors or mannequin shapes";
  for (let i = 0; i < plan.shots.length; i++) {
    const shot = plan.shots[i];
    const o = outputs[i];
    const a = analyzeShot(plan, i, lookTargets);
    lines.push("");
    lines.push(`## S${String(i + 1).padStart(2, "0")} · ${shot.name}`);
    lines.push(`- Tempo no filme: ${fmt(o.at)}s → ${fmt(o.at + o.duration)}s (${o.duration}s) · exportado com ${o.seconds}s`);
    lines.push(`- Lente: ${a.lensStart === a.lensEnd ? a.lensStart + "mm" : a.lensStart + "mm → " + a.lensEnd + "mm"}`);
    lines.push(`- Movimento (leitura automática): ${a.pt.join(" · ")}`);
    if (a.looksPt.length) lines.push(`- Olhar: ${a.looksPt.join(" · ")}`);
    if (shot.notes) lines.push(`- Ação: ${shot.notes}`);
    lines.push(`- Arquivos: \`${o.clip}\` · \`${o.start}\` · \`${o.end}\``);
    lines.push("");
    lines.push("```text");
    lines.push(
      `CRITICAL: Follow the attached 3D blockout reference video strictly for camera position, ${a.en.join(", ")}, ` +
        `${a.lensStart}mm lens perspective, timing, framing and subject placement. Never copy the 3D blockout appearance: ` +
        `${negativeHint}. Replace everything with the exact ` +
        `photorealistic [PERSONAGEM] and the exact [AMBIENTE] from the image references.` +
        (a.looksEn.length ? ` Blocking: ${a.looksEn.join("; ")}.` : "") +
        (shot.notes ? ` Action: [${shot.notes}]` : "") +
        ` Natural light, authentic commercial cinematography, realistic skin and fabric, 24fps, no music.`
    );
    lines.push("```");
  }
  return lines.join("\n") + "\n";
}

// ---------- Templates de enquadramento e movimento de câmera ----------
export const CAMERA_FRAMINGS = [
  { id: "wide", label: "Plano aberto (24mm)", short: "Aberto 24mm", mm: 24, dist: 3.0, yOff: 0.24 },
  { id: "medium", label: "Plano médio (35mm)", short: "Médio 35mm", mm: 35, dist: 1.75, yOff: 0.08 },
  { id: "close", label: "Close / Detalhe (50mm)", short: "Close 50mm", mm: 50, dist: 0.92, yOff: 0.04 },
  { id: "macro", label: "Super close (85mm)", short: "Super 85mm", mm: 85, dist: 0.72, yOff: 0.02 }
];

export const CAMERA_MOVES = [
  { id: "dolly-in", label: "Dolly-in (aproxima)", cat: "Clássicos" },
  { id: "dolly-out", label: "Dolly-out (afasta / revela)", cat: "Clássicos" },
  { id: "static", label: "Tripé parado (micro-respiro)", cat: "Clássicos" },
  { id: "orbit-left", label: "Órbita 90° (Dir → Esq)", cat: "Órbitas" },
  { id: "orbit-right", label: "Órbita 90° (Esq → Dir)", cat: "Órbitas" },
  { id: "orbit-180", label: "Órbita 180° (meia-volta)", cat: "Órbitas" },
  { id: "track-lr", label: "Travelling lateral (Esq → Dir)", cat: "Lateral" },
  { id: "track-rl", label: "Travelling lateral (Dir → Esq)", cat: "Lateral" },
  { id: "crane-up", label: "Grua subindo (reveal)", cat: "Altura / Ângulo" },
  { id: "crane-down", label: "Grua descendo (pouso)", cat: "Altura / Ângulo" },
  { id: "top-down", label: "Top-down (de cima / produto)", cat: "Altura / Ângulo" },
  { id: "low-hero", label: "Contra-plongée (hero baixo)", cat: "Altura / Ângulo" },
  { id: "dolly-zoom", label: "Dolly Zoom (efeito Vertigo)", cat: "Especiais" },
  { id: "round-trip", label: "Vai e volta (Objeto A → B → A)", cat: "Especiais", needsSecondTarget: true }
];

const r3n = (x) => Math.round(x * 1000) / 1000;
const r3v = (v) => [r3n(v[0]), r3n(v[1]), r3n(v[2])];

function fitInsideBounds(pos, tgt, bounds) {
  let [x, y, z] = pos;
  const maxY = (bounds && bounds.maxY ? bounds.maxY : 2.85) - 0.18;
  y = clamp(y, 0.25, maxY);
  if (!bounds) return [x, y, z];
  const m = 0.38;
  const minX = bounds.minX + m;
  const maxX = bounds.maxX - m;
  const minZ = bounds.minZ + m;
  const maxZ = bounds.maxZ - m;
  if (minX >= maxX || minZ >= maxZ) return [x, y, z];
  // Encolhe radialmente na direção do alvo para manter o ângulo exato sem atravessar paredes
  const dx = x - tgt[0];
  const dz = z - tgt[2];
  let scale = 1;
  if (dx > 1e-5 && x > maxX) scale = Math.min(scale, (maxX - tgt[0]) / dx);
  if (dx < -1e-5 && x < minX) scale = Math.min(scale, (minX - tgt[0]) / dx);
  if (dz > 1e-5 && z > maxZ) scale = Math.min(scale, (maxZ - tgt[2]) / dz);
  if (dz < -1e-5 && z < minZ) scale = Math.min(scale, (minZ - tgt[2]) / dz);
  scale = clamp(scale, 0.18, 1);
  return [
    clamp(tgt[0] + dx * scale, minX, maxX),
    y,
    clamp(tgt[2] + dz * scale, minZ, maxZ)
  ];
}

// Gera keyframes limpos de câmera para qualquer combinação de objeto + enquadramento + movimento.
export function buildShotTemplate({
  target,
  targetB = null,
  framing = "medium",
  move = "dolly-in",
  duration = 3.0,
  bounds = null,
  baseAzimuth = 0
}) {
  const fr = CAMERA_FRAMINGS.find((f) => f.id === framing) || CAMERA_FRAMINGS[1];
  const D = Math.max(0.5, Number(duration) || 3.0);
  const tgt = [Number(target[0]) || 0, Number(target[1]) || 1.1, Number(target[2]) || 0];
  const dist = fr.dist;
  const mm = fr.mm;
  const y0 = tgt[1] + fr.yOff;

  const atPolar = (azRad, r, y) =>
    fitInsideBounds([tgt[0] + Math.sin(azRad) * r, y, tgt[2] + Math.cos(azRad) * r], tgt, bounds);

  const mk = (t, pos, lookAt, lens, curve = "stop") => ({
    t: r3n(clamp(t, 0, D)),
    pos: r3v(pos),
    tgt: r3v(lookAt),
    mm: Math.round(lens * 10) / 10,
    curve
  });

  if (move === "static") {
    return [
      mk(0, atPolar(baseAzimuth - 0.015, dist, y0), tgt, mm, "stop"),
      mk(D, atPolar(baseAzimuth + 0.015, dist * 0.985, y0), tgt, mm, "stop")
    ];
  }

  if (move === "dolly-in") {
    return [
      mk(0, atPolar(baseAzimuth, dist * 1.28, y0 + 0.06), tgt, mm, "stop"),
      mk(D, atPolar(baseAzimuth, dist * 0.78, y0 - 0.02), tgt, mm, "stop")
    ];
  }

  if (move === "dolly-out") {
    return [
      mk(0, atPolar(baseAzimuth, dist * 0.78, y0 - 0.02), tgt, mm, "stop"),
      mk(D, atPolar(baseAzimuth, dist * 1.32, y0 + 0.08), tgt, mm, "stop")
    ];
  }

  if (move === "orbit-left" || move === "orbit-right" || move === "orbit-180") {
    const spanDeg = move === "orbit-180" ? 165 : 95;
    const dir = move === "orbit-right" ? 1 : -1;
    const steps = move === "orbit-180" ? 4 : 3;
    const a0 = baseAzimuth - (dir * (spanDeg * Math.PI)) / 360;
    const a1 = baseAzimuth + (dir * (spanDeg * Math.PI)) / 360;
    const keys = [];
    for (let i = 0; i <= steps; i++) {
      const u = i / steps;
      const a = a0 + (a1 - a0) * u;
      keys.push(mk(D * u, atPolar(a, dist, y0 + 0.04 * (u - 0.5)), tgt, mm, i === 0 || i === steps ? "stop" : "pass"));
    }
    return keys;
  }

  if (move === "track-lr" || move === "track-rl") {
    const dir = move === "track-lr" ? 1 : -1;
    const fwdX = Math.sin(baseAzimuth);
    const fwdZ = Math.cos(baseAzimuth);
    const rightX = Math.cos(baseAzimuth);
    const rightZ = -Math.sin(baseAzimuth);
    const shift = dist * 0.46 * dir;
    const p0 = fitInsideBounds([tgt[0] + fwdX * dist - rightX * shift, y0, tgt[2] + fwdZ * dist - rightZ * shift], tgt, bounds);
    const p1 = fitInsideBounds([tgt[0] + fwdX * dist + rightX * shift, y0, tgt[2] + fwdZ * dist + rightZ * shift], tgt, bounds);
    const t0 = [tgt[0] - rightX * shift * 0.2, tgt[1], tgt[2] - rightZ * shift * 0.2];
    const t1 = [tgt[0] + rightX * shift * 0.2, tgt[1], tgt[2] + rightZ * shift * 0.2];
    return [mk(0, p0, t0, mm, "stop"), mk(D, p1, t1, mm, "stop")];
  }

  if (move === "crane-up") {
    return [
      mk(0, atPolar(baseAzimuth, dist * 0.92, Math.max(0.45, tgt[1] - 0.28)), tgt, mm, "stop"),
      mk(D, atPolar(baseAzimuth, dist * 1.15, tgt[1] + 0.78), tgt, mm, "stop")
    ];
  }

  if (move === "crane-down") {
    return [
      mk(0, atPolar(baseAzimuth, dist * 1.12, tgt[1] + 0.82), tgt, mm, "stop"),
      mk(D, atPolar(baseAzimuth, dist * 0.9, Math.max(0.5, tgt[1] + 0.02)), tgt, mm, "stop")
    ];
  }

  if (move === "top-down") {
    const h0 = tgt[1] + Math.max(0.65, dist * 0.72);
    const h1 = tgt[1] + Math.max(0.45, dist * 0.52);
    const rOff = Math.max(0.18, dist * 0.24);
    return [
      mk(0, atPolar(baseAzimuth, rOff * 1.15, h0), tgt, mm, "stop"),
      mk(D, atPolar(baseAzimuth, rOff * 0.85, h1), tgt, mm, "stop")
    ];
  }

  if (move === "low-hero") {
    const lowY = Math.max(0.42, tgt[1] - 0.34);
    const lookUp = [tgt[0], tgt[1] + 0.06, tgt[2]];
    return [
      mk(0, atPolar(baseAzimuth - 0.08, dist * 1.12, lowY), lookUp, mm, "stop"),
      mk(D, atPolar(baseAzimuth + 0.08, dist * 0.86, lowY + 0.06), lookUp, mm, "stop")
    ];
  }

  if (move === "dolly-zoom") {
    const mmStart = 24;
    const mmEnd = 65;
    const rStart = Math.max(0.75, dist * 0.65);
    const rEnd = rStart * (mmEnd / mmStart);
    return [
      mk(0, atPolar(baseAzimuth, rStart, y0), tgt, mmStart, "stop"),
      mk(D, atPolar(baseAzimuth, rEnd, y0), tgt, mmEnd, "stop")
    ];
  }

  if (move === "round-trip") {
    const b = targetB && targetB.length === 3 ? targetB : [tgt[0] - 0.3, Math.max(0.6, tgt[1] - 0.4), tgt[2] + 0.4];
    const dClose = Math.min(dist, 1.05);
    const pA1 = atPolar(baseAzimuth - 0.14, dClose, tgt[1] + 0.04);
    const pA2 = atPolar(baseAzimuth - 0.16, dClose * 1.02, tgt[1] + 0.04);
    const pB1 = fitInsideBounds([b[0] + Math.sin(baseAzimuth - 0.25) * (dClose * 0.78), b[1] + 0.34, b[2] + Math.cos(baseAzimuth - 0.25) * (dClose * 0.78)], b, bounds);
    const pB2 = fitInsideBounds([b[0] + Math.sin(baseAzimuth - 0.22) * (dClose * 0.72), b[1] + 0.3, b[2] + Math.cos(baseAzimuth - 0.22) * (dClose * 0.72)], b, bounds);
    const pMid = [
      (pA2[0] + pB1[0]) * 0.5 - 0.12,
      (pA2[1] + pB1[1]) * 0.5 + 0.04,
      (pA2[2] + pB1[2]) * 0.5 + 0.05
    ];
    const tMid = [(tgt[0] + b[0]) * 0.5, (tgt[1] + b[1]) * 0.5, (tgt[2] + b[2]) * 0.5];
    const pEnd = atPolar(baseAzimuth - 0.1, dClose, tgt[1] + 0.04);
    return [
      mk(0, pA1, tgt, mm, "stop"),
      mk(D * 0.14, pA2, tgt, mm, "stop"),
      mk(D * 0.28, fitInsideBounds(pMid, tMid, bounds), tMid, mm, "pass"),
      mk(D * 0.42, pB1, b, mm, "stop"),
      mk(D * 0.62, pB2, b, mm, "stop"),
      mk(D * 0.76, fitInsideBounds(pMid, tMid, bounds), tMid, mm, "pass"),
      mk(D * 0.9, pEnd, tgt, mm, "stop"),
      mk(D, pEnd, tgt, mm, "stop")
    ];
  }

  return [mk(0, atPolar(baseAzimuth, dist, y0), tgt, mm, "stop")];
}
