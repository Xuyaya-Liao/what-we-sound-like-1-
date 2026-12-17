// capture.js: turns a live sound source into a stream of rounds (segments).
//
// The source is either the microphone, or a recording (played back in real time,
// as if someone were speaking it into the microphone). Both go through exactly
// the same path, so a recording is a repeatable stand-in for a visitor.
//
//   source ──▶ collector (capture-worklet.js) ──batches──▶ segmenter.js ──every 5 s, or at a pause──▶ onSegment()
//                                                    └──────────────────────────────────────────────▶ onLevel()  (live loudness, ~25×/s)
//
// Rounds are cut by counting samples, not with a timer: a full round holds exactly
// 5 seconds of sound, even if the page was briefly busy. Since 2026-11-27 a round
// can also end early, when the visitor pauses after speaking (see segmenter.js).

import { CONFIG } from "../config.js";
import { createSegmenter, levelDb } from "./segmenter.js";

export { levelDb };

// Below this, a microphone is sending (almost) pure zeros: not a quiet room,
// which is around -60 dB, but no signal at all. Usually the wrong device,
// a system mute, or a missing permission in the operating system.
export const NO_SIGNAL_DB = -100;

// Lists the microphones the browser can see (names only appear after permission is given).
export async function listMicrophones() {
  const devices = await navigator.mediaDevices.enumerateDevices();
  return devices.filter((device) => device.kind === "audioinput");
}

// The worklet file only needs to be loaded once per AudioContext
const contextsWithWorklet = new WeakSet();

// Starts listening. Options:
//   context: the AudioContext (the browser's sound engine) shared by the whole piece
//   recording: a File or a URL string to play instead of the microphone (optional)
//   deviceId: which microphone to use (optional; the browser's default otherwise)
//   loop: play the recording over and over (for long tests; optional)
//   onSegment(segment): called at the end of every round with { index, startSec, seconds,
//     endSample, samples, soundWindow, sampleRate, levelDb, quiet, endedBy } (see segmenter.js)
//   onLevel(db): called many times a second with the current loudness, for meters and visuals
//   onSamples(batch, sampleRate): every batch of raw samples, as it arrives (before
//     onSegment, so whatever reads them has seen a round's last batch when it ends)
//   onEnd(): called when a recording has finished playing
//   canCutEarly(): true when a round may end early at a pause right now
// Returns an object with stop(), plus details for the debug panel.
export async function startCapture({ context, recording, sharedStream, music = false, deviceId, loop = false, onSegment, onLevel, onSamples, onEnd, canCutEarly }) {
  // The AudioContext runs at its own sample rate (usually 48000, sometimes 44100).
  // Resampling to what each model needs happens later, in resample.js.
  if (!contextsWithWorklet.has(context)) {
    await context.audioWorklet.addModule(new URL("./capture-worklet.js", import.meta.url));
    contextsWithWorklet.add(context);
  }

  const collector = new AudioWorkletNode(context, "capture-collector", {
    channelCount: 1, // mix everything down to mono…
    channelCountMode: "explicit", // …no matter how many channels the source has
  });

  // A node only runs if its output leads to the speakers. Route the collector
  // through a volume of 0, so it runs but you don't hear it twice.
  const mute = context.createGain();
  mute.gain.value = 0;
  collector.connect(mute).connect(context.destination);

  // ---- Connect the source ----
  let stream;
  let player;
  let label;
  let microphone; // details about the microphone in use, for the debug panel
  let inputSource, sharedEnded, musicGain;
  let stopped = false;

  function stop() {
    if (stopped) return;
    stopped = true;
    if (sharedEnded) {
      for (const track of stream.getTracks()) track.removeEventListener("ended", sharedEnded);
    }
    if (player) {
      player.onended = null;
      try { player.stop(); } catch { /* decoding failed before start */ }
      player.disconnect();
    }
    inputSource?.disconnect();
    musicGain?.disconnect();
    stream?.getTracks().forEach(track => track.stop());
    collector.port.onmessage = null;
    collector.port.postMessage("stop");
    collector.port.close();
    collector.disconnect();
    mute.disconnect();
  }

  async function connectInput() {
    if (sharedStream) {
      stream=sharedStream;
      const track=stream.getAudioTracks().find(t=>t.readyState==="live");
      if(!track)throw Error("Shared audio ended.");
      inputSource=context.createMediaStreamSource(new MediaStream([track]));
      inputSource.connect(collector);
      if (track.getSettings().suppressLocalAudioPlayback === true) {
        musicGain = context.createGain();
        musicGain.gain.value = CONFIG.musicVolume;
        inputSource.connect(musicGain).connect(context.destination);
      }
      label="Shared tab: "+track.label;
      sharedEnded=()=>onEnd?.();
      for(const t of stream.getTracks())t.addEventListener("ended",sharedEnded,{once:true});
    } else if (recording) {
      // A recording: decode it, play it into the collector AND to the speakers,
      // so you can hear what is being analysed.
      const bytes = typeof recording === "string"
        ? await (await fetch(recording)).arrayBuffer()
        : await recording.arrayBuffer();
      player = context.createBufferSource();
      player.buffer = await context.decodeAudioData(bytes);
      player.loop = loop; // when looping, it never ends (onended below is never called)
      player.connect(collector);
      musicGain = context.createGain();
      musicGain.gain.value = music ? CONFIG.musicVolume : 1;
      player.connect(musicGain).connect(context.destination);
      player.onended = () => {
        flush(); // hand over the last, shorter piece too
        stop();
        onEnd?.();
      };
      player.start();
      label = `Recording: ${typeof recording === "string" ? recording : recording.name}${loop ? " (looping)" : ""}`;
    } else {
      // The microphone: the browser asks the visitor for permission here.
      // "exact" means: this device or nothing (rather than silently falling back to another one).
      const audio = deviceId ? { ...CONFIG.microphone, deviceId: { exact: deviceId } } : CONFIG.microphone;
      stream = await navigator.mediaDevices.getUserMedia({ audio });
      inputSource = context.createMediaStreamSource(stream);
      inputSource.connect(collector);

      // The "track" is the microphone's audio inside the stream. It knows the device name,
      // and whether the system has muted it (e.g. a mute key, or another app holding the mic).
      const track = stream.getAudioTracks()[0];
      microphone = { track, deviceId: track.getSettings().deviceId };
      label = `Microphone: ${track.label || "unknown device"}${track.muted ? " (muted by the system)" : ""}`;
    }
  }

  try {
    await connectInput();
  } catch (error) {
    stop();
    throw error;
  }

  // ---- Cut the batches into rounds (segmenter.js): every 5 s, or earlier at a pause ----
  const segmenter = createSegmenter({
    sampleRate: context.sampleRate,
    roundSeconds: CONFIG.roundSeconds,
    quietDb: CONFIG.quietBelowDb,
    early: CONFIG.roundEnd,
    canCutEarly,
    onSegment,
  });

  collector.port.onmessage = ({ data: batch }) => {
    onLevel?.(levelDb(batch));
    onSamples?.(batch, context.sampleRate);
    segmenter.push(batch);
  };

  // At the end of a recording, pass on what's left if it's at least 1 second long.
  function flush() {
    segmenter.flush();
  }

  return {
    context,
    label,
    microphone,
    sampleRate: context.sampleRate,
    requestSpeechCut: () => segmenter.requestSpeechCut(),
    // Stops this input. The shared AudioContext keeps running (the nature sound goes on).
    stop,
  };
}
