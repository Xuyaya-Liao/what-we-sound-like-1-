// sound-view.js: the sound screen, "how we say it" (step 2 of DESIGN-two-screens.md).
//
// On black, no image. From the centre outwards:
//   · the live input spectrum, a small ring that moves with every syllable
//     (sound-visualization.js)
//   · the CLAP vector of the voice, a ring of 512 rays that reshapes once a round
//     (vector-ring.js)
//   · the candidate sounds ranked this round (src/sound/sound-choice.js), drawn
//     as small rings of their own CLAP vectors with text labels
//
// Where a candidate ring sits means something:
//   · its DIRECTION is its sound category's: every category has a fixed slice of the
//     circle (the order of config/sound-categories.json, clockwise from the top), so
//     over a visit "rain lives up and to the right"
//   · its DISTANCE is how similar it is: the round's most similar candidate sits
//     right by the ring, the least similar farthest out
//   · its SIZE is its chance of being drawn (0 for the 10 that could not be)
// Every candidate has a line to the centre, fading to nothing towards it. The sound that was
// actually drawn — the one now playing — is gold, and its ring shows
// that sound live: its waveform and spectrum (createPlaybackScope, below). Every other box and
// line is white → red by how badly its category fits the image on the semantic screen
// right now (the same match table as mismatch), so the red ones are sounds that would
// have clashed with the picture.
//
// It lives in the engine's own page (index.html), because the spectrum needs the raw
// microphone samples, ~25 batches a second — too much to send to another window.
// Everything else arrives through the bus (src/shared/bus.js), so ?replay= works too.
//
// container: the element to draw in. bus: see src/shared/bus.js.
// Returns { pushAudio(samples, sampleRate) } for the microphone's samples.

import { CONFIG } from "../../config.js";
import { loadSoundCategories } from "../../library.js";
import { createMatchLookup } from "../../shared/match.js";
import { boxFrame, boxSize, goldColour, hashFloat, hashSeed, LABEL_FONT, mismatchColour, mix, softGlow } from "../hud-kit.js";
import { createSpectrumRing } from "./sound-visualization.js";
import { createVectorRing, loadRingLayout } from "./vector-ring.js";

const LINK_BEATS_PER_SECOND = 4;
const MARGIN = 0.07; // keep box centres this far (fraction of the shorter side) from the screen's edges

export function createSoundView(container, bus) {
  const settings = CONFIG.soundScreen;
  const canvas = document.createElement("canvas");
  canvas.className = "screen-canvas";
  container.append(canvas);
  const ctx = canvas.getContext("2d");
  let width = 1;
  let height = 1;

  const spectrum = createSpectrumRing();
  let ring; // the vector ring, once its layout (data/vector-ring.json) is loaded
  let pendingVector; // a vector that arrived before the layout did
  loadRingLayout()
    .then((layout) => {
      ring = createVectorRing(layout);
      if (pendingVector) ring.setVector(pendingVector);
    })
    .catch((error) => console.error(error)); // the screen still works, without the ring

  // Category → its direction (radians, clockwise from the top)
  const categoryAngle = new Map();
  loadSoundCategories()
    .then((categories) =>
      categories.forEach(({ id }, i) => categoryAngle.set(id, -Math.PI / 2 + (2 * Math.PI * (i + 0.5)) / categories.length)),
    )
    .catch((error) => console.error(error));
  const angleOf = (category) => categoryAngle.get(category) ?? -Math.PI / 2 + hashFloat(hashSeed(category)) * 2 * Math.PI;

  // Every library sound's own CLAP vector (data/sound-vectors.json, the file the engine
  // chooses with), raw and centered (minus the average nature sound, as compared), so
  // each candidate's box can have a faint ring of it underneath (2026-11-30). A sound's
  // shape never changes, so it is worked out once.
  let library; // id → { raw, centered }
  fetch("./data/sound-vectors.json", { cache: "no-cache" })
    .then((response) => response.json())
    .then((data) => {
      const mean = data.libraryMean;
      library = new Map(
        Object.entries(data.vectors).map(([id, raw]) => {
          const centered = raw.map((value, i) => value - mean[i]);
          const length = Math.hypot(...centered) || 1;
          return [id, { raw, centered: centered.map((value) => value / length) }];
        }),
      );
    })
    .catch((error) => console.error(error)); // without it, the rings are bare circles
  const shapes = new Map(); // `${id} ${centering}` → its shape on the ring
  function shapeOfSound(id, centering) {
    const key = `${id} ${centering}`;
    if (!shapes.has(key) && ring && library?.has(id)) {
      const sound = library.get(id);
      shapes.set(key, ring.shapeOf(centering ? sound.centered : sound.raw));
    }
    return shapes.get(key);
  }

  let match = () => 0.5;
  let label; // the image label on the semantic screen right now, to colour against
  let rounds = []; // newest first: { since, endedAt?, boxes, centering }
  let playing; // { id, analyser }: the sound now playing, for its ring (see setPlaying)
  const playback = createPlaybackScope();

  bus.on("matchTable", (table) => (match = createMatchLookup(table)));
  bus.on("image", (image) => (label = image.label));
  bus.on("mismatch", (data) => (label = data.label ?? label));
  bus.on("sound", (data) => addRound(data));
  function clearScene() {
    spectrum.reset();
    ring?.reset();
    pendingVector = undefined;
    rounds = [];
    label = undefined;
    playing = undefined;
  }
  bus.on("reset", clearScene);
  bus.on("dark", () => {
    const now = performance.now();
    for (const round of rounds) round.endedAt ??= now;
    ring?.release();
    pendingVector = undefined;
    playing = undefined;
    label = undefined;
  });
  bus.on("end", () => spectrum.reset());

  // ---- A round: where each candidate goes ----
  function addRound({ candidates = [], chosen, vector, centering = true }) {
    if (ring) ring.setVector(vector);
    else pendingVector = vector;
    if (!candidates.length) return;

    const now = performance.now();
    for (const round of rounds) round.endedAt ??= now;

    // Similarity → distance: the best candidate 0 (by the ring), the worst 1
    const scores = candidates.map((candidate) => candidate.score);
    const best = Math.max(...scores);
    const worst = Math.min(...scores);
    const spread = best - worst || 1;
    const sector = (2 * Math.PI) / Math.max(1, categoryAngle.size || 18);

    const boxes = candidates.map((candidate, rank) => {
      const isChosen = candidate.id === chosen?.id;
      const seed = hashSeed(candidate.id);
      const size = boxSize(candidate.weight, isChosen, seed);
      const label = `sound.${candidate.category} ${candidate.score.toFixed(2)}`;
      return {
        // Only the playing sound needs extra room for its waveform.
        width: isChosen ? Math.max(size.width, settings.playingBoxWidth) : size.width,
        height: isChosen ? Math.max(size.height, settings.playingBoxHeight) : size.height,
        id: candidate.id,
        category: candidate.category,
        chosen: isChosen,
        seed,
        // Spread clips of the same category across their slice, so they don't stack
        angle: angleOf(candidate.category) + (hashFloat(seed + 5.1) - 0.5) * sector * 0.75,
        distance: (best - candidate.score) / spread,
        opacity: isChosen ? 1 : mix(0.5, 0.9, 1 - rank / Math.max(1, candidates.length - 1)),
        // The others appear one by one; the chosen one last, like a decision being made
        appearsAfter: isChosen ? settings.maxEntryDelay : hashFloat(seed + 31.7) * settings.maxEntryDelay * 0.8,
        label,
        sublabel: isChosen ? shorten(candidate.title, 28) : undefined,
        readout: `score ${candidate.score.toFixed(3)} · p ${Math.round(candidate.weight * 100)}%`,
      };
    });
    // Draw the chosen one last, so it sits on top
    boxes.sort((a, b) => a.chosen - b.chosen);
    rounds = [{ since: now, boxes, centering }, ...rounds].slice(0, 2);
  }

  // 1 while a round is current, fading to 0 over roundFadeSeconds once replaced
  function fadeOf(round, now) {
    return round.endedAt === undefined ? 1 : Math.max(0, 1 - (now - round.endedAt) / (settings.roundFadeSeconds * 1000));
  }

  // How far a box's faint ring has grown out of its bare circle (0–1): from when the box
  // appears, over ringGrowSeconds, easing in and out
  function growOf(round, box, now) {
    const x = Math.min(1, Math.max(0, ((now - round.since) / 1000 - box.appearsAfter) / settings.ringGrowSeconds));
    return x * x * (3 - 2 * x);
  }

  // ---- Every frame ----
  function resize() {
    width = Math.max(1, container.clientWidth);
    height = Math.max(1, container.clientHeight);
    const density = Math.min(2, window.devicePixelRatio || 1);
    canvas.width = Math.round(width * density);
    canvas.height = Math.round(height * density);
    ctx.setTransform(density, 0, 0, density, 0, 0); // draw in CSS pixels from here on
  }
  new ResizeObserver(resize).observe(container); // also covers the window being resized
  resize();

  function frame(now) {
    const density = canvas.width / width;
    ctx.setTransform(density, 0, 0, density, 0, 0);
    ctx.clearRect(0, 0, width, height);

    const short = Math.min(width, height);
    const centreX = width / 2;
    const centreY = height / 2;

    rounds = rounds.filter((round) => round.endedAt === undefined || now - round.endedAt < settings.roundFadeSeconds * 1000);
    // The newest round's chosen sound, as a faint gold outline under the voice's ring
    const newest = rounds[0];
    const newestChosen = newest?.boxes.find((box) => box.chosen);
    const compare = newestChosen && {
      shape: shapeOfSound(newestChosen.id, newest.centering),
      alpha: settings.compareOutline * fadeOf(newest, now),
      colour: goldColour,
    };

    ctx.save();
    ctx.translate(centreX, centreY);
    const sv = CONFIG.soundVisualization;
    // The live input spectrum in the very middle: hidden (2026-11-30, showSpectrum); in
    // the one-window layout it runs across the middle between the two screens instead
    // (src/views/bridge.js)
    if (settings.showSpectrum) spectrum.draw(ctx, now, short * sv.radius, short * sv.radialReach);
    ring?.draw(ctx, now, short * settings.ringRadius, short * settings.rayReach, { compare });
    ctx.restore();

    // Candidates: from just outside the central ring's usual edge out to the screen's edges.
    const nearest = short * (settings.ringRadius + settings.rayReach * 0.9 + settings.nearest);
    const farX = Math.max(nearest, width / 2 - short * MARGIN);
    const farY = Math.max(nearest, height / 2 - short * MARGIN);
    const t = now / 1000;
    const under = settings.boxRing;
    for (let i = rounds.length - 1; i >= 0; i--) {
      const round = rounds[i];
      const fade = fadeOf(round, now);
      const age = (now - round.since) / 1000;
      // Where each box is this frame (boxes not yet appeared are left out)
      const placed = [];
      for (const box of round.boxes) {
        if (age < box.appearsAfter) continue;
        const radius = ringRadiusOf(box);
        const outer = radius * (1 + under.reach);
        const near = nearest + outer * 0.6;
        // An ellipse rather than a circle, so a wide screen is used edge to edge
        const reach = (far) => mix(near, Math.max(near, far), box.distance);
        const keep = outer + 4;
        const x = Math.min(width - keep, Math.max(keep, centreX + Math.cos(box.angle) * reach(farX)));
        const y = Math.min(height - keep, Math.max(keep, centreY + Math.sin(box.angle) * reach(farY)));
        placed.push([box, boxFrame(box, x, y, width, height, t, fade), radius]);
      }
      for (const [box, place, radius] of placed) {
        drawLink(box, place, radius, centreX, centreY, short, t);
      }
      if (ring) {
        for (const [box, place, radius] of placed) {
          ctx.save();
          ctx.translate(place.x, place.y);
          ring.drawFixed(ctx, now, shapeOfSound(box.id, round.centering), radius, radius * under.reach, {
            alpha: place.opacity * (box.chosen ? under.chosenAlpha : under.alpha),
            grow: growOf(round, box, now),
            colour: (a) => (box.chosen ? goldColour(a) : mismatchColour(mismatchOf(box), a)),
            detail: box.chosen ? "full" : "light",
            glow: box.chosen,
          });
          ctx.restore();
        }
      }
      for (const [box, place] of placed) {
        if (box.chosen) {
          playback.draw(ctx, place, box.id === playing?.id ? playing.analyser : undefined);
        }
        drawLabel(box, place);
      }
    }
    requestAnimationFrame(frame);
  }
  requestAnimationFrame(frame);

  // The radius follows the weight-based size and leaves room for the playing waveform.
  function ringRadiusOf(box) {
    return (Math.max(box.width, box.height) / 2) * settings.boxRing.size;
  }

  // How badly this candidate's category fits the image on screen now (white if no image yet)
  function mismatchOf(box) {
    return label ? 1 - match(box.category, label) : 0;
  }

  // A line from the centre to the near edge of the candidate's circle.
  function drawLink(box, place, radius, centreX, centreY, short, t) {
    const beat = Math.floor(t * LINK_BEATS_PER_SECOND + hashFloat(box.seed));
    const pulse = box.chosen ? 1 : mix(0.55, 0.95, hashFloat(box.seed + beat * 3.73));
    const alpha = place.opacity * pulse;
    const colour = (a) => (box.chosen ? goldColour(a) : mismatchColour(mismatchOf(box), a));
    const startRadius = short * CONFIG.soundVisualization.radius;
    const dx = place.x - centreX;
    const dy = place.y - centreY;
    const length = Math.hypot(dx, dy);
    const endRadius = length - radius;
    if (endRadius <= startRadius) return;
    const endX = centreX + (dx / length) * endRadius;
    const endY = centreY + (dy / length) * endRadius;

    const gradient = ctx.createLinearGradient(centreX, centreY, endX, endY);
    gradient.addColorStop(0, colour(0));
    gradient.addColorStop(0.35, colour(alpha * 0.15));
    gradient.addColorStop(1, colour(alpha));
    ctx.strokeStyle = gradient;
    ctx.lineWidth = box.chosen ? 2.4 : 1.1;
    if (box.chosen) softGlow(ctx);
    ctx.beginPath();
    ctx.moveTo(centreX + (dx / length) * startRadius, centreY + (dy / length) * startRadius);
    ctx.lineTo(endX, endY);
    ctx.stroke();
    ctx.shadowBlur = 0;
  }

  function drawLabel(box, place) {
    const maxWidth = Math.max(1, Math.min(width - 16, box.chosen ? place.width : 150));
    ctx.font = `${box.chosen ? 13 : 11}px ${LABEL_FONT}`;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    const margin = Math.min(maxWidth, ctx.measureText(box.label).width) / 2 + 8;
    const x = Math.max(margin, Math.min(width - margin, place.x));
    const y = box.chosen ? place.y - place.height * 0.43 : place.y;
    ctx.fillStyle = `rgba(244, 247, 246, ${place.opacity})`;
    ctx.fillText(box.label, x, y, maxWidth);
    if (box.chosen) {
      ctx.font = `11px ${LABEL_FONT}`;
      ctx.fillStyle = `rgba(244, 247, 246, ${place.opacity * 0.65})`;
      if (box.sublabel) ctx.fillText(box.sublabel, x, place.y - place.height * 0.28, maxWidth);
      ctx.fillStyle = goldColour(place.opacity);
      ctx.fillText(box.readout, x, place.y + place.height * 0.38, maxWidth);
    }
  }

  return {
    // (the centre spectrum is only analysed while it is shown: see showSpectrum)
    pushAudio: (samples, sampleRate) => settings.showSpectrum && spectrum.push(samples, sampleRate),
    // The sound with this id has started playing; analyser listens to it alone
    // (src/audio/player.js). Its ring shows it until the next sound is chosen.
    setPlaying(id, analyser) {
      if (analyser) playing = { id, analyser };
    },
  };
}

// The picture of the playing sound, inside its ring: its spectrum as bars mirrored
// above and below the middle (low notes on the left, high on the right, spaced like
// the ear hears them), and its waveform across them as a bright line. The waveform
// is scaled to the sound's own level, so a quiet clip still shows its shape; the
// bars are not, so a fade-in or fade-out shows as the bars growing or shrinking.
// With no analyser (a replay, or before the sound has started): a flat line.
function createPlaybackScope() {
  const MIN_HZ = 60;
  const MAX_HZ = 12000;
  const FLOOR_DB = -100;
  const CEILING_DB = -30;
  let wave;
  let spectrum;
  let peak = 0.05; // the waveform's recent peak, for its scale; follows the sound slowly

  return {
    draw(ctx, place, analyser) {
      const span = place.width * 0.4;
      const half = place.height * 0.19;
      if (half < 6 || span < 10) return;
      const left = place.x - span;
      const right = place.x + span;
      const middle = place.y;
      const alpha = place.opacity;

      ctx.save();
      ctx.lineCap = "round";
      if (!analyser) {
        ctx.strokeStyle = goldColour(0.4 * alpha);
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(left, middle);
        ctx.lineTo(right, middle);
        ctx.stroke();
        ctx.restore();
        return;
      }

      // The spectrum: one bar every 3 px, log-spaced in frequency
      if (spectrum?.length !== analyser.frequencyBinCount) spectrum = new Float32Array(analyser.frequencyBinCount);
      analyser.getFloatFrequencyData(spectrum);
      const binHz = analyser.context.sampleRate / analyser.fftSize;
      const bars = Math.floor((right - left) / 3);
      ctx.strokeStyle = goldColour(0.45 * alpha);
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      for (let i = 0; i < bars; i++) {
        const lowHz = MIN_HZ * (MAX_HZ / MIN_HZ) ** (i / bars);
        const highHz = MIN_HZ * (MAX_HZ / MIN_HZ) ** ((i + 1) / bars);
        let db = -Infinity;
        for (let bin = Math.floor(lowHz / binHz); bin <= Math.ceil(highHz / binHz) && bin < spectrum.length; bin++) {
          db = Math.max(db, spectrum[bin]);
        }
        const level = Math.max(0, Math.min(1, (db - FLOOR_DB) / (CEILING_DB - FLOOR_DB)));
        if (level < 0.02) continue;
        const x = left + (i + 0.5) * ((right - left) / bars);
        const h = level * half;
        ctx.moveTo(x, middle - h);
        ctx.lineTo(x, middle + h);
      }
      ctx.stroke();

      // The waveform: the latest ~40 ms, across the whole width
      if (wave?.length !== analyser.fftSize) wave = new Float32Array(analyser.fftSize);
      analyser.getFloatTimeDomainData(wave);
      let loudest = 0;
      for (const sample of wave) loudest = Math.max(loudest, Math.abs(sample));
      peak += (Math.max(0.02, loudest) - peak) * (loudest > peak ? 0.3 : 0.03);
      const samples = Math.min(wave.length, 1024);
      ctx.strokeStyle = goldColour(alpha);
      ctx.lineWidth = 1.3;
      ctx.shadowColor = goldColour(0.8);
      ctx.shadowBlur = 6;
      ctx.beginPath();
      for (let i = 0; i < samples; i++) {
        const x = left + (i / (samples - 1)) * (right - left);
        const y = middle - Math.max(-1, Math.min(1, wave[i] / peak)) * half * 0.9;
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.stroke();
      ctx.restore();
    },
  };
}

function shorten(text = "", length) {
  const plain = text.replace(/\.(wav|ogg|mp3|flac)$/i, "");
  return plain.length > length ? `${plain.slice(0, length - 1)}…` : plain;
}
