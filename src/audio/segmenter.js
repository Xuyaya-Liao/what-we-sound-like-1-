// segmenter.js: cuts the incoming sound into rounds (capture.js feeds it batches).
//
// A round normally ends every roundSeconds (5 s). Since 2026-11-27 it can also end
// EARLY, as soon as the visitor pauses after saying something: someone says a short
// sentence and stops, and the round ends about half a second later instead of at
// the next 5-second mark. Both screens still change together: the round ends, then
// everything follows from it as before.
//
// A round ends early only when ALL of these are true (CONFIG.roundEnd):
//   · it is at least minSeconds long
//   · it holds at least speechSeconds of speech (see createVoiceGate, below)
//   · the last pauseSeconds were all quiet
//   · canCutEarly() says it may (main.js: CLAP is free, so the next round can't skip)
// Continuous speech or silence never meet these, and then rounds are 5 s as before.
//
// What a round hands over (onSegment):
//   samples: the round's own, new sound (2.5–5 s). It is what decides "quiet or voice".
//   soundWindow: the last roundSeconds of sound up to the cut, so CLAP always gets
//     5 s, as the library sounds and reference voices it is compared with had. After
//     a short round it reaches back into the round before.
//   endSample: where the round ends, counted in samples since the input started
//
// Pure JavaScript, no browser parts, so it can be tested outside the page.

// Loudness in decibels relative to full scale (dBFS): 0 is the loudest possible,
// -20 is normal speech close to a laptop mic, -60 and below is a quiet room.
export function levelDb(samples) {
  let sum = 0;
  for (let i = 0; i < samples.length; i++) sum += samples[i] * samples[i];
  const rms = Math.sqrt(sum / samples.length);
  return rms > 0 ? 20 * Math.log10(rms) : -Infinity;
}

// Is this batch speech, or the room? A fixed threshold (quietDb) fails in a noisy room
// (nature sounds leaking back from the speakers, a busy hall): if the room itself is
// louder than it, every batch counts as speech and no pause is ever found. So the gate
// also follows the room's own level, the "floor": it drops at once to any quieter
// batch, and creeps up slowly, riseDb per second, so a louder room is learnt within
// about 20 s while a voice (which always has quieter moments between words and
// breaths) can't pull it up to itself. Speech must be marginDb above the floor, and
// never below quietDb. In a quiet room this is just quietDb, as before.
export function createVoiceGate({ quietDb, sampleRate, marginDb = 10, riseDb = 1 }) {
  let floor = quietDb - marginDb;
  return {
    // db: one batch's loudness; length: its samples. Returns true for speech.
    update(db, length) {
      floor = Math.min(floor + (riseDb * length) / sampleRate, db);
      return db >= Math.max(quietDb, floor + marginDb);
    },
    get threshold() {
      return Math.max(quietDb, floor + marginDb);
    },
  };
}

// options:
//   sampleRate, roundSeconds, quietDb
//   early: { enabled, minSeconds, pauseSeconds, speechSeconds } (CONFIG.roundEnd)
//   canCutEarly(): true when a round may end early right now
//   onSegment(segment)
export function createSegmenter({ sampleRate, roundSeconds, quietDb, early = {}, canCutEarly = () => true, onSegment }) {
  const seconds = (s) => Math.round(s * sampleRate);
  const segmentLength = seconds(roundSeconds);
  const minLength = Math.min(segmentLength, seconds(early.minSeconds ?? roundSeconds));
  const pauseLength = seconds(early.pauseSeconds ?? 0.6);
  const speechLength = seconds(early.speechSeconds ?? 0.4);
  const wakeCutLength = seconds(0.2);
  const gate = createVoiceGate({ quietDb, sampleRate });

  let pending = []; // this round's batches so far
  let pendingLength = 0;
  let speech = 0; // samples of this round that were speech
  let silence = 0; // quiet samples at the very end, so far
  let speechCutRequested = false;
  let history = new Float32Array(0); // the last roundSeconds before this round
  let index = 0;
  let consumed = 0; // samples handed over in earlier rounds

  function joinPending() {
    const joined = new Float32Array(pendingLength);
    let at = 0;
    for (const batch of pending) {
      joined.set(batch, at);
      at += batch.length;
    }
    return joined;
  }

  // Ends the round with its first `length` samples; the rest starts the next one
  function emit(length, endedBy) {
    const joined = joinPending();
    const samples = joined.slice(0, length);
    pending = [joined.slice(length)];
    pendingLength = joined.length - length;
    speech = 0;
    speechCutRequested = false;

    // The last roundSeconds up to the cut: the end of the history, then this round
    const fromHistory = Math.min(history.length, Math.max(0, segmentLength - samples.length));
    const soundWindow = new Float32Array(fromHistory + Math.min(samples.length, segmentLength));
    soundWindow.set(history.subarray(history.length - fromHistory), 0);
    soundWindow.set(samples.subarray(samples.length - (soundWindow.length - fromHistory)), fromHistory);
    history = soundWindow;

    const db = levelDb(samples);
    onSegment?.({
      index: index++,
      startSec: consumed / sampleRate,
      seconds: samples.length / sampleRate,
      endSample: consumed + length,
      samples,
      soundWindow,
      sampleRate,
      levelDb: db,
      quiet: db < quietDb,
      endedBy, // "full", "pause", "speech" (resuming) or "end" (a recording)
    });
    consumed += length;
  }

  return {
    push(batch) {
      pending.push(batch);
      pendingLength += batch.length;
      if (gate.update(levelDb(batch), batch.length)) {
        speech += batch.length;
        silence = 0;
      } else {
        silence += batch.length;
      }

      while (pendingLength >= segmentLength) emit(segmentLength, "full");

      const wakeReady = speechCutRequested && pendingLength >= wakeCutLength;
      const pauseReady = pendingLength >= minLength && speech >= speechLength && silence >= pauseLength;
      if (early.enabled && (wakeReady || pauseReady) && canCutEarly()) {
        emit(pendingLength, wakeReady ? "speech" : "pause");
      }
    },

    // Enough new voice after the resting scene can close the first round early.
    requestSpeechCut() {
      speechCutRequested = true;
    },

    // The end of a recording: what's left, if it's at least 1 second long
    flush() {
      if (pendingLength >= sampleRate) emit(pendingLength, "end");
    },
  };
}
