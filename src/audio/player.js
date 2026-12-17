// player.js: plays the chosen nature sounds as overlapping, fading layers.
//
// Every chosen sound fades in and then repeats its clip for as long as it is the
// latest one, with no gap (2026-11-24; before, each played for 10 s and stopped, so a
// round without a new sound left silence). When the next sound is chosen, it fades in
// while the one before fades out under it (a crossfade):
//
//   volume       new sound chosen
//     1 |      ________|
//       |    /         |\        old
//     0 |___/          | \___
//                      |  /‾‾‾‾‾‾‾‾  new, repeating until the next one
//
// stop() (the dark screen, a recording ending) fades everything out. Nothing ever
// switches abruptly.
//
//   each sound ──▶ dry + optional texture adjustment ──▶ fade ──▶ master ──▶ peak shaper ──▶ speakers

import { CONFIG } from "../config.js";

const EDGE_SECONDS = 0.03; // a 30 ms fade at both ends of each clip, so the repeat doesn't click
const STOP_SECONDS = 1.5; // how fast everything fades when playback is stopped
const LOAD_TIMEOUT_MS = 3000;
const KEEP_DECODED = 40; // decoded clips kept in memory (~1 MB each), the most recently used
const SIGNAL_FLOOR = 0.00016; // about -76 dBFS
const START_TIMEOUT_MS = 1500;
const MONITOR_INTERVAL_MS = 250;
const RECOVERY_AFTER_MS = 1500;
const RECOVERY_FADE_SECONDS = 0.2;

// Equal-power fade shapes: two overlapping sounds keep a steady overall loudness
// (a straight-line fade would dip in the middle).
const FADE_STEPS = 64;
const FADE_IN = Float32Array.from({ length: FADE_STEPS }, (_, i) => Math.sin(((i / (FADE_STEPS - 1)) * Math.PI) / 2));
// Smoothstep reaches zero with a flat slope, so the tail does not cut off sharply.
const FADE_OUT = Float32Array.from({ length: FADE_STEPS }, (_, i) => {
  const t = i / (FADE_STEPS - 1);
  return 1 - t * t * (3 - 2 * t);
});

// Keep ordinary samples linear and round the strongest peaks before they reach
// the device. The curve has a flat slope at ±1, including when fades overlap.
const PEAK_KNEE = 0.8;
const PEAK_CURVE = Float32Array.from({ length: 2049 }, (_, i) => {
  const sample = i / 1024 - 1;
  if (Math.abs(sample) <= PEAK_KNEE) return sample;
  const t = (Math.abs(sample) - PEAK_KNEE) / (1 - PEAK_KNEE);
  return Math.sign(sample) * (PEAK_KNEE + (1 - PEAK_KNEE) * (t - t * t / 2));
});

export async function createPlayer(context) {
  const textureReady = await context.audioWorklet.addModule(new URL("./texture-worklet.js", import.meta.url))
    .then(() => true, error => {
      console.warn("Nature texture unavailable; playing without the effect.", error);
      return false;
    });
  let currentMismatch = 0;
  let generation = 0;
  const master = context.createGain();
  master.gain.value = CONFIG.playback.volume;
  const readings = new Float32Array(2048);
  let output = connectOutput();
  let active;
  let monitor;
  let silentSince;

  // file → decoded sound, so a clip heard again isn't downloaded and decoded again.
  // A decoded 5-second clip takes about 1 MB of memory; keeping all 181 would grow to
  // ~180 MB over a long session, so only the most recently used ones are kept (step 8).
  const buffers = new Map();
  const playing = new Set(); // { source, texture, gain } of every sound still sounding

  function makeAnalyser() {
    const analyser = context.createAnalyser();
    analyser.fftSize = readings.length;
    analyser.smoothingTimeConstant = 0.7;
    return analyser;
  }

  function connectOutput() {
    const shaper = context.createWaveShaper();
    shaper.curve = PEAK_CURVE;
    // This meter measures only the nature bus, not the original music.
    const meter = makeAnalyser();
    master.connect(shaper).connect(meter).connect(context.destination);
    return { shaper, meter };
  }

  function rebuildOutput() {
    const previous = output;
    master.disconnect();
    output = connectOutput();
    previous.shaper.disconnect();
    previous.meter.disconnect();
  }

  function hasSignal(analyser) {
    analyser.getFloatTimeDomainData(readings);
    return readings.some(sample => Number.isFinite(sample) && Math.abs(sample) >= SIGNAL_FLOOR);
  }

  async function waitForSignal(sound, isCurrent) {
    const deadline = performance.now() + START_TIMEOUT_MS;
    while (isCurrent()) {
      if (context.state === "running" && hasSignal(sound.analyser)) return true;
      if (performance.now() >= deadline) break;
      await new Promise(resolve => setTimeout(resolve, 60));
    }
    return false;
  }

  function checkOutput() {
    if (!active || context.state !== "running") {
      silentSince = undefined;
      return;
    }
    // The tail of an older clip can keep the bus active even if the current clip stopped.
    const clipHasSignal = hasSignal(active.analyser);
    if (clipHasSignal && hasSignal(output.meter)) {
      silentSince = undefined;
      return;
    }
    const now = performance.now();
    silentSince ??= now;
    if (now - silentSince < RECOVERY_AFTER_MS) return;
    silentSince = now;

    try {
      if (clipHasSignal) {
        rebuildOutput();
        console.warn("Nature audio output was silent; reconnected its output.");
      } else {
        const previous = active;
        const { buffer } = previous.source;
        const offset = (previous.offset + Math.max(0, context.currentTime - previous.start)) % buffer.duration;
        active = startVoice(buffer, RECOVERY_FADE_SECONDS, previous.analyser, offset, false);
        if (playing.has(previous)) fadeAway(previous, active.start, RECOVERY_FADE_SECONDS);
        console.warn("Nature audio was silent; restarted the last matched clip.");
      }
    } catch (error) {
      console.warn("Nature audio recovery failed; will retry if it is still silent.", error);
    }
  }

  function load(file) {
    let decoding = buffers.get(file);
    if (decoding) {
      buffers.delete(file); // re-add below, so the Map's order stays "least recently used first"
    } else {
      const controller = new AbortController();
      const download = fetch(file, { signal: controller.signal })
        .then(response => {
          if (!response.ok) throw Error("HTTP " + response.status);
          return response.arrayBuffer();
        })
        .then(bytes => context.decodeAudioData(bytes))
        .then(softenEdges);
      let timeout;
      decoding = Promise.race([
        download,
        new Promise((_, reject) => {
          timeout = setTimeout(() => {
            reject(Error("Sound loading timed out"));
            controller.abort();
          }, LOAD_TIMEOUT_MS);
        }),
      ]).finally(() => clearTimeout(timeout));
      decoding.catch(() => {
        if (buffers.get(file) === decoding) buffers.delete(file);
      });
    }
    buffers.set(file, decoding);
    // Forget the least recently used. (A sound still playing keeps its own copy until it ends.)
    while (buffers.size > KEEP_DECODED) buffers.delete(buffers.keys().next().value);
    return decoding;
  }

  // Jumping from the end of a clip straight back to its start makes a click, because
  // the two sample values don't line up. A tiny fade at both ends hides it.
  function softenEdges(buffer) {
    const edge = Math.min(Math.round(EDGE_SECONDS * buffer.sampleRate), Math.floor(buffer.length / 2));
    for (let channel = 0; channel < buffer.numberOfChannels; channel++) {
      const samples = buffer.getChannelData(channel);
      for (let i = 0; i < edge; i++) {
        const fade = i / edge;
        samples[i] *= fade;
        samples[samples.length - 1 - i] *= fade;
      }
    }
    return buffer;
  }

  return {
    // Downloads and decodes a sound ahead of time, so play() can start it at once
    // (main.js: the likely candidates, while Whisper is still listening). Never fails loudly.
    preload(file) {
      load(file).catch(() => {});
    },

    setMismatch(value) {
      const mismatch = Number.isFinite(value) ? Math.min(1, Math.max(0, value)) : 0;
      currentMismatch = mismatch;
      for (const { texture } of playing) {
        texture?.parameters.get("mismatch").setTargetAtTime(mismatch, context.currentTime, 0.18);
      }
    },
    // Fades one sound in and keeps it repeating, while every sound already playing
    // fades out under it. Returns an AnalyserNode listening to this sound alone,
    // after its fades (for the sound screen's playing box), or undefined if playback
    // was stopped (or a newer sound was asked for) while the file loaded.
    async play(file, { isCurrent = () => true, fadeSeconds = CONFIG.playback.fadeSeconds } = {}) {
      const ticket = ++generation;
      let buffer;
      try {
        buffer = await load(file);
      } catch (error) {
        if (ticket !== generation || !isCurrent()) return;
        throw error;
      }
      const current = () => ticket === generation && isCurrent();
      if (!current()) return;
      const sound = startVoice(buffer, fadeSeconds);
      const confirmed = await waitForSignal(sound, current);
      if (!confirmed || !current()) {
        if (playing.has(sound)) fadeAway(sound, context.currentTime, RECOVERY_FADE_SECONDS);
        if (current()) throw new Error("Sound started but produced no audio");
        return;
      }

      // Keep the previous clip until there is evidence its replacement is audible.
      active = sound;
      silentSince = undefined;
      monitor ??= setInterval(checkOutput, MONITOR_INTERVAL_MS);
      for (const other of playing) {
        if (other !== sound) fadeAway(other, context.currentTime, CONFIG.playback.fadeOutSeconds);
      }
      return sound.analyser;
    },

    // Fades out everything that is playing (the dark screen, a recording ending).
    stop() {
      generation++;
      active = undefined;
      silentSince = undefined;
      clearInterval(monitor);
      monitor = undefined;
      const now = context.currentTime;
      for (const sound of playing) fadeAway(sound, now, STOP_SECONDS);
    },
  };

  function startVoice(buffer, fadeSeconds, analyser = makeAnalyser(), offset = 0, textured = true) {
    const source = context.createBufferSource();
    source.buffer = buffer;
    source.loop = true;
    const gain = context.createGain();
    const start = context.currentTime + 0.05;
    const sound = { source, gain, analyser, start, offset, texture: undefined };
    gain.gain.value = 0;
    // The dry path remains audible even if the optional texture produces no samples.
    source.connect(gain);
    if (textured) connectTexture(sound);
    gain.connect(master);
    gain.connect(analyser);
    gain.gain.setValueCurveAtTime(FADE_IN, start, fadeSeconds);
    source.start(start, offset);
    playing.add(sound);
    source.onended = () => {
      source.disconnect();
      releaseTexture(sound);
      gain.disconnect();
      playing.delete(sound);
    };
    return sound;
  }

  // Disconnecting a node does not retire a processor that keeps returning true.
  function releaseTexture(sound) {
    const { texture } = sound;
    if (!texture) return;
    sound.texture = undefined;
    texture.onprocessorerror = null;
    texture.port.postMessage("stop");
    texture.port.close();
    texture.disconnect();
  }

  function connectTexture(sound) {
    const { source, gain } = sound;
    if (!textureReady) return;
    try {
      const texture = new AudioWorkletNode(context, "nature-texture-adjustment", {
        channelCount: 2,
        channelCountMode: "explicit",
        outputChannelCount: [2],
        parameterData: { mismatch: currentMismatch, wet: CONFIG.playback.textureMix },
      });
      sound.texture = texture;
      source.connect(texture).connect(gain);
      texture.onprocessorerror = event => {
        if (!playing.has(sound) || sound.texture !== texture) return;
        source.disconnect(texture);
        releaseTexture(sound);
        console.warn("Nature texture stopped; continuing without the effect.", event);
      };
    } catch (error) {
      releaseTexture(sound);
      console.warn("Nature texture could not start; playing without the effect.", error);
    }
  }

  // Fades one sound out from wherever its volume is at `from` (even halfway through
  // its fade-in), over `seconds`, then stops it. A sound already fading out keeps
  // its own, earlier end.
  function fadeAway(sound, from, seconds) {
    const { source, gain } = sound;
    if (sound.endsAt !== undefined && sound.endsAt <= from + seconds) return;
    const now = context.currentTime;
    from = Math.max(from, now);
    // Freeze the envelope where it is… (older browsers: cancel, then pin the current value)
    const current = gain.gain.value;
    if (gain.gain.cancelAndHoldAtTime) {
      gain.gain.cancelAndHoldAtTime(now);
    } else {
      gain.gain.cancelScheduledValues(now);
      gain.gain.setValueAtTime(current, now);
    }
    // …and fade from there, with the same smooth shape as always
    gain.gain.setValueCurveAtTime(FADE_OUT.map((step) => step * current), from + 0.001, seconds);
    sound.endsAt = from + 0.001 + seconds;
    source.stop(sound.endsAt + 0.02);
  }
}
