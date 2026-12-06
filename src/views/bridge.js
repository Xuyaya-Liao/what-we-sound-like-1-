// bridge.js: the live input spectrum, lying across the middle of the window between the
// two screens (2026-11-30), when both share one window (screens.js).
//
// It used to be a small ring at the very centre of the sound screen. Here it is
// horizontal: it runs from the edge of the sound screen's vector ring to the edge of
// the semantic screen's ring of words, so the two circles are joined by the voice
// itself. One continuous strip: the lowest bands at the left end, the highest at the
// right, each band a short vertical stroke above and below the line, as long as that
// band is loud right now (the latest ~85 ms). It fades out from the middle towards both
// ends, so it melts into the two circles instead of butting into them.
//
// The samples come from the engine (main.js → soundView.pushAudio → here), so it only
// moves on the engine's own page, and not in a replay (no raw samples are recorded).

import { CONFIG } from "../config.js";
import { createInputSpectrum } from "./sound/input-spectrum.js";

const COLUMN_PIXELS = 3; // one stroke every 3 px along the line

// container: the element both screens are in (#screens)
export function createSpectrumBridge(container) {
  const settings = CONFIG.soundVisualization;
  const bridge = CONFIG.bridge;
  const spectrum = createInputSpectrum(settings);
  const canvas = document.createElement("canvas");
  canvas.className = "bridge-canvas";
  container.append(canvas);
  const ctx = canvas.getContext("2d");
  let width = 1;
  let height = 1;
  let shown = new Float32Array(0); // each column's height, easing to the spectrum
  let lastInput = -Infinity;
  let lastDraw = 0;

  function resize() {
    width = Math.max(1, container.clientWidth);
    height = Math.max(1, container.clientHeight);
    const density = Math.min(2, window.devicePixelRatio || 1);
    canvas.width = Math.round(width * density);
    canvas.height = Math.round(height * density);
  }
  new ResizeObserver(resize).observe(container);
  resize();

  function frame(now) {
    requestAnimationFrame(frame);
    const density = canvas.width / width;
    ctx.setTransform(density, 0, 0, density, 0, 0);
    ctx.clearRect(0, 0, width, height);
    const dt = Math.min(0.1, Math.max(0, (now - lastDraw) / 1000));
    lastDraw = now;
    if (!Number.isFinite(lastInput)) return; // nothing heard yet

    // From the sound ring's right edge to the word ring's left edge: each screen is half
    // the window, its circle at its own centre
    const short = Math.min(width / 2, height);
    const from = width / 4 + short * CONFIG.soundScreen.ringRadius + short * bridge.gap;
    const to = (3 * width) / 4 - short * CONFIG.semanticScreen.ringRadius - short * bridge.gap;
    const middle = (from + to) / 2;
    const half = (to - from) / 2;
    if (half < 10) return;
    const y = height / 2;
    const reach = short * bridge.reach;

    // One continuous strip, the lowest band at the left end, the highest at the right
    // (2026-11-30: at first it was mirrored, low in the middle, and read as two halves)
    const columns = Math.max(8, Math.floor((to - from) / COLUMN_PIXELS));
    if (shown.length !== columns) shown = new Float32Array(columns);
    const bands = spectrum.levels;
    const fresh = now - lastInput < 150;
    const attack = 1 - Math.exp(-dt / 0.035);
    const release = 1 - Math.exp(-dt / 0.12);

    ctx.save();
    ctx.lineCap = "round";
    ctx.lineWidth = 1;
    // The line itself, faint, fading towards both ends
    const line = ctx.createLinearGradient(from, 0, to, 0);
    line.addColorStop(0, "rgba(255, 255, 255, 0)");
    line.addColorStop(0.5, `rgba(255, 255, 255, ${bridge.lineAlpha})`);
    line.addColorStop(1, "rgba(255, 255, 255, 0)");
    ctx.strokeStyle = line;
    ctx.beginPath();
    ctx.moveTo(from, y);
    ctx.lineTo(to, y);
    ctx.stroke();
    ctx.strokeStyle = "#fff";

    for (let c = 0; c < columns; c++) {
      const a = Math.floor((c / columns) * bands.length);
      const b = Math.max(a + 1, Math.floor(((c + 1) / columns) * bands.length));
      let target = 0;
      if (fresh) for (let i = a; i < b; i++) target = Math.max(target, bands[i]);
      shown[c] += (target - shown[c]) * (target > shown[c] ? attack : release);
      const amplitude = shown[c];
      if (amplitude < 0.015) continue;
      const x = from + (c + 0.5) * ((to - from) / columns);
      const distance = Math.abs(x - middle) / half; // 0 in the middle … 1 at the ends
      const fade = (1 - distance) ** bridge.fadePower;
      const extent = amplitude ** 1.35 * reach * (0.35 + 0.65 * (1 - distance));
      ctx.globalAlpha = (0.22 + amplitude * 0.55) * Math.min(1, amplitude * 12) * fade;
      ctx.beginPath();
      ctx.moveTo(x, y - extent);
      ctx.lineTo(x, y + extent);
      ctx.stroke();
    }
    ctx.restore();
  }
  requestAnimationFrame(frame);

  return {
    push(samples, sampleRate) {
      spectrum.push(samples, sampleRate);
      lastInput = performance.now();
    },
    reset() {
      spectrum.reset();
      shown.fill(0);
      lastInput = -Infinity;
    },
  };
}
