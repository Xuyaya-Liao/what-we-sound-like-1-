// Run with node --test tools/check-stability.mjs. No model downloads or audio hardware.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { setImmediate as nextTurn } from "node:timers/promises";
import test from "node:test";
import vm from "node:vm";
import { CONFIG } from "../src/config.js";
import { createSpeechStream } from "../src/semantic/speech-stream.js";
import { createWorkerClient } from "../src/workers/worker-client.js";

for (const file of ["capture-worklet", "texture-worklet"]) {
  test(`${file} stops processing after its source is retired`, async () => {
    let Processor;
    const code = await readFile(new URL(`../src/audio/${file}.js`, import.meta.url), "utf8");
    vm.runInNewContext(code, {
      sampleRate: 48000,
      AudioWorkletProcessor: class {
        port = { close() {}, postMessage() {} };
      },
      registerProcessor(name, constructor) { Processor = constructor; },
    });
    const processor = new Processor();
    const block = [[new Float32Array(128)]];
    const render = () => processor.process(block, block, { mismatch: [0.5], wet: [0.35] });
    assert.equal(render(), true);
    processor.port.onmessage({ data: "stop" });
    assert.equal(render(), false);
  });
}

function speechStream(options) {
  const settings = CONFIG.speech.stream;
  return createSpeechStream({ sampleRate: 1000, settings, quietDb: settings.quietDb, ...options });
}

const batch = (level = 0.2) => new Float32Array(40).fill(level);

test("a slow Whisper pass cannot shift words into the next round", async () => {
  let finish;
  const delayed = new Promise(resolve => { finish = resolve; });
  const boundaries = [];
  const stream = speechStream({
    async transcribe() {
      await delayed;
      return { text: "the lake is calm", language: "en" };
    },
    onWords(words, language, end) { boundaries.push(end); },
  });
  for (let i = 0; i < 32; i++) stream.push(batch());
  const flushed = stream.flush(2500);
  await nextTurn();
  for (let i = 0; i < 11; i++) stream.push(batch());
  finish();
  assert.equal(await flushed, true);
  assert.deepEqual(boundaries, [1280]);
});

test("after a stall the next recognition pass reaches live audio", async () => {
  let finish;
  const delayed = new Promise(resolve => { finish = resolve; });
  const endings = [];
  const stream = speechStream({
    async transcribe(samples) {
      endings.push(samples.at(-1));
      await delayed;
      return { text: "fresh water", language: "en" };
    },
  });
  // Ten minutes of input, then a distinctive sound just before recovery.
  for (let i = 0; i < 15000; i++) stream.push(batch(i % 10 ? 0.2 : 0.001));
  for (let i = 0; i < 24; i++) stream.push(batch(0.5));
  finish();
  await nextTurn();
  assert.equal(endings[1], 0.5);
});

test("a timed-out worker restores its label table once for concurrent calls", async t => {
  const original = globalThis.Worker;
  t.after(() => {
    if (original) globalThis.Worker = original;
    else delete globalThis.Worker;
  });
  const initializations = [];
  globalThis.Worker = class {
    terminate() {}
    postMessage({ id, type, labels }) {
      if (type === "hang") return;
      if (type === "labels") initializations.push(labels);
      queueMicrotask(() => this.onmessage({ data: { id, result: type } }));
    }
  };
  const client = createWorkerClient("test", { timeoutMs: 25 });
  await client.initialize("labels", { labels: ["water"] });
  await assert.rejects(client.call("hang"), /timed out/);
  const results = await Promise.all([client.call("words"), client.call("label")]);
  assert.deepEqual(results, ["words", "label"]);
  assert.deepEqual(initializations, [["water"], ["water"]]);
  client.close();
});

