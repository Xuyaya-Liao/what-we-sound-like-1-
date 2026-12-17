// worker-client.js: makes talking to a Web Worker feel like calling a function.
//
// What is a Web Worker?
// A page normally does everything on one "main thread": drawing p5, reacting to
// clicks, and running our code. Running a model takes a few hundred milliseconds,
// and during that time the main thread can do nothing else, so the visuals would
// freeze. A Web Worker is a second JS program running alongside, on its own thread.
// The model runs there; the page keeps drawing smoothly.
//
// The catch: the two sides can't touch each other's variables. They only exchange
// messages (postMessage / onmessage). This file hides that behind a promise:
//
//     const clap = createWorkerClient(new URL("./sound-worker.js", import.meta.url));
//     const { vector } = await clap.call("embed", { samples });
//
// Each call gets a number (id); the worker sends the id back with its answer,
// so the right "await" receives the right answer.

export function createWorkerClient(url, { onProgress, onRecovered, timeoutMs = 12000 } = {}) {
  const waiting = new Map();
  let nextId = 0;
  let worker;
  let initialization;
  let ready;
  let closed = false;

  function retire(instance, error) {
    if (instance !== worker) return;
    worker = undefined;
    ready = undefined;
    instance.terminate();
    for (const call of waiting.values()) {
      clearTimeout(call.timer);
      call.reject(error);
    }
    waiting.clear();
  }

  function start() {
    if (closed) throw Error("The worker was closed");
    const instance = new Worker(url, { type: "module" });
    worker = instance;
    instance.onmessage = ({ data }) => {
      if (instance !== worker) return;
      if (data.type === "progress") {
        onProgress?.(data);
        return;
      }
      const call = waiting.get(data.id);
      if (!call) return;
      if (data.type === "partial") {
        call.onPartial?.(data.result);
        return;
      }
      if (data.error) {
        // A failed inference can leave the GPU session unusable.
        retire(instance, Error(data.error));
        return;
      }
      waiting.delete(data.id);
      clearTimeout(call.timer);
      call.resolve(data.result);
    };
    instance.onerror = event => retire(instance, Error(event.message || "The worker crashed"));
    instance.onmessageerror = () => retire(instance, Error("Could not read model response"));
    return instance;
  }

  function send(instance, type, payload, { onPartial, transfer = [] } = {}, limit = timeoutMs) {
    const id = nextId++;
    return new Promise((resolve, reject) => {
      const timer = limit && setTimeout(() => {
        retire(instance, Error(`${type} timed out after ${limit} ms`));
      }, limit);
      waiting.set(id, { resolve, reject, onPartial, timer });
      try {
        instance.postMessage({ id, type, ...payload }, transfer);
      } catch (error) {
        clearTimeout(timer);
        waiting.delete(id);
        reject(error);
      }
    });
  }

  return {
    close() {
      closed = true;
      if (worker) retire(worker, Error("The worker was closed"));
    },
    // The first download can be large. Restarts use the browser cache and share
    // one initialization, including the text model's label and category tables.
    initialize(type, payload = {}) {
      initialization = { type, payload };
      ready = send(start(), type, payload, {}, 0);
      return ready;
    },
    async call(type, payload = {}, options) {
      if (!worker) {
        const instance = start();
        if (initialization) {
          ready = send(instance, initialization.type, initialization.payload, {}, 30000);
          ready.then(result => onRecovered?.(result), () => {});
        }
      }
      const instance = worker;
      if (ready) await ready;
      if (worker !== instance) throw Error("Worker restarted during initialization");
      return send(instance, type, payload, options);
    },
  };
}
