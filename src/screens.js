// screens.js: sets up the screens of index.html (two-screen redesign).
// Used by both main.js (the engine) and replay-main.js (?replay=…).
//
// Since 2026-11-30 index.html shows BOTH screens, side by side in one window: the sound
// screen on the left, the semantic screen on the right, and the live input spectrum
// lying across the middle between them, joining their two circles (src/views/bridge.js).
// ?view=sound shows the sound screen alone, for the two-display set-up: the semantic
// screen is then semantic.html, in a second window on the second display; it hears the
// same messages through the bus.
//
// onPublish(type, data): called for everything published (main.js records it for replay)
// Returns { publish(type, data), soundView }.

import { CONFIG } from "./config.js";
import { createBus, createPublisher } from "./shared/bus.js";
import { createSpectrumBridge } from "./views/bridge.js";
import { createSoundView } from "./views/sound/sound-view.js";
import { createSemanticView } from "./views/semantic/semantic-view.js";

export function setupScreens({ onPublish } = {}) {
  const bus = createBus();
  // Before any screen exists, so a screen's very first "hello" is answered
  const publish = createPublisher(bus, { onPublish });

  const view = new URLSearchParams(location.search).get("view") ?? CONFIG.view;
  const screens = document.getElementById("screens");
  let bridge;
  if (view !== "sound") {
    document.body.classList.add("view-both");
    const semanticScreen = document.getElementById("semantic-screen");
    semanticScreen.hidden = false;
    createSemanticView(semanticScreen, bus, { pixelSeam: true });
    bridge = createSpectrumBridge(screens);
    bus.on("reset", () => bridge.reset());
    bus.on("end", () => bridge.reset());
  }
  const sound = createSoundView(document.getElementById("sound-screen"), bus);
  // The microphone's samples go to the spectrum across the middle too
  const soundView = {
    ...sound,
    pushAudio(samples, sampleRate) {
      sound.pushAudio(samples, sampleRate);
      bridge?.push(samples, sampleRate);
    },
  };
  return { publish, soundView };
}
