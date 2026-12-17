// semantic-view.js: the semantic screen, "what we say" (two-screen redesign).
//
// The image, drawn by a shader that mismatch distorts (step 10), and on top of it
// the ring of the visitor's words with the image labels linked to them
// (word-overlay.js, step 3 of DESIGN-two-screens.md). A new image spreads out from
// the chosen label's box.
//
// It never touches the microphone or the models. Everything arrives through the bus
// (src/shared/bus.js), so the same code runs in its own window (semantic.html, on the
// second display) or next to the sound screen in one window (index.html?view=both).
//
// The canvas is drawn by a shader: a small program that runs on the graphics card
// once for every pixel, every frame. It is in two files next to this one:
//   shaders/image.vert  places the rectangle that covers the screen (rarely needs changing)
//   shaders/image.frag  decides each pixel's colour: this is where the look is made
// This file gathers what the shader needs — the images, the time, the voice's
// energy, mismatch, and every setting under CONFIG.visuals — and hands it over as
// "uniforms", values that are the same for every pixel in one frame.
//
// p5 "instance mode": every p5 function is written p.something. WEBGL mode: the
// canvas is drawn by the graphics card.

import { CONFIG } from "../../config.js";
import { createMatchLookup } from "../../shared/match.js";
import { createWordOverlay } from "./word-overlay.js";

// Each image is shown a little bigger than the screen, so the slow zoom and the
// flow never pull an edge into view
const OVERSCAN = 1.04;
const SEAM_OVERLAP = 12; // CSS pixels available to the left of the photo panel
const SEAM_ROWS = [
  [26, 0], [8, -4], [13, -8], [8, 3], [21, 0], [9, 7], [12, -4],
  [29, 0], [7, 4], [16, -9], [8, -12], [18, -4], [10, 4], [26, 0],
  [12, 8], [8, 3], [16, -5], [10, 0], [12, -6], [8, 4],
];

// Two points per row form pixel steps, with longer flat stretches between clusters.
function seamClip(height, overlap) {
  const points = ["100% 100%", "100% 0"];
  for (let top = 0, row = 0; top < height; row++) {
    const [rowHeight, offset] = SEAM_ROWS[row % SEAM_ROWS.length];
    const bottom = Math.min(height, top + rowHeight);
    const x = Math.round(overlap + (offset * overlap) / SEAM_OVERLAP);
    points.push(`${x}px ${top}px`, `${x}px ${bottom}px`);
    top = bottom;
  }
  return `polygon(${points.join(", ")})`;
}

// container: the element to draw in. bus: see src/shared/bus.js.
// onFirstMessage: called once, when the engine is first heard from (to hide "waiting…")
export function createSemanticView(container, bus, { onFirstMessage, pixelSeam = false } = {}) {
  const overlay = createWordOverlay(container); // words and labels: a 2D layer drawn over the shader

  // What the engine has told us, read every frame by the sketch
  const state = {
    levelDb: -Infinity,
    mismatch: 0.25, // where mismatch is heading: the latest value from the engine
  };
  let showPicture = () => {}; // set inside the sketch, which owns the images
  let showDark = () => {}; // likewise: dissolve the image away to the dark background
  let origin = [0.5, 0.5]; // where the next image spreads out from (0–1, 0–1, top-left = 0, 0)

  let heard = false;
  const listen = (type, handler) =>
    bus.on(type, (data) => {
      if (!heard) {
        heard = true;
        onFirstMessage?.();
      }
      handler(data);
    });

  listen("matchTable", (table) => overlay.setMatch(createMatchLookup(table)));
  listen("level", ({ db }) => (state.levelDb = db ?? -Infinity));
  listen("sound", ({ chosen }) => overlay.setSoundCategory(chosen?.category));
  listen("mismatch", ({ value }) => (state.mismatch = value));
  listen("words", (words) => overlay.setWords(words));
  let shownImageRound;
  const associations = new Map();
  function applyAssociation(association) {
    if (association.imageRound === shownImageRound) overlay.setAssociation(association);
    else {
      associations.set(association.imageRound, association);
      if (associations.size > 4) associations.delete(associations.keys().next().value);
    }
  }
  function applyImage(image, picture) {
    state.mismatch = image.mismatch;
    if (image.soundCategory) overlay.setSoundCategory(image.soundCategory);
    const from = overlay.addRound(image.analysis, picture.canvas, image.imageRound);
    origin = [from.x, from.y];
    shownImageRound = image.imageRound;
    const association = associations.get(shownImageRound);
    if (association) {
      overlay.setAssociation(association);
      associations.delete(shownImageRound);
    }
  }
  listen("association", applyAssociation);
  listen("image", (image) => showPicture(image));
  listen("reset", () => {overlay.reset();showDark(true);});
  listen("semanticDark", () => {
    overlay.clear();
    origin = [0.5, 0.5];
    state.mismatch = 0;
    showDark();
  });
  // No words for a while: back to the dark screen (the image dissolves from the
  // centre into the dark background; the words and labels go)
  listen("dark", () => {
    overlay.clear();
    origin = [0.5, 0.5];
    state.mismatch = 0; // a calm dark, not a glitching one
    showDark();
  });
  listen("end", () => {state.levelDb=-Infinity;overlay.reset();showDark(true);});
  // A screen opened late: the engine's latest state, so it doesn't stay empty until
  // the next round (see bus.js). Only the snapshot answering THIS screen's hello:
  // a screen already running must not re-show its image.
  const id = Math.random().toString(36).slice(2);
  listen("snapshot", ({ to, matchTable, sound, words, image, mismatch, association }) => {
    if (to !== id) return;
    if (matchTable) overlay.setMatch(createMatchLookup(matchTable));
    if (sound) overlay.setSoundCategory(sound.chosen?.category);
    if (words) overlay.setWords(words);
    if (image) {
      if (association) applyAssociation(association);
      // A later sound may have changed how well this image fits.
      showPicture(Number.isFinite(mismatch?.value) && mismatch.label === image.label
        ? { ...image, mismatch: mismatch.value }
        : image);
    }
  });

  const sketch = (p) => {
    let imageShader; // the shader program, once loaded
    let energy = 0; // 0 = silent, 1 = loud; smoothed from state.levelDb
    let shownMismatch = state.mismatch; // eased towards state.mismatch, every frame
    let lastFrame = 0;
    let current; // the image dissolving in, or already shown: { picture, since }
    let previous; // the image it is dissolving over
    let transitionSince = 0;
    let spreadFrom = [0.5, 0.5]; // the origin of the spread now under way
    let pictureRequest;
    let nextImage;
    let shownFile;
    let blank; // a 1×1 stand-in for an empty image slot (see setPicture)
    let overlap = 0;
    let photoCanvas;

    function photoWidth() {
      const width = Math.max(1, container.clientWidth);
      overlap = pixelSeam ? Math.min(SEAM_OVERLAP, Math.round(width * 0.035)) : 0;
      return width + overlap;
    }

    function positionPhoto() {
      if (!pixelSeam) return;
      photoCanvas.style.left = `${-overlap}px`;
      photoCanvas.style.clipPath = seamClip(p.height, overlap);
    }

    // The current image dissolves into the dark background, the same way a new image
    // arrives (the shader draws its dark drift where there is no image)
    showDark = (immediate=false) => {
      nextImage = undefined;
      pictureRequest?.abort();
      pictureRequest = undefined;
      shownImageRound = undefined;
      shownFile = undefined;
      associations.clear();
      if(immediate){
        if(previous)forgetTexture(previous.picture);
        if(current)forgetTexture(current.picture);
        previous=current=undefined;return;
      }
      if (!current) return; // already dark
      if (previous) forgetTexture(previous.picture);
      previous = current;
      current = undefined;
      transitionSince = p.millis();
      spreadFrom = origin;
    };

    showPicture = (image) => {
      nextImage = image;
      if (!pictureRequest) void loadNextPicture();
    };

    async function loadNextPicture(retry = true) {
      const image = nextImage;
      nextImage = undefined;
      if (current && image.file === shownFile) {
        applyImage(image, current.picture);
        return;
      }
      const request = new AbortController();
      pictureRequest = request;
      let timeout;
      try {
        const picture = await Promise.race([
          loadPhoto(image.file, request.signal),
          new Promise((_, reject) => {
            timeout = setTimeout(() => reject(Error("Image loading timed out")), 3500);
          }),
        ]);
        if (pictureRequest !== request) return;
        shrink(picture);
        applyImage(image, picture);
        shownFile = image.file;

        // Finish one download before taking the latest queued picture. Otherwise
        // a quick series of transcripts can abort every download before it renders.
        if (current) {
          if (previous) forgetTexture(previous.picture);
          previous = current;
        }
        current = { picture, since: p.millis() };
        transitionSince = p.millis();
        spreadFrom = origin;
      } catch (error) {
        if (request.signal.aborted) return;
        if (retry && !nextImage) nextImage = image;
        else console.error(`Could not load ${image.file}:`, error);
      } finally {
        clearTimeout(timeout);
        request.abort();
        if (pictureRequest === request) {
          pictureRequest = undefined;
          if (nextImage) void loadNextPicture(nextImage !== image);
        }
      }
    }

    async function loadPhoto(file, signal) {
      if (typeof createImageBitmap !== "function") return p.loadImage(file);
      const response = await fetch(file, { signal });
      if (!response.ok) throw Error(`HTTP ${response.status}`);
      let bitmap;
      try {
        bitmap = await createImageBitmap(await response.blob());
        if (signal.aborted) return;
        const scale = Math.min(1, CONFIG.visuals.maxImageSide / Math.max(bitmap.width, bitmap.height));
        const picture = p.createImage(Math.max(1, Math.round(bitmap.width * scale)), Math.max(1, Math.round(bitmap.height * scale)));
        picture.drawingContext.drawImage(bitmap, 0, 0, picture.width, picture.height);
        return picture;
      } catch (error) {
        if (signal.aborted) throw error;
        return p.loadImage(file);
      } finally {
        bitmap?.close();
      }
    }

    // Context loss invalidates all GPU handles. Keep the decoded pictures and
    // transition state, rebuilding only the renderer and shader.
    async function createSurface() {
      imageShader = undefined;
      const renderer = p.createCanvas(photoWidth(), container.clientHeight, p.WEBGL);
      const canvas = renderer.canvas;
      photoCanvas = canvas;
      canvas.addEventListener("webglcontextlost", event => {
        event.preventDefault();
        if (canvas !== photoCanvas) return;
        imageShader = undefined;
        setTimeout(recoverSurface, 250);
      }, { once: true });
      if (pixelSeam) photoCanvas.classList.add("seam-photo");
      positionPhoto();
      p.pixelDensity(CONFIG.visuals.pixelDensity);
      p.noStroke();
      const shader = await p.loadShader(
        new URL("./shaders/image.vert", import.meta.url).href,
        new URL("./shaders/image.frag", import.meta.url).href,
      );
      if (canvas === photoCanvas) imageShader = shader;
    }

    async function recoverSurface() {
      try {
        await createSurface();
        p.loop();
      } catch (error) {
        console.warn("Photo renderer recovery failed; retrying.", error);
        setTimeout(recoverSurface, 3000);
      }
    }

    p.setup = async () => {
      await createSurface();
      // Follow the container's size (the whole window, or half of it with ?view=both)
      new ResizeObserver(() => {
        p.resizeCanvas(photoWidth(), container.clientHeight, true);
        positionPhoto();
        overlay.resize();
      }).observe(container);
    };

    p.draw = () => {
      if (!imageShader) {
        overlay.draw(performance.now());
        return;
      }
      const settings = CONFIG.visuals;
      const now = p.millis();
      const seconds = Math.min(0.1, (now - lastFrame) / 1000); // since the last frame
      lastFrame = now;

      // Loudness → energy: rises quickly (attack), falls back slowly (release)
      const target = p.constrain(p.map(state.levelDb, settings.quietDb, settings.loudDb, 0, 1), 0, 1);
      energy += (target - energy) * (target > energy ? settings.attack : settings.release);

      // Mismatch glides to its new value instead of jumping: when a new image
      // arrives, and also when a new sound changes how well the current image fits.
      // Measured in seconds, not frames, so it looks the same at any frame rate.
      shownMismatch += (state.mismatch - shownMismatch) * (1 - Math.exp(-seconds / settings.mismatchEaseSeconds));

      const transitionMs = settings.transitionSeconds * 1000;
      const transition = Math.min(1, (now - transitionSince) / transitionMs);

      // How "busy" things should be right now: 1 while the dissolve is actually
      // under way, easing down to a calmer resting level over settleSeconds once
      // it finishes, so each image gets a proper, readable moment before the next
      // change (see the shader's "settled"/uActivity comments).
      const settleT = Math.min(1, Math.max(0, now - transitionSince - transitionMs) / (settings.settleSeconds * 1000));
      const activity = 1 - settleT * (1 - settings.restActivity);

      if (transition >= 1 && previous) {
        forgetTexture(previous.picture);
        previous = undefined;
      }
      if (!current && !previous) {
        // Let the CSS scanlines show once the last photo has fully dissolved.
        p.clear();
        overlay.draw(performance.now());
        return;
      }
      p.shader(imageShader);
      const set = (name, value) => imageShader.setUniform(name, value);
      set("uResolution", [p.width - overlap, p.height]);
      set("uSeamOverlap", overlap);
      set("uTime", (now / 1000) % 1000); // seconds; wrapped so the numbers stay precise
      set("uEnergy", energy);
      set("uTransition", transition);
      set("uActivity", activity);
      set("uMismatch", shownMismatch);
      set("uOrigin", spreadFrom); // where the new image spreads out from
      set("uSpreadRoughness", CONFIG.semanticScreen.spreadRoughness);
      setPicture("Current", current, now);
      setPicture("Previous", previous, now);

      // The settings, straight from config.js
      set("uWarpAmount", settings.warpAmount);
      set("uAberrationAmount", settings.aberrationAmount);
      set("uInvertAmount", settings.invertAmount);
      set("uSaturateAmount", settings.saturateAmount);
      set("uGlitchAmount", settings.glitchAmount);
      set("uJitterAmount", settings.jitterAmount);
      set("uScanlineAmount", settings.scanlineAmount);
      set("uGridFine", settings.gridFine);
      set("uGridCoarse", settings.gridCoarse);
      set("uDissolveGrid", settings.dissolveGrid);
      set("uOutlineAmount", settings.outlineAmount);
      set("uOutlineOffset", settings.outlineOffset);
      set("uOutlineThreshold", settings.outlineThreshold);
      set("uEnergyJitter", settings.energyJitter);
      set("uEnergyGlow", settings.energyGlow);
      set("uVignette", settings.vignette);
      set("uGrain", settings.grain);

      // One rectangle the size of the canvas; the shader colours every pixel of it
      p.plane(p.width, p.height);

      overlay.draw(performance.now());
    };

    // uCurrent / uPrevious: the image itself, its size, how far it has zoomed in,
    // and whether there is one at all (before the first image, there isn't).
    // With no image, the slot gets a blank 1×1 stand-in: left alone, it would still
    // point at the image last drawn there, which forgetTexture may have freed since,
    // and p5 then fails on every frame. (Bug fixed 2026-11-23: after the dark screen,
    // the next image never appeared until the page was reloaded.)
    function setPicture(name, shown, now) {
      imageShader.setUniform(`uHas${name}`, shown ? 1 : 0);
      if (!shown) {
        blank ??= p.createImage(1, 1);
        imageShader.setUniform(`u${name}`, blank);
        return;
      }
      const { picture, since } = shown;
      const settings = CONFIG.visuals;
      const age = Math.min(1, (now - since) / (settings.zoomSeconds * 1000));
      imageShader.setUniform(`u${name}`, picture);
      imageShader.setUniform(`u${name}Size`, [picture.width, picture.height]);
      imageShader.setUniform(`u${name}Zoom`, OVERSCAN + settings.zoomPerImage * age);
    }

    function shrink(picture) {
      const maxSide = CONFIG.visuals.maxImageSide;
      if (Math.max(picture.width, picture.height) <= maxSide) return;
      // resize(width, 0): 0 means "keep the proportions"
      if (picture.width >= picture.height) picture.resize(maxSide, 0);
      else picture.resize(0, maxSide);
    }

    // p5 copies every image it draws into graphics memory and keeps it there, in
    // case it is drawn again. The piece draws from a library of up to ~180
    // images over a whole visit, so without this it would only grow. An image is
    // freed the moment it is no longer one of the (at most) two being drawn —
    // see showPicture, above, which calls this with no "await" before reassigning
    // the variable that pointed to it, so no draw() frame ever sees a texture
    // that was removed out from under it. (This uses p5's internal
    // _renderer.textures, the same way p5 frees its own text textures.)
    function forgetTexture(picture) {
      const textures = p._renderer?.textures;
      const texture = textures?.get(picture);
      if (!texture) return;
      texture.remove();
      textures.delete(picture);
    }
  };

  // window.p5 comes from p5.min.js, which the page loads with a <script> tag
  new window.p5(sketch, container);

  // Ask the engine for its latest state, in case it is already running
  bus.publish("hello", { id });
}
