// speech-stream.js: Whisper listening continuously, so words reach the semantic
// screen while they are being said (2026-11-27).
//
// Before, Whisper heard each 5-second round once, after it ended: a sentence showed up
// on the ring about when the visitor was already saying the next one. Now:
//
//   · while someone speaks, Whisper hears the current sentence again and again, about
//     every stepSeconds, from where the sentence began (the "window") up to now
//   · a word is only put on the ring once two passes in a row agree on it ("local
//     agreement"): the last word of a pass is often cut off mid-word, or still
//     changing as more of the sentence is heard, so it waits for the next pass
//   · a pause (pauseSeconds of quiet) ends the sentence: one last pass over all of it,
//     every remaining word goes on, and the next sentence starts a fresh window. Whisper
//     hears whole sentences this way, not 5-second pieces cut at random, which also
//     makes it more accurate
//   · a sentence longer than maxWindowSeconds is cut, keeping its last keepSeconds to
//     hear again; the words heard twice that way are dropped (repeatedAtStart)
//
// The rounds (sound and image) don't wait for Whisper any more: at the end of a round,
// flush() makes sure everything said up to then has been through Whisper (waiting for
// at most one pass, flushWaitSeconds at most), and main.js takes the words.
//
// Whisper itself is passed in (transcribe), so this file has no browser parts and can
// be tested outside the page.

import { createVoiceGate, levelDb } from "../audio/segmenter.js";
import { normalizeWord, repeatedAtStart, splitWords } from "./words.js";

// After a cut, the new window starts a little before it, so its first passes hear the
// last few settled words again. Those are dropped: the longest run at the start that
// was already settled (two words at least), also when the very first word is a scrap
// of one cut in half by the window's start.
function dropRepeated(overlap, words) {
  let skip = 0;
  for (const offset of [0, 1]) {
    const run = repeatedAtStart(overlap, words.slice(offset));
    if (run && offset + run > skip) skip = offset + run;
  }
  return words.slice(skip);
}

// options:
//   sampleRate: of the batches pushed in
//   quietDb: CONFIG.quietBelowDb (the voice gate: see segmenter.js)
//   settings: CONFIG.speech.stream
//   transcribe(samples, onPartial) → Promise<{ text, language, ms }>: text "" when nothing real was said
//   onWords(words, language): words that have just been settled, in order
//   onPass(pass): after every pass, { text, language, ms, seconds, kind } (for the debug panel)
export function createSpeechStream({ sampleRate, quietDb, settings, transcribe, onWords, onPass, onDraft }) {
  const length = (seconds) => Math.round(seconds * sampleRate);
  const stepLength = length(settings.stepSeconds);
  const pauseLength = length(settings.pauseSeconds);
  const minSpeech = length(settings.minSpeechSeconds);
  const maxWindow = length(settings.maxWindowSeconds);
  const keepLength = length(settings.keepSeconds);
  const keepAudio = maxWindow + keepLength + length(2); // how far back the audio is kept

  let gate = createVoiceGate({ quietDb, sampleRate });
  let chunks = []; // { start, data, loud } — the recent audio, oldest first
  let total = 0; // samples pushed so far
  let windowStart = 0; // where the current sentence's window begins
  let lastLoudEnd = -Infinity; // the end of the last batch of speech
  let lastPassVoiceEnd = -Infinity;
  let lastPassEnd = 0; // the audio the last pass heard reaches up to here
  let running; // the pass under way (a promise), if any
  let flushing = false; // flush() is in charge: no ordinary passes meanwhile
  let flushes = Promise.resolve(); // flush() calls, one after another
  let generation = 0; // reset() makes the result of a pass still under way void

  // This window's words so far, as one string of normalized characters (spaces and
  // punctuation left out): what the last pass heard, and how much of it is settled
  let heardChars = "";
  let settledChars = 0;
  let latest; // the last pass: { words, chars, language }
  let settledWords = []; // this window's settled words (normalized), for the overlap below
  let overlap = []; // after a long sentence was cut: its last words, which the next passes hear again

  function speechBetween(from, to) {
    let sum = 0;
    for (const chunk of chunks) {
      if (chunk.loud) sum += Math.max(0, Math.min(to, chunk.start + chunk.data.length) - Math.max(from, chunk.start));
    }
    return sum;
  }

  function audioBetween(from, to) {
    const samples = new Float32Array(Math.max(0, to - from));
    for (const chunk of chunks) {
      const a = Math.max(from, chunk.start);
      const b = Math.min(to, chunk.start + chunk.data.length);
      if (b > a) samples.set(chunk.data.subarray(a - chunk.start, b - chunk.start), a - from);
    }
    return samples;
  }

  function newWindow(start, carryOver = []) {
    windowStart = start;
    heardChars = "";
    settledChars = 0;
    latest = undefined;
    settledWords = [];
    overlap = carryOver;
  }

  // A stalled decoder must not turn the live stream into playback of old audio.
  // Only catch up when the original window has already left the retained buffer.
  function catchUp() {
    if (windowStart >= total - keepAudio) return;
    const start = total - maxWindow;
    newWindow(start);
    lastPassEnd = start;
    lastPassVoiceEnd = start;
  }

  // Should a pass start now? kind: "step" (mid-sentence) or "final" (after a pause)
  function nextPass() {
    if (running || flushing) return;
    catchUp();
    if (speechBetween(windowStart, total) < minSpeech) {
      // Nothing said yet: keep the window from filling up with silence
      const earliestUseful = Math.min(total, lastLoudEnd) - length(0.5);
      if (!latest && total - lastLoudEnd > pauseLength) windowStart = Math.max(windowStart, total - length(0.5));
      else if (!latest) windowStart = Math.max(windowStart, earliestUseful - minSpeech);
      return;
    }
    const paused = total - lastLoudEnd >= pauseLength;
    if (paused) {
      if (lastLoudEnd > lastPassVoiceEnd || (latest && !latest.words.length)) {
        pass("final");
      } else if (latest) {
        commit(latest.words, latest.language, "all");
        newWindow(lastPassEnd);
      }
    } else if (lastLoudEnd > lastPassVoiceEnd && total - lastPassEnd >= stepLength) {
      pass("step");
    }
  }

  // Whisper hears the window up to now. "step": settle what two passes agree on.
  // "final" (a pause) and "flush" (the end of a round): settle everything.
  function pass(kind, through = total) {
    const start = windowStart;
    const end = Math.min(through, lastLoudEnd + length(0.20), start + maxWindow);
    const capped = end < lastLoudEnd;
    const ticket = generation;
    lastPassEnd = end;
    lastPassVoiceEnd = Math.min(lastLoudEnd, end);
    const samples = audioBetween(start, end);
    const seconds = (end - start) / sampleRate;
    running = (async () => {
      let heard;
      try {
        heard = await transcribe(samples, ({ text, language }) => {
          if (ticket !== generation || total - end > maxWindow || !onDraft || !text) return;
          onDraft(draftTail(wordsForWindow(text, language)), language, end);
        });
      } catch (error) {
        console.error(error);
        heard = { text: "", language: "", ms: 0 };
      }
      if (ticket !== generation) return; // reset() meanwhile
      if (total - end > maxWindow) {
        newWindow(total - maxWindow);
        return;
      }
      onPass?.({ ...heard, seconds, kind });
      // A round ending mid-sentence: the last word may be cut in half, so it waits for
      // the next window, which hears it again whole
      const final = !capped && (kind === "final" || (total - lastLoudEnd >= pauseLength && lastLoudEnd <= end));
      const cut = !final && end - start >= maxWindow;
      const mode = final ? "all" : cut || kind === "flush" ? "allButLast" : "agreed";
      if (!heard.text && latest?.words.length) {
        if (final || cut) commit(latest.words, latest.language, final ? "all" : "allButLast");
      } else {
        settle(heard, mode);
      }
      if (final) newWindow(end);
      else if (cut) newWindow(end - keepLength, settledWords.slice(-8));
    })().finally(() => {
      running = undefined;
      if (!flushing) nextPass();
    });
    return running;
  }

  // Compares this pass with the one before and settles words. mode: "agreed" (what the
  // two agree on), "all", or "allButLast"
  function settle({ text, language }, mode) {
    commit(wordsForWindow(text, language), language, mode);
  }

  function wordsForWindow(text, language) {
    const words = text ? splitWords(text, language) : [];
    return overlap.length ? dropRepeated(overlap, words) : words;
  }

  const letters = word => normalizeWord(word).replace(/[^\p{L}\p{N}]/gu, "");

  function draftTail(words, normalized = words.map(letters)) {
    let end = 0;
    return words.filter((_, index) => (end += normalized[index].length) > settledChars);
  }

  function commit(words, language, mode) {
    const normalized = words.map(letters);
    const chars = normalized.join("");

    let agreed = 0;
    if (mode === "all") agreed = chars.length;
    else if (mode === "allButLast") agreed = chars.length - (normalized.at(-1)?.length ?? 0);
    else while (agreed < chars.length && agreed < heardChars.length && chars[agreed] === heardChars[agreed]) agreed++;

    const settledNow = [];
    let at = 0;
    for (let i = 0; i < words.length; i++) {
      const from = at;
      const to = at + normalized[i].length;
      at = to;
      if (to <= settledChars) continue; // settled before
      if (to > agreed) break; // not agreed on (yet)
      // A word that grew at its start since the last pass ("很" became "很好"): only the new part
      const word = from < settledChars ? [...words[i]].slice(settledChars - from).join("") : words[i];
      if (word) settledNow.push(word);
      settledWords.push(normalized[i]);
      settledChars = to;
    }
    heardChars = chars;
    latest = { words, chars, language };
    if (settledNow.length) onWords?.(settledNow, language, lastPassEnd);
    onDraft?.(draftTail(words, normalized), language, lastPassEnd);
  }

  return {
    // Every batch of raw samples, as it arrives
    push(batch) {
      const loud = gate.update(levelDb(batch), batch.length);
      chunks.push({ start: total, data: batch, loud });
      total += batch.length;
      if (loud) lastLoudEnd = total;
      const oldest = total - keepAudio;
      while (chunks.length && chunks[0].start + chunks[0].data.length <= oldest) chunks.shift();
      nextPass();
      return loud;
    },

    // The end of a round: makes sure everything said up to now has been through
    // Whisper and settled, waiting at most maxWaitMs. Resolves with true when done, or
    // false when the time ran out with speech still being heard (it then settles later
    // and belongs to the next round).
    flush(maxWaitMs) {
      // Do not let a running pass move this round's boundary while we wait.
      // Words ending beyond that boundary would be deferred an entire round.
      const through = total;
      const voiceEnd = lastLoudEnd;
      const deadline = performance.now() + maxWaitMs;
      const ticket = generation;
      const done = flushes.then(async () => {
        if (ticket !== generation || performance.now() >= deadline) return false;
        flushing = true;
        async function inTime(promise) {
          let timer;
          try {
            return await Promise.race([
              promise.then(() => true),
              new Promise(resolve => {
                timer = setTimeout(() => resolve(false), Math.max(0, deadline - performance.now()));
              }),
            ]);
          } finally {
            clearTimeout(timer);
          }
        }
        try {
          if (running && !(await inTime(running))) return false;
          if (ticket !== generation || performance.now() >= deadline) return false;
          catchUp();
          if (voiceEnd > lastPassVoiceEnd && speechBetween(windowStart, through) >= minSpeech) {
            return await inTime(pass("flush", through));
          }
          if (latest && settledChars < heardChars.length) {
            // The last pass heard it all: settle the rest (but a word maybe cut in half
            // by the end of the round waits for the next window)
            commit(latest.words, latest.language, total - lastLoudEnd < pauseLength ? "allButLast" : "all");
            if (total - lastLoudEnd >= pauseLength) newWindow(lastPassEnd);
          }
          return true;
        } finally {
          flushing = false;
          nextPass();
        }
      });
      flushes = done.catch(() => {});
      return done;
    },

    get busy() {
      return Boolean(running);
    },

    // A new input (Begin): forget everything
    reset() {
      generation++;
      gate = createVoiceGate({ quietDb, sampleRate });
      chunks = [];
      total = 0;
      lastLoudEnd = -Infinity;
      lastPassEnd = 0;
      lastPassVoiceEnd = -Infinity;
      newWindow(0);
    },
  };
}
