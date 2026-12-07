// Exportador 100% no navegador (GitHub Pages / modo online).
// Renderiza frame a frame em Three.js offscreen, codifica MP4 H.264 via WebCodecs + mp4-muxer,
// captura stills PNG, monta contact_sheet.png, gera PLANO.md e empacota tudo em upload_flow.zip.

import * as THREE from "three";
import { RoundedBoxGeometry } from "../vendor/RoundedBoxGeometry.js";
import { Muxer, ArrayBufferTarget } from "../vendor/mp4-muxer.mjs";
import * as RT from "../runtime/plan-runtime.js";
import { createZip } from "./zip.js";

const pad = (n) => String(n).padStart(2, "0");

function even(n) {
  const r = Math.round(n);
  return r % 2 === 0 ? Math.max(2, r) : Math.max(2, r - 1);
}

function computeExportSize(planW, planH, maxSide = 1280) {
  const scale = Math.min(1, maxSide / Math.max(planW, planH));
  return { w: even(planW * scale), h: even(planH * scale) };
}

function disposeScene(root) {
  if (!root) return;
  const mats = new Set();
  const texs = new Set();
  root.traverse((o) => {
    if (o.geometry) o.geometry.dispose();
    const list = Array.isArray(o.material) ? o.material : o.material ? [o.material] : [];
    for (const m of list) {
      mats.add(m);
      for (const v of Object.values(m)) if (v && v.isTexture) texs.add(v);
    }
  });
  texs.forEach((t) => t.dispose());
  mats.forEach((m) => m.dispose());
}

async function pickH264Config(w, h, fps) {
  if (typeof VideoEncoder === "undefined" || typeof VideoFrame === "undefined") return null;
  const codecs = ["avc1.4d002a", "avc1.640028", "avc1.4d001f", "avc1.42001f"];
  const accels = ["prefer-hardware", "no-preference"];
  const bitrate = Math.round(w * h * fps * 0.18);
  for (const hardwareAcceleration of accels) {
    for (const codec of codecs) {
      const cfg = { codec, width: w, height: h, bitrate: Math.min(12_000_000, Math.max(2_500_000, bitrate)), framerate: fps, hardwareAcceleration };
      try {
        const res = await VideoEncoder.isConfigSupported(cfg);
        if (res && res.supported) return res.config || cfg;
      } catch (_) {}
    }
  }
  return null;
}

async function encodeSequenceMp4({ drawFrame, totalFrames, w, h, fps, codecCfg, onStep }) {
  const target = new ArrayBufferTarget();
  const muxer = new Muxer({
    target,
    video: { codec: "avc", width: w, height: h },
    fastStart: "in-memory"
  });
  let encError = null;
  const encoder = new VideoEncoder({
    output: (chunk, meta) => muxer.addVideoChunk(chunk, meta),
    error: (e) => {
      encError = e;
    }
  });
  encoder.configure(codecCfg);
  const frameUs = Math.round(1_000_000 / fps);
  const keyInterval = Math.max(15, fps);

  for (let i = 0; i < totalFrames; i++) {
    if (encError) throw encError;
    const canvas = drawFrame(i);
    const vf = new VideoFrame(canvas, { timestamp: i * frameUs, duration: frameUs });
    encoder.encode(vf, { keyFrame: i % keyInterval === 0 });
    vf.close();
    if (encoder.encodeQueueSize > 6) {
      while (encoder.encodeQueueSize > 2 && !encError) {
        await new Promise((r) => setTimeout(r, 8));
      }
    } else if (i % 12 === 0) {
      await new Promise((r) => setTimeout(r, 0));
    }
    if (onStep && (i % 15 === 0 || i === totalFrames - 1)) onStep(i + 1, totalFrames);
  }
  if (encError) throw encError;
  await encoder.flush();
  encoder.close();
  muxer.finalize();
  return new Uint8Array(target.buffer);
}

function canvasToPngBytes(canvas) {
  return new Promise((resolve, reject) => {
    canvas.toBlob(async (blob) => {
      if (!blob) return reject(new Error("Falha ao gerar PNG do canvas"));
      resolve(new Uint8Array(await blob.arrayBuffer()));
    }, "image/png");
  });
}

function copyCanvas(src) {
  const c = document.createElement("canvas");
  c.width = src.width;
  c.height = src.height;
  c.getContext("2d").drawImage(src, 0, 0);
  return c;
}

export async function exportInBrowser({ name, plan, sceneMod, log = () => {} }) {
  const info = sceneMod.sceneInfo || {};
  const fps = plan.fps || 30;
  const total = RT.planDuration(plan);
  const { w, h } = computeExportSize(plan.width, plan.height, 1280);
  const toggleIds = (info.toggles || []).map((t) => t.id);

  log(`Iniciando exportação local no navegador (${w}×${h} · ${fps} fps)…`);
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const offRenderer = new THREE.WebGLRenderer({ canvas, antialias: true, preserveDrawingBuffer: true });
  offRenderer.setPixelRatio(1);
  offRenderer.setSize(w, h, false);

  let offWorld = null;
  try {
    offWorld = sceneMod.createScene(THREE, { RoundedBoxGeometry, renderer: offRenderer });
    const cam3d = new THREE.PerspectiveCamera(40, w / h, info.cameraNear || 0.03, info.cameraFar || 200);

    const renderAt = (time) => {
      const t = Math.max(0, Math.min(total, time));
      const c = RT.evalCamera(plan, t);
      cam3d.position.fromArray(c.pos);
      cam3d.lookAt(c.tgt[0], c.tgt[1], c.tgt[2]);
      cam3d.fov = RT.lensVFov(c.mm, w / h);
      cam3d.updateProjectionMatrix();
      offWorld.update(t, RT.evalActions(plan, t, c, info.lookTargets, toggleIds));
      offRenderer.render(offWorld.scene, cam3d);
      return canvas;
    };

    const codecCfg = await pickH264Config(w, h, fps);
    const mp4Supported = !!codecCfg;
    if (!mp4Supported) {
      log("Aviso: este navegador não liberou codificação H.264 (WebCodecs). Gerando stills, contact sheet, PLANO.md e JSON.");
    }

    const zipEntries = [];
    const previewUrls = [];
    let fullUrl = null;

    if (mp4Supported) {
      const totalFrames = Math.max(1, Math.round(total * fps));
      log(`1/4 · Renderizando blockout_completo.mp4 (${totalFrames} frames)…`);
      const fullMp4 = await encodeSequenceMp4({
        drawFrame: (i) => renderAt((i / Math.max(1, totalFrames)) * total),
        totalFrames,
        w,
        h,
        fps,
        codecCfg
      });
      zipEntries.push({ name: "blockout_completo.mp4", data: fullMp4 });
      fullUrl = URL.createObjectURL(new Blob([fullMp4], { type: "video/mp4" }));
      log(`   blockout_completo.mp4 (${(fullMp4.byteLength / 1024 / 1024).toFixed(2)} MB)`);
    } else {
      log("1/4 · Pulando MP4 completo (sem WebCodecs H.264)…");
    }

    log("2/4 · Gerando planos individuais e stills início/fim…");
    const starts = RT.shotStarts(plan);
    const outputs = [];
    const stillCanvases = [];

    for (let i = 0; i < plan.shots.length; i++) {
      const shot = plan.shots[i];
      const S = starts[i];
      const D = shot.duration;
      const E = RT.exportSecondsFor(shot);
      const base = `S${pad(i + 1)}_${RT.slugify(shot.name)}`;
      const clip = `${base}_${E}s.mp4`;
      const startPng = `${base}_inicio.png`;
      const endPng = `${base}_fim.png`;

      // Stills início e fim
      renderAt(S + 0.5 / fps);
      stillCanvases.push(copyCanvas(canvas));
      zipEntries.push({ name: startPng, data: await canvasToPngBytes(canvas) });

      renderAt(Math.max(S, S + D - 1.5 / fps));
      stillCanvases.push(copyCanvas(canvas));
      zipEntries.push({ name: endPng, data: await canvasToPngBytes(canvas) });

      let clipUrl = null;
      if (mp4Supported) {
        const shotFrames = Math.max(1, Math.round(E * fps));
        const shotMp4 = await encodeSequenceMp4({
          drawFrame: (fi) => {
            const u = shotFrames > 1 ? fi / (shotFrames - 1) : 0;
            return renderAt(S + u * Math.max(0, D - 1 / fps));
          },
          totalFrames: shotFrames,
          w,
          h,
          fps,
          codecCfg
        });
        zipEntries.push({ name: clip, data: shotMp4 });
        clipUrl = URL.createObjectURL(new Blob([shotMp4], { type: "video/mp4" }));
      }
      outputs.push({ shot: shot.name, clip, start: startPng, end: endPng, seconds: E, duration: D, at: S, url: clipUrl });
      if (clipUrl) previewUrls.push(clipUrl);
      log(`   ${mp4Supported ? clip : startPng + " + " + endPng} (${D}s → ${E}s)`);
    }

    log("3/4 · Montando folha de contato (contact_sheet.png)…");
    const portrait = h > w;
    const tw = portrait ? 270 : 480;
    const th = portrait ? 480 : 270;
    const sheet = document.createElement("canvas");
    sheet.width = tw * 2;
    sheet.height = th * plan.shots.length;
    const sctx = sheet.getContext("2d");
    sctx.fillStyle = "#000";
    sctx.fillRect(0, 0, sheet.width, sheet.height);
    for (let i = 0; i < plan.shots.length; i++) {
      sctx.drawImage(stillCanvases[i * 2], 0, i * th, tw, th);
      sctx.drawImage(stillCanvases[i * 2 + 1], tw, i * th, tw, th);
    }
    const sheetBytes = await canvasToPngBytes(sheet);
    zipEntries.push({ name: "contact_sheet.png", data: sheetBytes });
    const contactSheetUrl = URL.createObjectURL(new Blob([sheetBytes], { type: "image/png" }));

    log("4/4 · Gerando PLANO.md + empacotando upload_flow.zip…");
    const planMd = RT.buildPlanMarkdown(plan, info, outputs, { name });
    zipEntries.push({ name: "PLANO.md", data: planMd });
    zipEntries.push({ name: "camera-plan.json", data: JSON.stringify(plan, null, 2) + "\n" });
    const planMdUrl = URL.createObjectURL(new Blob([planMd], { type: "text/markdown; charset=utf-8" }));

    const zipBlob = createZip(zipEntries);
    const zipUrl = URL.createObjectURL(zipBlob);
    const zipName = `upload_flow_${RT.slugify(name)}.zip`;
    log(`Pronto! ${zipName} (${(zipBlob.size / 1024 / 1024).toFixed(2)} MB) pronto para download.`);

    return {
      zipBlob,
      zipUrl,
      zipName,
      fullUrl,
      contactSheetUrl,
      planMdUrl,
      outputs,
      mp4Supported,
      revokeAll: () => {
        [zipUrl, fullUrl, contactSheetUrl, planMdUrl, ...previewUrls].filter(Boolean).forEach((u) => URL.revokeObjectURL(u));
      }
    };
  } finally {
    if (offWorld && offWorld.scene) disposeScene(offWorld.scene);
    offRenderer.dispose();
    try {
      offRenderer.forceContextLoss();
    } catch (_) {}
  }
}
