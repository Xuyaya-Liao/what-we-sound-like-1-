// main.js: the main entry point of the piece. Every part is plugged in from here.
//   step 0: placeholder visuals (p5); step 10 made them shaders, now in src/views/
//   step 1: asset library
//   step 3: input — microphone or recording, cut into 5-second segments
//   step 4: sound path — CLAP → closest nature sound → overlapping, fading layers
//   step 5: meaning path (local) — Whisper → text → closest label (text embedding)
//   step 6: meaning path (LLM) — the LLM chooses the label; the local one is the fallback
//   step 7: images — the label's next image (shuffle bag) is chosen
//   step 8: timing and stability — how long each round takes, nothing piles up
//   step 9: experiment log — every round's results, downloadable as JSON or CSV
//   step 10: visuals v2 — a shader driven by "mismatch": how well the chosen sound's
//            category and the chosen image's label agree (see src/views/semantic/)
//   step 10 also included the embedding HUD — a 2D overlay tracing each round's
//            real candidates and scores (replaced in the redesign by each screen's own)
//   two-screen redesign (DESIGN-two-screens.md): this page is now the "engine" and the
//            sound screen; the semantic screen is semantic.html. Results go to both
//            through the bus (src/shared/bus.js) and can be recorded for replay
//            (src/shared/replay.js). The views themselves are in src/views/.
// The two paths run at the same time, each in its own Web Worker.

// import: take things other files export.
// This is why index.html says type="module": a plain <script> cannot use import.
import { CONFIG } from "./config.js";
import { loadLibrary, loadSoundCategories } from "./library.js";
import { listMicrophones, NO_SIGNAL_DB, startCapture } from "./audio/capture.js";
import { resample } from "./audio/resample.js";
import { createPlayer } from "./audio/player.js";
import { createSoundChooser, loadSoundVectors } from "./sound/sound-choice.js";
import { cleanTranscript } from "./semantic/transcript.js";
import { closestWordSlot, normalizeWord, splitWords, createWordRing, joinWords } from "./semantic/words.js";
import { createSpeechStream } from "./semantic/speech-stream.js";
import { apiKey, createLlmLabeller, llmSwitchedOn } from "./semantic/llm-label.js";
import { associationCandidates } from "./semantic/association-words.js";
import { createImageChooser } from "./image/image-choice.js";
import { createWorkerClient } from "./workers/worker-client.js";
import { createDebugPanel } from "./ui/debug-panel.js";
import { createSessionStats } from "./session-stats.js";
import { createRoundLog, downloadText } from "./log/round-log.js";
import { createMatchLookup } from "./shared/match.js";
import { createReplayRecorder } from "./shared/replay.js";
import { setupScreens } from "./screens.js";

import { mountAppleMusic } from "./ui/apple-music.js";
import { requestTabAudio } from "./audio/tab-input.js";

let sharingTab = false;
let sharedSession;
let connecting;
let musicTimeout;
let generation = 0;
let musicInput = false;
let returnDevice;
let resumeMic = false;

function startMusicTimer(epoch) {
  clearTimeout(musicTimeout);
  musicTimeout = setTimeout(() => {
    if (epoch === generation) finishMusic();
  }, CONFIG.musicSeconds * 1000);
}

function releaseSession() {
  const stream = sharedSession;
  sharedSession = undefined;
  stream?.getTracks().forEach(track => track.stop());
}

function disconnectSession() {
  releaseSession();
  applePicker.disconnected();
  if (sharingTab) finishMusic();
}

window.addEventListener("pagehide", releaseSession);
const applePicker = mountAppleMusic({
  connected() {
    return sharedSession?.getAudioTracks().some(track => track.readyState === "live") ?? false;
  },
  async connect() {
    if (this.connected()) return;
    if (connecting) return connecting;

    let handle;
    if (navigator.mediaDevices?.setCaptureHandleConfig) {
      handle = crypto.randomUUID();
      navigator.mediaDevices.setCaptureHandleConfig({ handle, permittedOrigins: [location.origin] });
    }
    connecting = requestTabAudio(undefined, true, handle).then(stream => {
      releaseSession();
      sharedSession = stream;
      for (const track of stream.getTracks()) {
        track.addEventListener("ended", () => {
          if (sharedSession === stream) disconnectSession();
        }, { once: true });
      }
    }).finally(() => { connecting = undefined; });
    return connecting;
  },
  select() {
    clearTimeout(musicTimeout);
  },
  async play(confirmPlayback) {
    if (!this.connected()) throw Error("请重新共享标签页音频。");
    const ready = await begin(undefined, undefined, true, sharedSession.clone(), confirmPlayback);
    if (!ready) throw Error("作品未收到歌曲音轨，请重新连接。");
  },
  finish: finishMusic,
});

const startScreen = document.getElementById("start-screen");
const startButton = document.getElementById("start-button");
const recordingInput = document.getElementById("recording-input");
if (new URLSearchParams(location.search).has("debug")) recordingInput.closest("label").hidden = false;

document.addEventListener("keydown", event => {
  if (!startScreen.hidden || event.defaultPrevented || event.repeat || event.ctrlKey || event.altKey ||
      event.metaKey || event.key.toLowerCase() !== "f" || !document.fullscreenEnabled || document.fullscreenElement) return;
  const editing = event.composedPath().some(node =>
    node instanceof HTMLElement && (node.isContentEditable || node.matches("input, textarea, select")));
  if (editing) return;
  event.preventDefault();
  document.documentElement.requestFullscreen().catch(() => {});
});
const statusLine = document.getElementById("status");
const artworkHint = document.getElementById("artwork-hint");
const idleHint = document.getElementById("idle-hint");
const debug = createDebugPanel();
const stats = createSessionStats(); // rounds, timings, skips (step 8)
const showStats = () => debug.setStats(stats.summary());

// ---- Experiment log (step 9) ----
// Every round's results are written down (src/log/round-log.js). The debug panel has
// a tag box (for the reading experiment) and buttons to download the log.
const log = createRoundLog();
debug.setupLog({
  onTag: (text) => log.setTag(text),
  onJson: () => downloadText(log.toJson(settingsForLog()), `${logFileName()}.json`, "application/json"),
  onCsv: () => downloadText(log.toCsv(), `${logFileName()}.csv`, "text/csv"),
  // Everything the screens were shown since Begin, for ?replay= (see src/shared/replay.js)
  onReplay: () =>
    downloadText(recorder.toJson(), `${logFileName().replace("log", "replay")}.json`, "application/json"),
  onClear() {
    log.clear();
    debug.setLogCount(0);
  },
});

// e.g. "wwsl-log-2026-11-12-1530"
function logFileName() {
  const now = new Date();
  const two = (value) => String(value).padStart(2, "0");
  return `wwsl-log-${now.getFullYear()}-${two(now.getMonth() + 1)}-${two(now.getDate())}-${two(now.getHours())}${two(now.getMinutes())}`;
}

// The settings the log was recorded under, saved at the top of the JSON file
function settingsForLog() {
  return {
    whisper: modelState.Whisper,
    llm: llm ? CONFIG.llm.model : "off",
    roundSeconds: CONFIG.roundSeconds,
    listenSeconds: CONFIG.speech.listenSeconds,
    quietBelowDb: CONFIG.quietBelowDb,
    microphone: CONFIG.microphone,
    soundChoice: CONFIG.soundChoice,
    images: CONFIG.images,
    visuals: CONFIG.visuals,
  };
}

// Starts a log row for a round (or typed sentence) and returns the round's handle,
// which now fills in the debug panel and the log row together
function tracked(handle, start) {
  const round = log.track(handle, start);
  debug.setLogCount(log.count);
  return round;
}

// The engine's latest results. (Since the two-screen redesign the screens no longer
// read this directly: what they need is published on the bus.)
const live = {
  levelDb: -Infinity, // loudness right now (updated ~25 times a second)
  said: "", // the last thing understood (step 5)
  label: undefined, // the label it points to, e.g. "still_water" (steps 5–6)
  image: undefined, // the image showing for that label (step 7)
  soundCategory: undefined, // the most recently chosen sound's category, e.g. "rain" (step 4)
  mismatch: 0.25, // how well soundCategory and label agree, 0–1 (step 10)
  soundId: undefined, // the selected clip within the sound category
  soundCandidates: undefined, // this round's CLAP ranking, for the embedding HUD (step 10)
  labelCandidates: undefined, // this round's local label ranking, for the embedding HUD (step 10)
};

// soundCategory, label → 0 (agree) … 1 (don't), from the text model comparing their
// descriptions (built once the labels are loaded — see src/shared/match.js). Until
// then, or for an id it has never seen, a neutral middle value.
let match = () => 0.5;
let matchCategories = [];

let audioContext; // the browser's sound engine, shared by input and playback (created on Begin)
let playerPromise;
let player; // plays the nature sounds
let capture; // the running input, once started
let silentRounds = 0; // microphone rounds in a row with no signal at all
let soundChooser; // picks the nature sound, once the vectors are loaded
let llm; // asks the LLM for a label (step 6); stays undefined while the LLM is off
let imageChooser; // picks the image for a label (step 7)
let soundTask; // the CLAP request currently in progress
let speech; // Whisper listening continuously (src/semantic/speech-stream.js), from Begin on
let roundWords = []; // words settled since the last round ended: { text, language }
let recentWords = []; // words settled lately, for the label: { text, time }
let roundPasses = { count: 0, ms: 0 }; // Whisper passes since the last round ended (debug panel)
let deferredLastRound = false; // the last round's words were carried over to this one (wordsOfRound)
let ringQueue = Promise.resolve(); // words go onto the ring one batch after another, in order
let imageAssociationRound; // identifies the image that can still receive an association
let meaningResolved = 0;
let semRevision = 0;
let draftWords = [];
let draftLanguage = "";
let quietSpeechRounds = 0;
let idleSample = 0;
let wakeNeedsRound = false;
let wakeSpeech;
let newestSpeechRound = -1;
let speechMeaningTimer;
let activeMeaningRevision;
let pendingSpeechMeaning;
let lastProvisionalMeaning;
// The two views run their own original fades. The live spectrum keeps listening.
function enterSpeechIdle(endSample) {
  if (speechIdle) return;
  speechIdle = true;
  idleSample = endSample;
  wakeNeedsRound = true;
  wakeSpeech = undefined;
  clearTimeout(speechMeaningTimer);
  speechMeaningTimer = undefined;
  pendingSpeechMeaning = undefined;
  draftWords = [];
  ++semRevision;
  ++latestMeaning;
  imageAssociationRound = undefined;
  wordRing.reset({ keepCursor: true });
  recentWords = [];
  roundWords = [];
  Object.assign(live, {
    said: "",
    label: undefined,
    image: undefined,
    soundCategory: undefined,
    soundId: undefined,
    soundCandidates: undefined,
    labelCandidates: undefined,
    mismatch: 0.25,
  });
  player?.stop();
  player?.setMismatch(live.mismatch);
  debug.setNowPlaying(undefined);
  publish("dark");
  idleHint.classList.add("is-idle");
}

function wakeScene() {
  quietSpeechRounds = 0;
  speechIdle = false;
  idleHint.classList.remove("is-idle");
}

let latestMeaning = 0; // numbers each sentence being understood, so an old one can't override a newer one (step 8)
const wordRing = createWordRing(CONFIG.semanticScreen.wordSlots); // the semantic screen's ring of words
let speechIdle = false;

// ---- The two screens (two-screen redesign, see DESIGN-two-screens.md) ----
// This page is the engine and the sound screen. The semantic screen is
// semantic.html, in a second window on the second display; ?view=both shows both
// side by side in this window instead (for development, or a single display).
// main.js never draws anything itself: it publishes each result on the bus
// (src/shared/bus.js), and each screen draws what it hears. Everything published
// is also recorded, so it can be replayed later without speaking (?replay=…).
const recorder = createReplayRecorder();
let recorderStarted = false; // it records from the first Begin until the page closes
let matchTable; // the category × label table, once built (also the replay's first event)
const { publish, soundView } = setupScreens({ onPublish: (type, data) => recorder.add(type, data) });

// What a sound candidate looks like on the bus: plain values only (a library sound
// also carries its 512-number vector, which the screens don't need)
const plainCandidate = ({ sound, score, probability }) => ({
  id: sound.id,
  category: sound.category,
  title: sound.title,
  score,
  weight: probability ?? 0,
});
const rounded = (vector) => Array.from(vector, (value) => Math.round(value * 1e4) / 1e4); // smaller replay files

// ---- Models (step 4) ----
// Start downloading the models right away, while the visitor reads the start screen.
// They run in Web Workers (see workers/worker-client.js), so the visuals never freeze.
// The state of each model, shown in the debug panel: "CLAP ready · Whisper 42% · Text model …"
const modelState = { CLAP: "loading…", Whisper: "loading…", "Text model": "loading…" };
const downloads = {}; // model → { loaded, total }: bytes downloaded so far, out of how many
let libraryReady = false; // the asset list and the sound vectors are loaded
let loadingFailed; // why loading failed, if it did
let everReady = false; // everything has been ready once (Begin has been enabled)

function showModels() {
  const text = Object.entries(modelState).map(([name, state]) => `${name} ${state}`).join(" · ");
  debug.setModels(text);
  showLoading();
}

// ---- Loading screen ----
// One bar for all three models together, measured in bytes, so a big model counts
// for more than a small one. Begin (and choosing a recording) stays disabled until
// every model is ready. The first visit downloads a few hundred MB; after that the
// browser keeps the models, and the bar fills in a few seconds.
const loadingBar = document.getElementById("loading");
const loadingFill = document.getElementById("loading-fill");

function showLoading() {
  if (everReady) return; // the start screen has moved on; nothing to show here any more

  if (loadingFailed) {
    loadingBar.hidden = true;
    statusLine.textContent = `Could not load: ${loadingFailed}. Check the internet connection and reload the page.`;
    statusLine.hidden = false;
    return;
  }

  const allReady = libraryReady && Object.values(modelState).every((state) => state.startsWith("ready"));
  if (allReady) {
    everReady = true;
    loadingFill.style.width = "100%";
    loadingBar.hidden = true;
    startButton.disabled = false;
    recordingInput.disabled = false;
    statusLine.hidden = true;
    return;
  }

  // Each model tells its size once its download starts. Until all three have,
  // the total isn't known yet, and a percentage would jump around.
  const sizes = Object.values(downloads);
  if (sizes.length < Object.keys(modelState).length) return;
  const loaded = sizes.reduce((sum, size) => sum + size.loaded, 0);
  const total = sizes.reduce((sum, size) => sum + size.total, 0);
  // Never show 100% before Begin works (after downloading, the models still have to
  // start), and never move backwards
  shownPercent = Math.max(shownPercent, Math.min(99, (100 * loaded) / total));
  loadingFill.style.width = `${shownPercent}%`;
  loadingBar.setAttribute("aria-valuenow", Math.round(shownPercent));
}
let shownPercent = 0; // how full the bar is

const onProgress = ({ model, progress, loaded, total }) => {
  modelState[model] = `${Math.round(progress)}%`;
  if (Number.isFinite(loaded) && Number.isFinite(total)) downloads[model] = { loaded, total };
  showModels();
};

// A test recording can be given in the address bar (see "Input" below)
const testRecording = new URLSearchParams(location.search).get("input");
showModels();

const soundModelURL = new URL("./workers/sound-worker.js", import.meta.url);
const soundModel = createWorkerClient(soundModelURL, {
  onProgress, timeoutMs: 8000,
  onRecovered: () => modelReady("CLAP"),
});
soundModel
  .initialize("load")
  .then(() => (modelState.CLAP = "ready"))
  .catch((error) => {
    modelState.CLAP = `failed: ${error.message}`;
    loadingFailed ??= `CLAP (${error.message})`;
  })
  .finally(showModels);

function modelReady(name, details = "") {
  modelState[name] = details ? `ready (${details})` : "ready";
  showModels();
}

const speechModel = createWorkerClient(new URL("./workers/speech-worker.js?task=transcribe", import.meta.url), {
  onProgress, onRecovered: ({ whisper }) => modelReady("Whisper", whisper),
});
const textModel = createWorkerClient(new URL("./workers/speech-worker.js?task=embed", import.meta.url), {
  onProgress, timeoutMs: 5000, onRecovered: () => modelReady("Text model"),
});
speechModel
  .initialize("load")
  .then(({ whisper }) => (modelState.Whisper = `ready (${whisper})`)) // e.g. "ready (small · GPU)"
  .catch((error) => {
    modelState.Whisper = `failed: ${error.message}`;
    loadingFailed ??= `Whisper (${error.message})`;
  })
  .finally(showModels);

// ---- Asset library (steps 1, 4 and 5) ----
// try / catch: if loading fails (for example the build script was never run),
// show the problem on the page instead of silently breaking.
try {
  const library = await loadLibrary();
  soundChooser = createSoundChooser(await loadSoundVectors(library));
  imageChooser = createImageChooser(library.images, CONFIG.images.recent);
  libraryReady = true;

  // The LLM (step 6), only when switched on (config.js, or ?llm=on in the address bar)
  if (llmSwitchedOn()) llm = createLlmLabeller(library.labels);
  showLlm();

  // The text model needs the label table to compare transcripts with, and (step 10)
  // the sound-category table, to build the mismatch lookup used by the visuals.
  // (The worker waits for its models to load before it starts on this.)
  const soundCategories = await loadSoundCategories();
  textModel
    .initialize("labels", { labels: library.labels, soundCategories })
    .then(({ matchMatrix }) => {
      modelState["Text model"] = "ready";
      match = createMatchLookup(matchMatrix);
      matchCategories = matchMatrix?.categories ?? [];
      matchTable = matchMatrix;
      if (matchTable) publish("matchTable", matchTable); // the screens build the same lookup
      debug.enableTyping((text) => {
        wakeScene();
        understand(text, tracked(debug.addTyped(text), { input: "typed", transcript: text }));
      });
    })
    .catch((error) => {
      modelState["Text model"] = `failed: ${error.message}`;
      loadingFailed ??= `Text model (${error.message})`;
    })
    .finally(showModels);
} catch (error) {
  loadingFailed ??= error.message;
  showLoading();
  debug.setWarning(error.message);
  console.error(error);
}

// ---- Input (step 3) ----
// For repeatable tests, a recording can also be given in the address bar:
//   http://localhost:5510/?input=test-audio/en-water-storm.wav
// Then "Begin" plays that file instead of opening the microphone.
// Add &loop to play it over and over, for long stability tests (step 8).
// Begin is enabled by showLoading() above, once every model is ready.

startButton.onclick = () => begin(testRecording ?? undefined, undefined, !!testRecording && new URLSearchParams(location.search).has("music"));
recordingInput.onchange = () => {
  if (recordingInput.files[0]) begin(recordingInput.files[0], undefined, true);
  recordingInput.value = ""; // so choosing the same file again still counts as a change
};

// recording: a file or URL to play instead of the microphone (optional)
// deviceId: which microphone to use (optional)
function finishMusic(){
  if (!musicInput) return;
  clearTimeout(musicTimeout);
  if (sharingTab) applePicker.stopSong();
  if(resumeMic){begin(undefined, returnDevice);return;}
  ++generation; musicInput=false;onEnd();
}
async function begin(recording, deviceId, music = false, sharedStream, confirmPlayback) {
  clearTimeout(musicTimeout);
  const returningToMic = !music && !recording && musicInput;
  // End can be followed by another selection before getUserMedia resolves.
  // Keep that selection and the original microphone through the handoff.
  const awaitingMic = Boolean(sharedStream && !capture && resumeMic);
  const keepScene = music ? Boolean(capture?.microphone || musicInput || awaitingMic) : returningToMic;
  quietSpeechRounds = 0;
  idleSample = 0;
  wakeNeedsRound = false;
  wakeSpeech = undefined;
  newestSpeechRound = -1;
  speechIdle = false;
  clearTimeout(speechMeaningTimer);
  speechMeaningTimer = undefined;
  pendingSpeechMeaning = undefined;
  draftWords = [];
  ++semRevision;
  const epoch=++generation;
  const previousShare=sharingTab;sharingTab=!!sharedStream;
  let musicStarted = false;
  if (music && !previousShare && !awaitingMic) {
    resumeMic = !!capture?.microphone;
    returnDevice = capture?.microphone?.deviceId;
  }
  musicInput = music;
  // Keep the current nature sound while a new song starts and is first analysed.
  if (!music || !keepScene) player?.stop();
  if (!keepScene) applePicker.show(false);
  speech?.reset();
  speech = undefined;
  capture?.stop(); capture=undefined; // stop whatever input was running before
  // Record everything the screens are shown from the first Begin on, for the debug
  // panel's Replay button. The match table was published before, so it goes first.
  if (!recorderStarted) {
    recorder.start([["matchTable", matchTable]]);
    recorderStarted = true;
  }
  imageAssociationRound = undefined;
  latestMeaning++;
  if (keepScene) {
    publish("words", wordRing.state());
  } else {
    wordRing.reset();
    live.image = undefined;
    publish("reset");
    speechIdle = false;
  }
  if (music) wakeScene();
  idleHint.classList.remove("is-idle");
  startButton.disabled = true;
  silentRounds = 0;
  debug.setWarning("");
  statusLine.hidden = true;

  // Browsers only allow sound after a click, so the sound engine is created here, on Begin.
  audioContext ??= createAudioContext();
  try {
    await audioContext.resume();
    if (epoch !== generation) {
      sharedStream?.getTracks().forEach(track => track.stop());
      return;
    }
    soundChooser?.reset(); // a new visitor: start again from the reference voice
    stats.reset();
    showStats();
    playerPromise ??= createPlayer(audioContext).catch(error => {
      playerPromise = undefined;
      throw error;
    });
    player = await playerPromise;
    if (epoch !== generation) {
      sharedStream?.getTracks().forEach(track => track.stop());
      return;
    }
    player.setMismatch(live.mismatch);
    const loop = new URLSearchParams(location.search).has("loop");
    // Whisper listens to every batch as it comes in (a new input starts from nothing).
    // A pass of the stream this replaces may still finish: its words are dropped.
    const stream = createSpeechStream({
      sampleRate: audioContext.sampleRate,
      quietDb: CONFIG.speech.stream.quietDb,
      settings: CONFIG.speech.stream,
      transcribe: (samples, onPartial) => queueWhisper(samples, onPartial, epoch),
      onWords: (words, language, endSample) => {
        if (epoch === generation && stream === speech && endSample > idleSample) wordsSettled(words, language, endSample);
      },
      onDraft: (words, language, endSample) => {
        if (epoch !== generation || stream !== speech || endSample <= idleSample) return;
        const changed = words.length !== draftWords.length || words.some((word, i) => word !== draftWords[i]);
        if (!changed && language === draftLanguage) return;
        draftWords = words;
        draftLanguage = language;
        if (words.length) {
          if (speechIdle) wakeScene();
          if (wakeNeedsRound && usableDraft(words)) requestWakeRound(endSample);
          publish("words", wordRing.preview(words, language));
          if (music || needsWakePicture()) queueSpeechMeaning(words, language, { provisional: true });
        } else publish("words", wordRing.state());
      },
      onPass: (pass) => {
        console.debug("[Whisper]",pass.kind,Math.round(pass.ms)+" ms",pass.seconds.toFixed(1)+" s of audio");
        if (stream !== speech) return;
        roundPasses.count++;
        roundPasses.ms = pass.ms;
      },
    });
    speech = stream;
    roundWords = [];
    recentWords = [];
    deferredLastRound = false;
    let receivedSamples = 0;
    let voiceStart;
    let voicedSamples = 0;
    let quietSamples = 0;
    let measuredIdleSample;
    const nextCapture = await startCapture({
      context: audioContext,
      recording,
      sharedStream,
      music,
      deviceId,
      loop,
      onSegment: seg=>epoch===generation && onSegment(seg,epoch,music),
      onLevel: db => {
        if (epoch !== generation) return;
        onLevel(db);
        if (music && !musicStarted && (sharedStream ? confirmPlayback(db) : db > -80)) {
          musicStarted = true;
          startMusicTimer(epoch);
        }
      },
      onSamples: (batch, sampleRate) => {
        if (epoch !== generation) return;
        soundView.pushAudio(batch, sampleRate);
        const voiced = stream.push(batch);
        receivedSamples += batch.length;
        if (!wakeNeedsRound || receivedSamples <= idleSample) return;
        if (measuredIdleSample !== idleSample) {
          measuredIdleSample = idleSample;
          voiceStart = undefined;
          voicedSamples = 0;
          quietSamples = 0;
        }

        if (voiced) {
          voiceStart ??= Math.max(idleSample, receivedSamples - batch.length);
          voicedSamples += batch.length;
          quietSamples = 0;
          if (voicedSamples >= sampleRate * CONFIG.roundEnd.wakeSpeechSeconds) {
            requestWakeRound(receivedSamples, voiceStart);
          }
        } else {
          quietSamples += batch.length;
          if (quietSamples > sampleRate * 0.25) {
            voiceStart = undefined;
            voicedSamples = 0;
          }
        }
      },
      onEnd: ()=>{if(epoch===generation){if(music)finishMusic();else onEnd();}},
      // An ordinary early cut needs a free CLAP worker. The first round after
      // standby can keep its samples and wait for the worker's next turn.
      canCutEarly: () => !music && (!soundTask || wakeSpeech !== undefined),
    });
    if(epoch!==generation){nextCapture.stop();return;}
    capture=nextCapture;
  } catch (error) {
    if(epoch!==generation)return;
    console.error(error);
    sharedStream?.getTracks().forEach(t=>t.stop());
    if (music && resumeMic) {
      await begin(undefined, returnDevice);
      if (sharedStream) throw error;
      debug.setWarning("音乐无法解码，已恢复麦克风。");
      return;
    }
    startScreen.hidden = false;
    artworkHint.hidden = true;
    idleHint.hidden = true;
    capture = undefined;
    statusLine.textContent = explainStartError(error);
    statusLine.hidden = false;
    startButton.disabled = false;
    return;
  }

  startScreen.hidden = true;
  artworkHint.hidden = false;
  idleHint.hidden = false;
  applePicker.show(Boolean(capture.microphone) || music, { local: music && !sharedStream });
  debug.setInput(capture.label, capture.sampleRate);

  if (capture.microphone) {
    // Offer every microphone the browser can see; picking another restarts the input with it.
    const microphones = await listMicrophones();
    if(epoch!==generation)return;
    debug.setMicrophones(microphones, capture.microphone.deviceId, (id) => begin(undefined, id));
    // The system can mute the mic while we're running (mute key, another app taking it over)
    capture.microphone.track.onmute = () => debug.setWarning("The system has muted this microphone.");
    capture.microphone.track.onunmute = () => debug.setWarning("");
    // The device went away (e.g. Bluetooth headphones switched off)
    capture.microphone.track.onended = () =>
      debug.setWarning("This microphone was disconnected. Choose another one in the list above.");
  } else {
    debug.setMicrophones([]);
  }
  return true;
}

// The browser's sound engine. If something outside the page interrupts it (the
// system switching audio devices, a phone call on some devices), it stops, and with
// it the microphone input. Try to start it again straight away (step 8).
function createAudioContext() {
  const context = new AudioContext();
  context.onstatechange = () => {
    if (context.state === "running" || !capture) return; // running, or nothing to keep going
    debug.setWarning(`The sound engine stopped (${context.state}). Restarting it…`);
    context
      .resume()
      .then(() => debug.setWarning(""))
      .catch(() => debug.setWarning("The sound engine stopped. Click Begin again."));
  };
  return context;
}

function onLevel(db) {
  live.levelDb = db;
  debug.setLevel(db);
  publish("level", { db: Number.isFinite(db) ? Math.round(db * 10) / 10 : null }); // -Infinity can't be sent
}

// Called at the end of every round: every 5 s, or earlier when the visitor pauses
// after speaking (CONFIG.roundEnd, src/audio/segmenter.js).
async function onSegment(segment,epoch=generation,music=false) {
  const cutAt = performance.now(); // the moment the segment was cut: every timing counts from here
  const revision = semRevision;
  const window = segment.soundWindow ?? segment.samples;
  const windowStart = segment.endSample - window.length;
  const boundary = segment.endSample + Math.ceil(segment.sampleRate * 0.05);
  const wakeRound = !music && wakeSpeech && wakeSpeech.through > windowStart && wakeSpeech.through <= boundary;
  const voiceStart = wakeRound ? wakeSpeech.from : undefined;
  if (wakeRound) wakeSpeech = undefined;

  // The first match uses the fresh voice on its own, so preceding silence does
  // not fill most of the CLAP input while the visitor is waking the scene.
  const input = voiceStart === undefined ? window : window.subarray(Math.max(0, voiceStart - windowStart));
  const sound = await resample(input, segment.sampleRate, CONFIG.soundSampleRate);
  if (epoch !== generation || revision !== semRevision) return;
  const prepMs = Math.round(performance.now() - cutAt);
  const round = tracked(
    debug.addRound({
      ...segment,
      prepMs,
      onPlay: () => { if (!sharingTab) playSamples(sound, CONFIG.soundSampleRate); },
    }),
    {
      input: capture?.label,
      round: segment.index + 1,
      startSec: segment.startSec,
      levelDb: Number.isFinite(segment.levelDb) ? Math.round(segment.levelDb * 10) / 10 : null,
      quiet: segment.quiet,
    },
  );
  stats.round(segment.quiet);
  showStats();
  checkForNoSignal(segment);

  const isCurrent = () => epoch === generation && revision === semRevision;
  const heard = wordsOfRound(round, segment, epoch, revision);
  const embedding = segment.quiet && !wakeRound ? Promise.resolve() :
    prepareSound(sound, round, { isCurrent, waitForTurn: wakeRound });
  const wakeCurrent = () => isCurrent() && !live.soundId;
  const wakeSound = wakeRound ? embedding.then(async result => {
    if (!result || !wakeCurrent()) return;
    await playSound(result, round, cutAt, wakeCurrent, CONFIG.playback.wakeFadeSeconds);
    if (isCurrent() && speechIdle && live.soundId) wakeScene();
  }) : undefined;

  if (music) {
    const result = await embedding;
    if (result && isCurrent()) await playSound(result, round, cutAt, isCurrent);
    await heard;
    return;
  }

  const { text, language, pending } = await heard;
  if (!isCurrent()) return;
  if (!text) {
    if (!pending && !wakeRound && ++quietSpeechRounds >= CONFIG.darkAfterSilentRounds) enterSpeechIdle(segment.endSample);
    return;
  }
  wakeScene();
  newestSpeechRound = Math.max(newestSpeechRound, segment.index);
  const stillLatest = () => isCurrent() && segment.index === newestSpeechRound;
  // Preserve the usual synchronized reveal, but let a ready sound through
  // independently if text inference stalls. Never play a match twice.
  const prepared = segment.quiet && !wakeSound ? prepareSound(sound, round, { isCurrent }) : embedding;
  let playback = wakeSound;
  function playMatch() {
    playback ??= prepared.then(result => {
      if (result && stillLatest()) return playSound(result, round, cutAt, stillLatest);
    });
    return playback;
  }
  const fallback = setTimeout(playMatch, 650);
  try {
    await understand(text, round, cutAt, { language, fromStream: true, stillLatest, beforeImage: playMatch });
  } finally {
    clearTimeout(fallback);
    if (stillLatest()) void playMatch();
  }
}

function within(promise, ms) {
  let timer;
  return Promise.race([promise, new Promise(resolve => { timer = setTimeout(resolve, ms); })])
    .finally(() => clearTimeout(timer));
}

// ---- What was said: Whisper listening continuously (2026-11-27) ----
// The words of a round: everything settled since the last round ended. The label is
// chosen from a little more: what was said in the last listenSeconds, so a short
// round still has a whole sentence or two to go on.
async function wordsOfRound(round, segment, epoch, revision) {
  const started = performance.now();
  const complete = await speech.flush(CONFIG.speech.stream.flushWaitSeconds * 1000);
  if (epoch !== generation || revision !== semRevision) return { text: "" };
  const passes = roundPasses;
  roundPasses = { count: 0, ms: 0 };
  // Whisper was still hearing this round's speech when the wait ran out (a slow
  // computer, a long sentence): the round's words wait for the next round, so the
  // image isn't chosen from half a sentence. Only once in a row: on a computer where
  // Whisper is always behind, the next round goes ahead with what there is.
  if (!complete && !roundWords.length && !deferredLastRound) {
    deferredLastRound = true;
    round.speech({ text: "", language: "", seconds: segment.seconds, ms: passes.ms, passes: passes.count, waited: Math.round(performance.now() - started) });
    round.note("Whisper is still hearing this round: its words count next round", "speech");
    return { text: "", pending: true };
  }
  deferredLastRound = false;
  const boundary = segment.endSample + Math.ceil(segment.sampleRate * 0.05);
  // A late result can belong to an earlier audio window. Keep unconsumed words
  // from this active session and give them to the first round that can use them.
  const words = roundWords.filter(word => word.endSample > idleSample && word.endSample <= boundary);
  roundWords = roundWords.filter(word => word.endSample > boundary);
  const language = words.at(-1)?.language ?? "";
  const text = joinWords(words.map((word) => word.text));
  round.speech({
    text,
    language,
    seconds: segment.seconds,
    ms: passes.ms,
    passes: passes.count,
    waited: Math.round(performance.now() - started),
  });
  if (text) publish("transcript", { text, language });
  return { text, language };
}

// Whisper, as the stream calls it: the window's samples (at the input's rate) → text.
// Only the expected languages; "" when nothing real was said (transcript.js).
// Input switches may overlap a previous pass. Never run two decoders on one session.
let whisperQueue = Promise.resolve();
function queueWhisper(samples, onPartial, epoch) {
  const pass = whisperQueue.then(() => {
    if (epoch !== generation) return;
    return whisper(samples, onPartial);
  });
  whisperQueue = pass.catch(() => {});
  return pass;
}

async function whisper(samples, onPartial) {
  const speechSamples = await resample(samples, audioContext.sampleRate, CONFIG.speechSampleRate);
  const languages = CONFIG.semanticScreen.ringLanguages;
  const clean = heard => ({
    ...heard,
    text: languages.length && !languages.includes(heard.language) ? "" : cleanTranscript(heard.text),
  });
  return clean(await speechModel.call("transcribe", { samples: speechSamples, languages }, {
    onPartial: partial => onPartial?.(clean(partial)),
    transfer: [speechSamples.buffer],
  }));
}

// Words the stream has just settled: onto the ring at once, and kept for the round's text.
function wordsSettled(words, language, endSample) {
  requestWakeRound(endSample);
  roundWords.push(...words.map(text => ({ text, language, endSample })));
  const time = performance.now();
  recentWords.push(...words.map((text) => ({ text, time })));
  recentWords = recentWords.filter(word => time - word.time <= CONFIG.speech.listenSeconds * 1000);
  wakeScene();
  addToRing(words, language);
  if (musicInput || needsWakePicture()) queueSpeechMeaning([], language);
}

function requestWakeRound(endSample, startSample) {
  if (!wakeNeedsRound) return;
  wakeNeedsRound = false;
  wakeSpeech = { through: endSample, from: startSample };
  capture?.requestSpeechCut();
}

function usableDraft(words) {
  return words.length >= 3 || (words.join("").match(/\p{Script=Han}/gu)?.length ?? 0) >= 5;
}

function needsWakePicture() {
  return !musicInput && !speechIdle && !live.image;
}

function queueSpeechMeaning(draft, language, { provisional = false } = {}) {
  const wakeOnly = !musicInput;
  const time = performance.now();
  const last = lastProvisionalMeaning?.revision === semRevision ? lastProvisionalMeaning : undefined;
  if (provisional) {
    if (!usableDraft(draft)) return;
    if (pendingSpeechMeaning && !pendingSpeechMeaning.provisional) return;
    wakeScene();
  }
  const context = recentWords.filter(word => time - word.time <= CONFIG.speech.listenSeconds * 1000);
  const text = joinWords([...context.map(word => word.text), ...draft]);
  if (!text) return;
  if (provisional && last?.text === text) return;
  pendingSpeechMeaning = { text, language, time, revision: semRevision, provisional, wakeOnly };
  if (!provisional) {
    clearTimeout(speechMeaningTimer);
    speechMeaningTimer = undefined;
  }
  scheduleSpeechMeaning();
}

function scheduleSpeechMeaning() {
  if (activeMeaningRevision === semRevision || speechMeaningTimer !== undefined || !pendingSpeechMeaning) return;
  let delay = 80;
  if (pendingSpeechMeaning.provisional) {
    const last = lastProvisionalMeaning;
    const cooldown = last?.revision === semRevision ? last.time + 1400 - performance.now() : 0;
    delay = Math.max(220, cooldown);
  }
  speechMeaningTimer = setTimeout(runSpeechMeaning, delay);
}

async function runSpeechMeaning() {
  speechMeaningTimer = undefined;
  if (activeMeaningRevision === semRevision || !pendingSpeechMeaning) return;
  const { text, language, time, revision, provisional, wakeOnly } = pendingSpeechMeaning;
  pendingSpeechMeaning = undefined;
  if (!text || revision !== semRevision || (wakeOnly && !needsWakePicture())) return;
  activeMeaningRevision = revision;
  const round = tracked(debug.addSemantic(text), { input: capture?.label, transcript: text, language });
  try {
    const choice = await understand(text, round, time, { language, fromStream: true, provisional, wakeOnly });
    if ((provisional || wakeOnly) && choice && revision === semRevision) {
      lastProvisionalMeaning = { text, language, time: performance.now(), revision, choice };
    }
  } finally {
    if (activeMeaningRevision === revision) activeMeaningRevision = undefined;
    scheduleSpeechMeaning();
  }
}

// ---- The ring of words (step 3 of DESIGN-two-screens.md) ----
// Words go onto the ring, each compared with every label by the text model (one batch,
// a few ms), one batch after another in the order they were said. The whole ring is
// published, so a late screen gets every word.
function addToRing(words, language, round) {
  const epoch=generation;
  if(!words.length)return ringQueue;
  const revision=semRevision,batch=wordRing.reserve(words,language);
  publish("words",wordRing.state(batch.positions));
  ringQueue = ringQueue.then(async () => {
    if(epoch!==generation||revision!==semRevision)return;
    try {
      const { labels, scores } = await textModel.call("words", { words });
      if(epoch!==generation||revision!==semRevision)return;
      wordRing.score(batch,scores,labels);
      const snapshot=draftWords.length?wordRing.preview(draftWords,draftLanguage):wordRing.state();
      publish("words",{...snapshot,added:[]});
    } catch (error) {
      console.error(error);
      round?.note(`words for the ring failed: ${error.message}`, "speech");
    }
  });
  return ringQueue;
}

// Records how long a path took, in the round's block and in the session summary
function took(path, round, since, { counted = true } = {}) {
  const ms = performance.now() - since;
  round.took(path, ms);
  if (counted) stats.took(path, ms);
  showStats();
}

// Keep one CLAP inference in flight. A wake round keeps its fresh samples and
// takes the next turn, even when an older inference is still finishing.
async function prepareSound(samples, round, { isCurrent, waitForTurn = false }) {
  if (!soundChooser) {
    round.note("sound library not loaded");
    return;
  }
  if (soundTask && !waitForTurn) {
    stats.skip("CLAP");
    round.note("CLAP still busy with the previous round: skipped");
    return;
  }
  while (soundTask && isCurrent()) await soundTask;
  if (!isCurrent()) return;

  const task = inferSound(samples, round, isCurrent).catch(error => {
    console.error(error);
    round.note("CLAP failed: " + error.message);
  });
  soundTask = task;
  try {
    return await task;
  } finally {
    if (soundTask === task) soundTask = undefined;
  }
}

async function inferSound(samples, round, isCurrent) {
  let result;
  try {
    result = await soundModel.call("embed", { samples });
  } catch (error) {
    if (!isCurrent()) return;
    round.note(`CLAP failed (${error.message}); retrying on a fresh worker`);
    result = await soundModel.call("embed", { samples });
  }
  if (modelState.CLAP !== "ready") {
    modelState.CLAP = "ready";
    showModels();
  }
  if (!isCurrent()) return;
  if (player) for (const sound of soundChooser.likely(result.vector)) player.preload(sound.file);
  return result;
}

async function playSound({ vector, ms }, round, cutAt, isCurrent, fadeSeconds) {
  if (!isCurrent()) return;
  try {
    const choice = soundChooser.choose(vector);
    const { otherMatches, ...selection } = choice;
    const candidates = [selection.chosen, ...selection.candidates.filter(candidate => candidate.sound.id !== selection.chosen.sound.id)];
    let analyser;
    for (const candidate of candidates) {
      try {
        analyser = await player.play(candidate.sound.file, { isCurrent, fadeSeconds });
        if (!analyser || !isCurrent()) return;
        selection.chosen = choice.chosen = candidate;
        break;
      } catch (error) {
        if (!isCurrent()) return;
        round.note(`Could not play ${candidate.sound.title}: ${error.message}`);
      }
    }
    if (!analyser) return round.note("No new match produced audio; keeping playback running if available.");
    round.sound({ ...selection, ms });
    live.soundCategory = choice.chosen.sound.category; // for the visuals' mismatch (step 10)
    live.soundId = choice.chosen.sound.id;
    // Keep eligible clips first, then fill the HUD with other close matches.
    live.soundCandidates = [...choice.candidates, ...otherMatches].map(plainCandidate);
    // For the sound screen: every candidate, which one was drawn, and the vector
    // they were compared with
    publish("sound", {
      chosen: plainCandidate(choice.chosen),
      candidates: live.soundCandidates,
      centering: choice.centering,
      vector: rounded(choice.compared),
      // The chosen sound's own vector, as it was compared (centered: minus the average
      // nature sound). Never changes for a given sound: the sound screen draws it as a
      // fixed ring behind the playing box, and as a faint outline on the voice's ring,
      // so the two shapes can be compared (2026-11-24)
      chosenVector: rounded(choice.centering ? choice.chosen.sound.centered : choice.chosen.sound.vector),
    });
    if (live.label) {
      live.mismatch = 1 - match(live.soundCategory, live.label);
      player?.setMismatch(live.mismatch);
      publish("mismatch", { value: live.mismatch, soundCategory: live.soundCategory, label: live.label });
    }
    soundView.setPlaying(choice.chosen.sound.id, analyser);
    took("sound", round, cutAt);
    debug.setNowPlaying(choice.chosen.sound);
  } catch (error) {
    console.error(error);
    round.note(`sound path failed: ${error.message}`);
  }
}

// ---- Meaning path (step 5) ----
// Whisper → text: see wordsOfRound() and whisper(), above, and src/semantic/speech-stream.js.
// understand() takes the text on to a label.

// Text → a label → an image. Used for speech and for sentences typed in the debug panel.
// First the local text model answers (fast, free). Then, if the LLM is on, it is
// asked too and its answer replaces the local one; if it fails, the local one stays.
// The image is chosen once the label is settled, so it changes only once per round.
// cutAt: when the segment was cut (undefined for a typed sentence)
// language: what Whisper heard (undefined for a typed sentence: the browser guesses)
// fromStream: the words are on the ring already (speech-stream.js); a typed sentence's aren't
async function understand(text, round, cutAt, {
  language, fromStream = false, provisional = false, wakeOnly = false, stillLatest, beforeImage,
} = {}) {
  const since = cutAt ?? performance.now();
  const revision = semRevision;
  const number = ++latestMeaning;
  const isCurrent = () => revision === semRevision && number > meaningResolved &&
    (!wakeOnly || needsWakePicture()) && (!stillLatest || stillLatest());
  const wordsAdded = fromStream ? ringQueue : addToRing(wordRing.newWords(text, language, { typed: true }), language, round);
  let ranking;
  let label;
  try {
    const result = await textModel.call("label", { text });
    ranking = result.ranking;
    round.label({ ranking, ms: result.ms, source: "local" });
    label = ranking[0]?.id;
  } catch (error) {
    round.note("Labelling failed: " + error.message, "speech");
  }
  if (!isCurrent()) return;

  if (llm && !provisional && !wakeOnly) {
    const labeller = llm;
    const remote = labeller.ask(text).then(answer => {
      if (isCurrent()) round.llm(answer);
      return answer;
    }).catch(error => {
      if (isCurrent()) round.note("LLM failed: " + error.message, "speech");
    }).finally(() => {
      if (labeller.usage.calls) debug.setLlmUsage(labeller.usage, CONFIG.llm.model);
    });
    // A late optional network answer must not hold a live speech round open.
    const answer = beforeImage ? await within(remote, 450) : await remote;
    label = answer?.id ?? label;
  }

  await within(wordsAdded, 100);
  if (!isCurrent()) return;
  if (beforeImage) await within(beforeImage(), 450);
  if (!label || !isCurrent()) return;
  live.said = text;
  live.label = label;
  live.labelCandidates = ranking;
  if (!wakeOnly) meaningResolved = number;
  const last = lastProvisionalMeaning;
  const reuse = fromStream && !provisional && last?.revision === revision && last.text === text &&
    last.language === language && live.image === last.choice.image && last.choice.image.label === label;
  return showImage(label, text, round, since, cutAt !== undefined, number, language, reuse ? last.choice : undefined);
}

// ---- Images (step 7) and the visuals' mismatch (step 10) ----
// The label's next image (from its shuffle bag) dissolves in over the current one.
// How that dissolve looks, and the look of the image while it's on screen, both
// come from "mismatch": how well the sound most recently chosen (live.soundCategory
// — not necessarily chosen on this exact round, since the two paths run independently,
// but almost always close in time) agrees with this label. It is published with the
// image, and again whenever a new sound changes it (see soundPath); the semantic
// screen eases to each new value (src/views/semantic/semantic-view.js). The image
// also carries the local label ranking, for the semantic screen's label boxes.
// counted: include the time in the session summary (not for typed sentences)
function showImage(label, text, round, since, counted, imageRound, language, previousChoice) {
  const choice = previousChoice ?? imageChooser?.next(label);
  if (!choice) return round.note(`no images for “${label}”`, "speech");
  live.mismatch = 1 - match(live.soundCategory, label);
  player?.setMismatch(live.mismatch);
  round.image({ ...choice, mismatch: live.mismatch });
  live.image = choice.image;
  // Before any audio result, show category associations from the match table.
  // These scores describe the image label's associations, not a CLAP ranking.
  const soundCandidates = live.soundCandidates ?? matchCategories
    .map((category) => ({ id: category, category, score: match(category, label), weight: 0, association: true }))
    .sort((a, b) => b.score - a.score);
  // For the semantic screen: the image, and the round's candidates for its HUD.
  // Each screen loads the image itself; the time counted here is until it is
  // announced (loading it takes the screen a few more milliseconds from the local server).
  const selectedWord = selectAssociationWord(text, label, language);
  imageAssociationRound = imageRound;
  publish("image", {
    imageRound,
    file: choice.image.file,
    id: choice.image.id,
    label,
    title: choice.image.title,
    mismatch: live.mismatch,
    soundCategory: live.soundCategory,
    text,
    analysis: {
      soundCandidates,
      labelCandidates: live.labelCandidates ?? [],
      chosenSoundId: live.soundId,
      chosenLabel: label,
      selectedWord,
    },
  });
  took("image", round, since, { counted });
  if (selectedWord) {
    void publishAssociation({ imageRound, text, selectedWord, label, language }, round);
  }
  return choice;
}

function selectAssociationWord(text, label, language) {
  const { slots, labels } = wordRing.state();
  const sentenceWords = new Set(splitWords(text, language).map(normalizeWord));
  const inSentence = slots.map((word) => word && sentenceWords.has(normalizeWord(word.text)) ? word : null);
  const slot = closestWordSlot(inSentence, labels.indexOf(label));
  if (slot >= 0) return { slot, text: slots[slot].text };
}

// The image arrives first. Keep a late keyword tied to the image and highlighted word from its round.
async function publishAssociation({ imageRound, text, selectedWord, label, language }, round) {
  const isCurrent = () =>
    imageAssociationRound === imageRound && wordRing.state().slots[selectedWord.slot]?.text === selectedWord.text;
  let term;
  if (llm && apiKey.get()) {
    try {
      term = await llm.askAssociation({ text, selectedWord: selectedWord.text, labelId: label, language });
    } catch (error) {
      if (isCurrent()) round.note(`LLM association unavailable: ${error.message} · using local association`, "speech");
    } finally {
      if (llm.usage.calls) debug.setLlmUsage(llm.usage, CONFIG.llm.model);
    }
  }
  if (!isCurrent()) return;

  if (!term) {
    const candidates = associationCandidates(label, text, selectedWord.text, language);
    if (!candidates.length) return;
    try {
      const result = await textModel.call("association", { text, selectedWord: selectedWord.text, candidates });
      if (candidates.includes(result.term)) term = result.term;
    } catch (error) {
      if (isCurrent()) round.note(`Local association ranking unavailable: ${error.message}`, "speech");
    }
    term ??= candidates[0];
  }
  if (isCurrent()) publish("association", { imageRound, term });
}

// The LLM line and key box in the debug panel
function showLlm() {
  debug.setLlm({
    on: Boolean(llm),
    model: CONFIG.llm.model,
    hasKey: Boolean(apiKey.get()),
    onKey(key) {
      apiKey.set(key);
      showLlm();
    },
    onForget() {
      apiKey.forget();
      showLlm();
    },
  });
}

// A real room is never perfectly silent. Two microphone rounds in a row of pure
// zeros means the browser is getting no signal from this device at all.
function checkForNoSignal(segment) {
  if (!capture?.microphone) return;
  silentRounds = segment.levelDb < NO_SIGNAL_DB ? silentRounds + 1 : 0;
  if (silentRounds === 2) {
    debug.setWarning(
      "No signal from this microphone (not even room noise). Check, in this order:\n" +
        "· the laptop's microphone mute key (often F4, F8 or F9, a crossed-out mic)\n" +
        "· Windows mute: Settings → System → Sound → Input → this microphone\n" +
        "· another microphone in the list above (not a Bluetooth headset)\n" +
        "· Settings → Privacy & security → Microphone allows apps",
    );
  } else if (silentRounds === 0) {
    debug.setWarning("");
  }
}

// When a recording finishes, fade the nature sound out and bring the start screen back.
function onEnd() {
  speech?.reset();
  speech = undefined;
  capture?.stop();
  capture = undefined;
  clearTimeout(speechMeaningTimer);
  speechMeaningTimer = undefined;
  pendingSpeechMeaning = undefined;
  draftWords = [];
  ++semRevision;
  applePicker.show(false);
  imageAssociationRound = undefined;
  latestMeaning++;
  publish("end"); // the screens clear the ring and let the voice's energy fall
  live.levelDb = -Infinity;
  debug.setLevel(-Infinity);
  player.stop();
  debug.setNowPlaying(undefined);
  idleHint.hidden = true;
  artworkHint.hidden = true;
  startButton.disabled = false;
  startScreen.hidden = false;
}

// Plays a segment back, to check what was captured.
function playSamples(samples, sampleRate) {
  const buffer = audioContext.createBuffer(1, samples.length, sampleRate);
  buffer.copyToChannel(samples, 0);
  const source = audioContext.createBufferSource();
  source.buffer = buffer;
  source.connect(audioContext.destination);
  source.start();
}

function explainStartError(error) {
  if (error.name === "NotAllowedError") {
    return "Microphone access was blocked. Allow it from the icon in the address bar, or choose a recording.";
  }
  if (error.name === "NotFoundError") return "No microphone was found. Choose a recording instead.";
  return `Could not start: ${error.message}`;
}
