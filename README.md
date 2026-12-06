# What We Sound Like, What We Say

The same spoken words, understood by a machine in two ways:

- **How we say it**: CLAP listens to the sound itself, finds the most similar nature recording, and plays it.
- **What we say**: Whisper turns the speech into text, an LLM picks one label from a label list, and an image with that label is shown.

The site processes one round every 5 seconds and updates in real time.

## How to run it

For security, browsers do not let a page opened by double-clicking (a `file://` address) load modules. Open it through a local server instead, using either option:

- **VS Code Live Server** (recommended, the way the earlier demo ran): open the `what-we-sound-like` folder in VS Code, right-click `index.html`, choose **Open with Live Server**.
- **Python**: open a terminal in this folder, run `python -m http.server 5510`, then open <http://localhost:5510> in the browser.

Use Chrome or Edge. Headphones are recommended, so the microphone doesn't pick up the
nature sounds the piece plays.

### Planned music input

The artwork will open a custom music picker in a second tab. The picker will offer a
limited search and playback interface using a catalogue that permits the intended
use. The visitor returns to the artwork while the music keeps playing, clicks to
connect the music tab, and confirms sharing tab audio in the browser. The artwork
will feed that audio into its live input, with CLAP processing the music even when
Whisper has no usable lyrics. If the catalogue permits direct access and analysis,
an in-page picker could skip the browser sharing step.

When music input is available, update the idle hint to “请正对麦克风说话或播放音乐以触发反馈”
and “Speak directly into the microphone or play music to trigger a response.”

### Two screens (since 2026-11-20)

The piece is shown on two displays (design: `DESIGN-two-screens.md`):

- **The sound screen**, `index.html` ("how we say it"). This page is also the engine: it
  listens, runs the models and plays the nature sounds. Click Begin here.
- **The semantic screen**, `semantic.html` ("what we say"): the image and its HUD. It runs
  no models and opens no microphone; it follows the sound screen by itself.

For the exhibition: open <http://localhost:5510/>, click "Open the semantic screen" on the
start screen (or open <http://localhost:5510/semantic.html> yourself), drag each window to
its display and press F11 in each. Both must be windows of the **same browser**: they talk
through a BroadcastChannel (`src/shared/bus.js`), which only links pages of one browser.
The semantic screen can be opened, closed or reloaded at any time; it shows
"Waiting for the sound screen…" until it hears from it, and picks up the current image
straight away.

For development, or with only one display: <http://localhost:5510/?view=both> shows both
screens side by side in one window. It combines with everything below (`?view=both&input=…`).

### One window (since 2026-11-30)

All HUD box borders, on both screens, are drawn at `hud.boxOpacity` (0.5), the gold one at
`hud.chosenBoxOpacity` (0.75), turned down on 2026-11-30; the text inside keeps its own
opacity (`drawBox`, `borderOpacity` in `src/views/hud-kit.js`).

`index.html` now shows **both screens in one window** by default (`CONFIG.view: "both"`):
the sound screen on the left, the semantic screen on the right, with no line between them.
`?view=sound` brings back the sound screen alone, for two displays with `semantic.html`
(above).

Across the middle lies **the live input spectrum** (`src/views/bridge.js`, settings
`bridge`), from the edge of the sound screen's vector ring to the edge of the semantic
screen's ring of words, so the two circles are joined by the voice itself. It is one
continuous strip, the lowest bands at the left end and the highest at the right; each band
is a short vertical stroke above and below the line, as long as that band is loud right
now. It fades out from the middle towards both ends (`fadePower`), so it melts into the
two circles. It moves only on the engine's page while there is input; a replay has no raw
samples, so it stays empty there.

The two dark backgrounds measure the same (fixed 2026-11-30): until then the semantic
screen's dark was lifted to a grey at the start of a visit, because the shader's colour
inversion followed mismatch (0.25 before the first image) even where there was no image,
and its scanlines were 1 px where the sound screen's CSS ones fade over a second pixel.

### The semantic screen (step 3, 2026-11-20)

The step-10 image and shader stay underneath (mismatch still distorts the image). On top,
replacing the old embedding HUD (code: `src/views/semantic/word-overlay.js`, settings:
`semanticScreen` in `src/config.js`):

- **A ring of words** in the centre: what the visitor said, one word per ray, 24 slots,
  each word written along its ray, reading outwards (turned round on the left half so it
  is never upside down).
  New words replace the oldest in turn, one after another, like a hand sweeping round.
  Whisper hears every sentence twice (the 10-second window), so the words already heard in
  the last round are left out (`src/semantic/words.js`). Words are split with the
  browser's `Intl.Segmenter`, which handles Chinese too.
- **Each word's weight** is its similarity to the label chosen this round (the local text
  model compares every new word with every label in one batch, the worker's `words`
  call). The ray is as long as the weight; the heaviest word is boxed in gold. Other words
  may get a white box as visible as their weight: none below `wordBoxFrom`, then faint for
  most, up to `wordBoxMax`; each round a random `wordBoxSkip` share of the words get none,
  and the rest each a different faintness, so the boxes change from round to round. The
  words' letters are drawn 15% wider and 15% flatter than the font.
  With the LLM on, the label is the LLM's but the weights are still the local model's: they
  show which word is closest to that label, not why the LLM chose it.
- **Label boxes** around the ring: the chosen one, plus 9 others (5 from the top of the
  local ranking, 4 at random), spread evenly round the screen without overlapping; the
  chosen one sits straight out from its word. Each links to the word on the ring most
  similar to it, meeting the word at its outer end; the chosen label links to the boxed
  word, in gold. The others are white → red by how badly that label fits the sound playing
  now.
- **Only expected languages count** (`semanticScreen.ringLanguages`, default Chinese and
  English). In noise Whisper often "hears" Korean, Japanese, Arabic… that nobody said,
  which looked like garbled text on the ring. Those rounds count as having no words (see
  "No words, no picture"; the debug panel notes why). Add a language code there if
  visitors will speak it.
- **Fixed 2026-11-21**: on a scaled screen (e.g. Windows at 150%) the whole overlay sat
  off-centre: its canvas was shown at its pixel size instead of the screen's size. Stray
  characters ("�", left when Whisper's text ends halfway through a Chinese character, and
  invisible control characters) are now removed (`src/semantic/transcript.js`, `words.js`).
- **The chosen label's box shows the chosen image** (2026-11-24): a small thumbnail below
  its text, cropped to the middle of the picture to fill the box (not squashed). The box is
  at least `chosenBoxWidth` × `chosenBoxHeight`; opacity `thumbnailOpacity`.
- **The new image spreads out from the chosen label's box** (`uOrigin` in the shader),
  with a ragged edge on the dissolve grid, more ragged the higher the mismatch.

### The sound screen (step 2, 2026-11-20)

On black, from the centre out (code: `src/views/sound/`, settings: `soundScreen` in
`src/config.js`):

- **The live input spectrum**: a small ring at the very centre until 2026-11-30
  (`soundScreen.showSpectrum`, now false). In the one-window layout it lies **across the
  middle of the window** instead, joining the two screens (see "One window", above).
- **The CLAP vector ring**: the exact 512 numbers the sound choice compared with the
  library this round (centered: how this voice differs from an average voice). One faint
  ray per dimension, pointing out where the voice is higher than usual on it, in where it
  is lower; the bright outline is the same shape smoothed, so its broad bulges can be read.
  A new round's shape is reached slowly, easing over 4.5 s (`morphSeconds`) of the 5-s
  round, so the ring is almost always on its way from one voice's shape to the next; it
  glows a little while it changes. A slow undulation, a few broad waves travelling round
  the ring (`driftAmount`, `driftSeconds`), keeps it moving even in silence; it is
  decoration on top of the real shape (set `driftAmount: 0` to see the vector alone). The
  last two rounds' shapes stay behind as faint outlines, so a change of voice shows as the
  shape moving. Each ray's brightness breathes on its own cycle (1.8–5.5 s), out of step with its
  neighbours, so the ring shimmers between rounds. Its size never follows the voice's
  loudness (it did at first; that read as jittery, 2026-11-21).
- **The candidate sounds**, as HUD boxes: the 15 the sound choice ranked. **Direction** =
  the sound's category (each category has a fixed slice of the circle), **distance** =
  similarity (the round's best sits right by the ring, its worst farthest out), **size** =
  the chance of being drawn. Every box has a line to the centre, invisible at the centre.
  The sound actually drawn, the one now playing, is **gold**, with its score and chance
  under it, and its box shows that sound live: its waveform across the middle over its
  spectrum as mirrored bars (an AnalyserNode on that one sound, after its fades, in
  `src/audio/player.js`). In a replay no sound plays, so the box shows a flat line. Every
  other box and line is white → red by how badly its category fits the image on the
  semantic screen right now.
- **Under every box, faint, that sound's own CLAP vector** as a ring round it
  (2026-11-30; `boxRing`, `alpha` 0.7 for the others; the chosen one's ring is as clear as
  its box, `chosenAlpha` 1): drawn exactly like the voice's ring (same dimension order, same
  scale, both centered), but still, since a library sound's vector never changes (only its
  rays breathe). White → red like its box, gold for the chosen one, growing out of its bare
  circle as the box appears (`ringGrowSeconds`). The vectors come from
  `data/sound-vectors.json`, which the sound screen reads itself, so older replays show
  them too. The small ones draw every third ray, to keep 15 rings cheap to draw. (For a few
  hours on 2026-11-30 the boxes were replaced by these rings altogether; that version is
  kept in the `what-we-sound-like(2)` folder.)
- **The chosen sound's shape under the voice's ring**: a stationary dashed gold outline
  (`compareOutline`, 0.60) that updates when the chosen sound changes. Where the white
  and the gold outlines bulge together, the voice and
  the sound agree. The similarity is over all 512 dimensions, so the two shapes are alike
  only in their broad bulges, never ray by ray.

**Why the dimensions are reordered.** CLAP's 512 numbers come in no particular order;
drawn as given, every voice looked like the same random fuzz. `npm run build:ring`
(`tools/build-ring-order.mjs`, part of `npm run build`, takes under a second) measures on
the library which dimensions rise and fall together and puts those side by side, and how
much each one usually varies, so each ray is "how unusual", not raw size. It writes
`data/vector-ring.json`. Checked 2026-11-20: neighbouring rays' average correlation went
from 0.01 to 0.52, and the library's shapes became about 30% smoother. Even so the raw rays
looked noisy on real voices, which is why the bright outline is smoothed (`smoothRays`).
Re-run it whenever `build:vectors` is re-run.

### No words, no picture (2026-11-21)

A round counts as having words only if Whisper recognised real text in an expected
language (`semanticScreen.ringLanguages`; see "The semantic screen"). Otherwise (a quiet
round, nothing recognised, a hallucination, an unexpected language) no nature sound
plays and no image is chosen; what is showing stays (the last sound fades out on its
own). After `darkAfterSilentRounds` such rounds in a row (2, about 10 s) the sounds fade out and both screens go back to dark: the sound screen's boxes
fade and its vector ring shrinks back into its bare circle; the semantic screen's image
dissolves into its dark background and its words and labels go. The next words bring
everything back. (Bus message `dark`; a screen opened meanwhile also starts dark.)
**Fixed 2026-11-23**: after the dark screen, the semantic screen's next image never
appeared until the page was reloaded. The empty image slot still pointed at an image whose
graphics memory had been freed, and p5 failed on every frame; an empty slot now gets a
blank 1×1 stand-in (`setPicture` in `src/views/semantic/semantic-view.js`).

To make this possible, the sound is now chosen and played only once Whisper has said
whether there were words: CLAP still runs straight away, but the sound starts about 1–3 s
later than before (Whisper's time). A round without words also no longer counts for the
sound choice (resting, freshness, the drifting average voice). Typed sentences always
count as words.

### Whisper listens continuously (2026-11-27)

Until now Whisper heard each 5-second round once, after it ended (plus an "early look"
halfway through, 2026-11-21): a sentence reached the semantic screen's ring about when
the visitor was already saying the next one. Now Whisper listens **continuously**
(`src/semantic/speech-stream.js`, settings `speech.stream`):

- While someone speaks, Whisper hears the current sentence again about every second
  (`stepSeconds`), from where it began (the "window") up to now.
- A word goes onto the ring as soon as **two passes in a row agree on it** ("local
  agreement"). The last word of a pass is often cut off mid-word or still changing, so it
  waits for the next pass. Words therefore appear while they are being said, about 1–2 s
  behind the voice on the graphics card.
- A **pause** (`pauseSeconds`, 0.5 s) ends the sentence: if the last pass had not heard all of
  it, one more pass; every remaining word goes on; the next sentence starts a fresh window.
  Whisper hears whole sentences this way, not 5-second pieces cut at random, which also
  makes it more accurate.
- A sentence longer than `maxWindowSeconds` (12 s) is cut, keeping its last `keepSeconds`
  to hear again; words heard twice that way are dropped (`dropRepeated`, built on
  `repeatedAtStart` in `src/semantic/words.js`), also when the first is a scrap of a word.
- **The rounds no longer wait for Whisper.** At the end of a round, `flush()` makes sure
  everything said up to then has been through Whisper (at most one pass to wait for,
  `flushWaitSeconds` at most). The round's words decide "were there words" (sound, dark
  screen) as before. The label is chosen from the words of the last `listenSeconds` (10 s).
  If the round ends mid-sentence, its last word may be cut in half: it waits for the next
  window, which hears it again whole.
- While the screens are dark, words are still heard (they are what lights the screens up)
  but go onto the ring only when the round lights them, together with the image.
- Silence never calls Whisper: a pass only runs once its window holds at least
  `minSpeechSeconds` of speech.

The debug panel shows, for each round, how many Whisper passes there were, how long the
last one took, and how long the end of the round waited ("waited … ms").

**Speech or room?** Both the stream and the early end of a round (below) need to tell
speech from the room. A fixed threshold (`quietBelowDb`) failed in a noisy room (nature
sounds leaking back from the speakers, a busy hall): everything counted as speech, so no
pause was ever found. The voice gate (`createVoiceGate`, `src/audio/segmenter.js`) also
follows the room's own level: it drops at once to any quieter moment and creeps up 1 dB a
second, so a louder room is learnt within seconds (checked: a -42 dB room in about 8 s)
while a voice, which always has quieter moments between words, can't pull it up to itself.

**Whisper's accuracy** (2026-11-27):

- The GPU Whisper's decoder (the part that writes the words) is now 16-bit instead of
  4-bit (`speech.gpu.dtype`): noticeably fewer wrong words, for 72 MB more to download once.
- Whisper may only choose among `semanticScreen.ringLanguages` (zh, en): noise is never
  heard as Korean or Japanese any more, and a Mandarin sentence is not mistaken for
  Cantonese or Japanese (`processors(languages)` in `src/workers/speech-worker.js`).
- Chinese comes out in simplified characters (Whisper often writes traditional ones),
  converted with opencc-js (`speech.simplifiedChinese`, `speech.openccUrl`).
- A much more accurate model, large-v3-turbo (about 540 MB, each pass several times
  slower), can be tried with `speech.useTurbo: true`. Not tested on the exhibition computer.

### Rounds end at a pause: less waiting for sound and image (2026-11-27)

Most of the wait between the end of a sentence and the new sound and image was the
round itself: a sentence finished 1 s into a round still waited 4 s for the round to end,
then for Whisper. Now a round also ends **early, about 0.6 s after the visitor stops
speaking** (`src/audio/segmenter.js`, settings `roundEnd`), so a short sentence followed by
a pause gets its sound and image about 2.5 s sooner on average. Both screens still change
together: the round ends, and everything follows from it as before.

A round ends early only if it is at least `minSeconds` (2.5) long, holds at least
`speechSeconds` (0.4) of speech, ends with `pauseSeconds` (0.6) of quiet (speech and quiet
as the voice gate above tells them apart), and CLAP is free, so ending early never makes the
next round skip. Continuous speech and silence keep 5-s rounds, as before;
`roundEnd.enabled: false` switches it off. The debug panel marks such rounds "ended at a
pause".

CLAP always hears the **last 5 s** up to the cut (after a short round it reaches back into
the round before), as the library sounds and reference voices it is compared with had.

Also: while the end of the round is still going through Whisper, the few sounds that could
be drawn this round are already downloaded and decoded (`soundChooser.likely()`,
`player.preload()`), so the chosen one starts at once. This changes nothing in which sound
is chosen.

### The dark screen looks the same on both screens (2026-11-27)

The two screens' dark states used to differ: the semantic screen's shader drew a bluish
base with a drifting noise, and its other layers (grain, vignette, the dissolve's glow, a
dark disc behind the ring of words in a bluish (3, 6, 8)) were added on top of it. Now,
where there is no image (`hasImage` in `src/views/semantic/shaders/image.frag`), the shader
draws pure black with the sound screen's faint light scanlines (a 1 px line at 0.045
every 4.5 px, see `#sound-screen::after` in `style.css`). The grain, vignette, the shader's
own scanlines and the dissolve's glow apply only to the image, and the disc behind the
words is pure black. Images look as before.

### Association word demo

Choose **Association demo** on the start screen, or open
`index.html?replay=demos/semantic-association.json` and click **Play demo**. It uses
two preset examples over project photos. No microphone, model download or API key
is needed. This is a silent visual demo. Starting with **Begin** also shows
association words after a spoken round has recognised words and selected an image.
The local text model ranks short terms for that image category against the sentence
and highlighted word. An optional OpenRouter answer, enabled with `?llm=on` and a key,
can supply a word outside that list.

### Replay: tuning the screens without speaking

The debug panel's **Replay** button downloads everything the screens were shown since
Begin. Save the file in the project folder (e.g. `recordings/zh-loop.json`), then open
<http://localhost:5510/?replay=recordings/zh-loop.json&view=both> and click Play: the same
rounds, sounds, transcripts and images, at the same pace. No models load, so it starts in
a second, and no sound plays. Add `&loop` to repeat. A semantic.html window follows along
too. The live input spectrum can't be replayed (it would need the raw samples), so the ring
stays empty. Code: `src/shared/replay.js`, `src/replay-main.js`.

**Bluetooth headphones: listen with them, but don't use their microphone.** Using a
Bluetooth headset's mic switches it into "hands-free" (phone call) mode: playback drops
to muffled phone quality, and on some headsets the browser receives no signal at all
(the debug panel shows about −170 dB, always "quiet"). Pick the computer's built-in
microphone in the debug panel's Microphone menu instead. Wired headphones avoid all this.

### The loading bar

The start screen downloads the three models (CLAP, Whisper, the text model) as soon as
the page opens, and shows one bar for all of them, measured in bytes: about 580 MB on a
computer that runs Whisper small on the GPU, about 250 MB with Whisper base on the CPU.
**Begin** only works once the bar is full and every model has
started; until then the button is greyed out. Only the first visit downloads; after that
the browser keeps the models and the bar fills in a few seconds. For an exhibition, open
the page once beforehand.

If the page looks broken after the code changed (for example no loading bar), the browser
is still showing the old `index.html`: reload with Ctrl+Shift+R.

### Testing without speaking

Click **Begin** to use the microphone. To choose a local test recording, open the page with
`?debug`. For repeatable tests, put a recording in the address bar, and **Begin** plays that instead:

- <http://localhost:5510/?input=test-audio/en-water-storm.wav> (English, about 20 s)
- <http://localhost:5510/?input=test-audio/zh-storm-water.wav> (Mandarin, about 20 s)

Both are synthetic voices (Windows text-to-speech) with a 7-second pause in the middle,
to check that quiet rounds are detected. Any audio file in `test-audio/` works the same way.
Add `&loop` to play the recording over and over, for long tests:
<http://localhost:5510/?input=test-audio/zh-storm-water.wav&loop>.

Press **D** to show or hide the debug panel. The top shows the input, the model status
and the sound playing now. Below is one block per 5-second round: when it started, how
loud it was, whether it counts as voice or quiet, a ▶ button to hear exactly what was
captured, and the results:

```
#2 5.0 s · -30 dB · voice · prep 3 ms                                  ▶
♪ Beryl Spring · CLAP 581 ms · 1 resting     ← sound drawn, CLAP time, close matches skipped (resting)
   34%  0.248 (0.61) +0.030  rain · Rain.ogg      ← top 3 candidates: chance of being drawn,
   27%  0.243 (0.24) +0.030  geothermal · Beryl Spring ✓   centered score (plain score),
   23%  0.240 (0.19) +0.012  insects · cricket             freshness bonus, category · title
```

How the next sound is chosen (all set in `src/config.js` under `soundChoice`):

1. Only the 15 sounds closest to the voice can be chosen at all (`pool`).
2. A sound that just played **rests** for 8 voice rounds, about 40 s (`restRounds`).
3. Of the rest, the best 5 are candidates (`candidates`). A sound not heard for a long
   time, or never, gets a small **freshness bonus**, up to +0.03 after 2 minutes (`freshBonus`, `freshRounds`).
4. One candidate is **drawn at random**: the better the score, the likelier, but not certain
   (`temperature`; smaller = almost always the best).

Each chosen sound fades in over 2.5 s and then repeats its 5-second clip with no gap,
for as long as it is the latest one. When the next sound is chosen, the old one fades
out over 3.2 s under the new one's fade-in (a crossfade), so there is never a silent gap
between rounds: a round that chooses nothing new (no words, CLAP busy) just lets the
current sound carry on. Only the dark screen (`darkAfterSilentRounds`, see "No words, no
picture") fades it out. Fades and volume are under `playback`. (Changed 2026-11-24:
before, each sound played 10 s and stopped, which left silences.)

Each sound also passes through a **granular texture** (`src/audio/texture-worklet.js`)
before its fade: short overlapping grains and a little saturation, blended with the
original. Its strength follows mismatch (see "The visuals"): at mismatch 0 the sound is
untouched; at 1, up to 35% of it is the grainy version (`playback.textureMix`). Nothing
of this touches the microphone input.

Each round block also shows the meaning path:

```
“我喜欢蓝色” · zh · heard 10 s · Whisper 931 ms   ← what Whisper heard, its language, seconds listened to, time
→ pollinators 0.29 · autumn 0.21 · lightning 0.20  (local, 6 ms)   ← closest labels, best first
⇒ still_water  (LLM, 640 ms · 712 + 4 tokens)       ← the LLM's choice, when it is on (step 6)
▣ still_water · Mirror Lake.jpg  (5 of 7 left in the bag)   ← the image shown (step 7)
```

The box at the top of the panel takes a typed sentence (any language) and runs it through
the same meaning path, without speaking.

### The meaning path, and two things to know about Whisper

Whisper turns speech into text in the language spoken, never translated. Since 2026-11-27 it
listens continuously, sentence by sentence (see "Whisper listens continuously", above); each
round's label is chosen from the words of the last 10 s (`speech.listenSeconds`).
A multilingual text model (`paraphrase-multilingual-MiniLM`) then compares that text with
each label's English name and description and picks the closest. This local answer is the
fallback: in step 6 an LLM makes the choice, which can follow associations ("I like the
colour blue" → water or sky) that the text model can't.

- **Language detection.** transformers.js 4.3.2 cannot detect the language: without one it
  assumes English, and Whisper then translates. `src/workers/speech-worker.js` works around
  this by letting Whisper choose its own language token (the comments there explain how).
  English and Mandarin are both detected correctly.
- **Which Whisper: GPU or CPU.** If the browser has WebGPU (the graphics card) and the card
  does 16-bit maths, `whisper-small` runs there: about 1–2 s per round, and Mandarin is
  nearly always right (湖面很安静，倒映着每一朵云 ✓). Otherwise, or if loading on the GPU
  fails, `whisper-base` runs on the CPU: about 2.5–3.5 s, and its Mandarin is approximate
  (雷声越来越响 → 雷生越來越想). The debug panel's model line says which one is running,
  e.g. `Whisper ready (small · GPU)`. Both are under `speech` in `src/config.js`. small is a
  bigger first download (about 2.5 minutes here; see "The loading bar"); after that the browser keeps it. Tested
  on 2026-11-12; `whisper-large-v3-turbo` (about 1.4 GB) was too big to download for visitors.
- **Traditional characters.** Whisper sometimes writes Mandarin in traditional characters.
  This doesn't matter for the meaning path.
- **Hallucinations.** In noise or silence Whisper sometimes "hears" stock phrases ("you",
  "Thank you for watching"…). These are dropped (`speechIgnore` in `src/config.js`).

### The LLM (step 6), and how not to waste tokens

With the LLM on, each transcript is also sent to an LLM through OpenRouter
(`anthropic/claude-haiku-5.5`, set under `llm` in `src/config.js`). It gets the label table
(id and description of every label in `config/labels.json`) and the transcript as heard, and
answers with one label id. Its answer replaces the local one (`⇒` in the debug panel); if it
fails, is too slow (4 s) or answers something that isn't a label, the local one stays.
The prompt is in `src/semantic/llm-label.js`.

With the LLM enabled and a key set, an additional short request links the final image category
to the boxed word in context. The image appears first; the returned association is shown at
the bend in the gold link. The word is an interpretation of the pairing. Replays include it
when it was shown. When the LLM is off or its reply is unavailable, the local text model
ranks the image category's preset words instead. If no word can be connected, the direct
gold link remains usable.

Thinking is switched off (`reasoning: "none"` in `src/config.js`). By default this model
thinks before answering; with only 10 answer tokens it used them all on thinking and
replied with nothing ("LLM failed: answered “”"). Picking a label doesn't need thinking.

Every question costs tokens, so:

- **It is off by default** (`llm.mode: "off"`). To test it, add `?llm=on` to the address:
  <http://localhost:5510/?llm=on>. It can be combined with a test recording:
  `?llm=on&input=test-audio/zh-storm-water.wav`.
- **The API key is never in the code.** With the LLM on, the debug panel shows a box: paste
  the key there and press Enter. It is kept in this browser only (`localStorage`); "Forget
  key" removes it. A key in the code could be read by every visitor. For the public site,
  step 12 adds a small relay server that holds the key instead.
- **Answers are remembered.** The same sentence is never asked twice, even after a reload,
  so replaying a test recording costs nothing the second time. A sentence that is part of the
  last one asked (the 10-second window hears things twice) reuses that answer.
- **Quiet, unclear and ignored rounds are never sent.**
- **The panel counts what was used**: questions, tokens and dollars during this visit.

Cost: one question is about 700 tokens, nearly all of it the label table. At the prices on
2026-11-12 ($0.10 per million prompt tokens, $0.50 per million answer tokens) that is about
$0.00007, so 1000 questions cost about $0.07, and an hour of non-stop talking (720 rounds)
about $0.05. Use a separate key for development with a small credit limit (set on the
OpenRouter website), so testing can never use up the exhibition's budget.

### The images (step 7)

Once a round's label is settled (the LLM's when it is on, otherwise the local one), that
label's next image dissolves in over the last one (see "The visuals" below for how).
So the image changes once per round with speech, and stays during silence.

Which image: every label has a **shuffle bag**, all its images in random order. Each time
the label comes up, the next one is taken out; when the bag is empty it is refilled and
shuffled again. So a label shows every one of its images before repeating any. On top of
that, the last few images shown are avoided (`images.recent`, but at most half of a
label's images), so a refilled bag never starts with the image that is still on screen.
With 5 images the same one comes back after 3 rounds at the earliest; with 16, after 6.
Tested on 2026-11-12. The code is in `src/image/image-choice.js`.

The images come from `data/manifest.json`, which lists each image's label. To add or move
images, change the assets and re-run `npm run build:assets`.

### Timing and stability (step 8)

The debug panel shows how the piece is keeping up, in a summary line under "♪ latest":

```
10:12 · 122 rounds (94 voice) · sound avg 0.6 s, max 0.8 · image avg 1.4 s, max 4.3 · skipped 0 · page memory 63 MB
```

Times count from the moment a 5-second segment is cut: **sound** until the nature sound
starts, **image** until the image starts fading in (with the LLM on, this includes its
answer). Each round's head line shows its own times too. A path that takes longer than a
round makes the next round **skip** that path, rather than queueing rounds up and falling
further and further behind; "skipped" counts these. "page memory" (Chrome and Edge only)
counts the page, not the models' workers.

What keeps a long session steady:

- **Waiting for the LLM doesn't hold up Whisper.** Whisper is free for the next round as soon
  as it has written the text; the LLM's answer (up to 4 s) arrives on its own.
- **An older sentence never replaces a newer image.** If a later round's label is settled
  first, the earlier one's answer is noted ("a newer sentence was understood first") and dropped.
- **Decoded nature sounds are capped** at the 40 most recently used (about 1 MB each), so
  memory doesn't keep growing as more of the library gets played.
- **The sound engine restarts itself** if something outside the page stops it (for example
  the system switching audio devices), with a note in the debug panel.

Tested on 2026-11-12: 10 minutes of the looping Mandarin recording (LLM off, Whisper small
on the GPU): 122 rounds, 0 skipped, sound 0.6 s on average (max 0.8), image 1.4 s (max 4.3,
the very first round while Whisper warms up), page memory between 33 and 66 MB.

Still to test with a real microphone and **speakers** (not headphones): stay silent for a
minute while nature sounds play. The rounds should stay "quiet". If the microphone picks the
nature sounds up as "voice", the piece keeps answering itself.

### The experiment log (step 9)

Every round, and every typed sentence, is written down as one row: the time, the input,
the tag, loudness, the sound chosen with its score and the top 3, the transcript and its
language, the local labels and the LLM's choice, the image, and how long each part took.
The row under the summary line in the debug panel controls it:

```
Log: 42 rows  JSON  CSV  Clear  · tag “whispering”
[Tag for the next rounds, e.g. whispering, then Enter]
```

- **JSON** downloads everything, plus the settings it was recorded under (which Whisper,
  LLM on or off, the sound-choice settings…), so results from different days can be compared.
- **CSV** downloads one row per round, for Excel or Google Sheets. Chinese text shows correctly
  in Excel.
- **Clear** empties the log. **The log is kept in memory only: reloading the page empties
  it too**, so download before reloading.

**For the reading experiment** (the same text read in different ways): type a tag, such as
`normal`, `whispering`, `shouting` or `singing`, and press Enter before each reading. Every
row after that carries the tag, until another one is entered (an empty Enter clears it). In
the spreadsheet, filter or sort by the `tag` column to compare which sounds, labels and
images each way of speaking led to. The code is in `src/log/round-log.js`.

Tested on 2026-11-12 with the Mandarin recording and a typed sentence: the JSON and CSV
files contained every field above.

### The visuals (step 10)

Since the two-screen redesign, everything below is the **semantic screen**. The canvas is
drawn by a **shader**, a small program that runs on the graphics card once for every
pixel, every frame. Code is in `src/views/semantic/`:

- `semantic-view.js` — the p5 sketch: loads the images and the shader, smooths the voice's
  loudness into "energy", eases mismatch, and hands everything to the shader each frame.
- `shaders/image.frag` — decides each pixel's colour; the comments there walk through it.
- `shaders/image.vert` — places the rectangle that covers the screen (rarely needs changing).
- `word-overlay.js` — the ring of words and the label boxes, a separate 2D overlay (see
  "The semantic screen" above; it replaced the embedding HUD described below).

**Mismatch eases, it never jumps** (fixed 2026-11-20). It changes in two ways: a new image
arrives, and a new sound (every round, independently of the image) changes how well the
image on screen fits. Both now glide over about 0.6 s (`visuals.mismatchEaseSeconds`).
Before, the value meant to ease from was already the new one, and a new sound changed the
look in a single frame.

The whole look is driven by one number, **mismatch** (0–1): how well the sound just chosen
(its category, e.g. "thunder") and the image's label (e.g. "storm") agree. 0 = they agree,
the picture looks like itself, in a clean, orderly way. 1 = they don't, and the picture
breaks apart: colour pushed toward inverted and high-saturation, chromatic aberration, a
liquid warp, the image read through jittering, small rectangular glitch patches, and a
glowing offset trace along the edges of things in the photo. Mismatch applies continuously,
for as long as an image is on screen — not just during the moment of switching to it — and
switching to a new image is a **grid-cell dissolve**: a small, fixed-size grid (not scaled
by mismatch, so even a badly-mismatched image arrives in small, quick pieces, not big slow
ones) reveals in a scattered order, more scattered the more mismatched the new image is. The
voice's volume only ever gets a light, secondary role (a touch more jitter, a touch more
brightness) — colour and the warp are mismatch-only, by design decision (2026-11-13). Every
number is under `visuals` in `src/config.js`.

**How mismatch is computed.** The sound library's 18 categories (e.g. "rain", "geothermal")
get a short English description each, in `config/sound-categories.json`. Once the label
table is loaded, the multilingual text model (already running for step 5) embeds those 18
descriptions and the 24 label descriptions, and compares every category with every label —
an 18×24 table of how well they go together (`buildMatchMatrix` in
`src/workers/speech-worker.js`). Each pair's score is its **percentile rank** among all 432 —
0 = the worst pair in the whole table, 1 = the best, 0.5 = exactly in the middle — not how
close its raw similarity is to the best/worst value; mismatch is 1 minus that. (The raw
similarities turned out to cluster narrowly — checked 2026-11-13, median only a little above
the lowest one — so a plain min–max scale left nearly every real pairing reading as "fairly
mismatched"; ranking spreads them evenly instead.) No build step: edit
`config/sound-categories.json` and reload. The debug panel shows the number on the `▣` line,
e.g. `(5 of 6 left in the bag · mismatch 0.53)`, and it's in the experiment log too (step 9).

**Busy at the switch, calm once it's settled.** A second number, "activity", starts at 1
the moment a new image arrives and eases down to a calmer resting level over a couple of
seconds (`settleSeconds`, `restActivity` in `src/config.js`). Most of the glitchier effects
scale with it, so the busiest moment is right as an image changes, and a visitor gets a
proper, readable look at each one before it's time for the next. (Added 2026-11-13, after
watching the first version: between this and the ranking fix above, the piece had been
reading as busy and unclear almost all the time, whatever was actually chosen.)

**The embedding HUD (step 10, replaced 2026-11-20).** Kept here as the record of how
step 10 worked; since the redesign each screen has its own overlay (see "The sound screen"
and "The semantic screen" above), and their shared look (boxes, jitter, white → red) is
in `src/views/hud-kit.js`. It was drawn in `src/visuals/hud.js`: a separate, plain 2D
canvas layered over the shader (not part of it — crisp small text is painful in GLSL). It is
a visible trace of what the machine is actually comparing each round, in the style of a
computer-vision debug overlay — tracking boxes, a crossing network of thin lines, real
numbers — not decoration: the same data the debug panel already prints, drawn onto the
picture. Each round, it shows the top sound categories CLAP ranked and the top labels the
text model ranked (the chosen pair always included, even if the LLM picked a label outside
the local ranking's top few), **scattered across the frame at varied sizes and positions**
(sound candidates lean left, labels lean right, but loosely — enough that the two sides tangle
together), **each box's size following its real weight** (for sound, the actual probability
it was drawn with; for labels, a softmax over their scores, since the pipeline itself has no
equivalent number there). Every candidate is linked to whichever candidate on the other side
it genuinely matches best (the real category↔label match table — not just the chosen pair),
so the lines crossing the screen mean something; the chosen↔chosen link is the one line
that's always on and labelled with the mismatch value, the rest flicker in and out in short
bursts, like a scan finding and losing a connection. Everything — box borders, lines, the
highlighted text — is coloured on a scale from **white (mismatch 0) to a bright, alarmed red
(mismatch 1)**, the colour for each line is its OWN pair's real mismatch. Motion is
deliberately not smooth: positions are fixed for a round's whole lifetime, and what animates
is a hard, un-eased flicker (box size and opacity jump to a new value every beat, no easing
between beats) — a calmer, continuously-drifting version read as too generic (feedback
2026-11-13). It reuses the shader's "activity" (more candidates shown, faster flicker right
as a round arrives; calmer once settled), and each round's boxes persist for a few seconds,
fading as the next round's arrive, so a few generations of "the machine's recent thinking"
are visible at once. Tested on 2026-11-13: ~3-minute loops (both before and after this
redesign), no console errors, page memory steady.

**Design tool.** The look was designed and tuned first in a page with sliders, independent
of the real app: `experiments/visuals-lab/` (open `/experiments/visuals-lab/` on the local
server). Drag Mismatch and Energy live, click "Switch image" to test a dissolve, and "Copy
current settings" to get the numbers back out. It simulates the same activity easing
automatically (no slider for it) so what you see there matches the real app. Try a new look
there before touching `src/visuals/`. (The embedding HUD above is not in the lab — it only
has real candidates and scores to show in the real app; there is nothing to fake for it.)

Tested on 2026-11-13: typed sentences, and loops of the Mandarin recording up to about 4
minutes (46 rounds), no console errors, mismatch values spread across the full 0–1 range
round to round (not stuck at the neutral 0.5 fallback, and no longer clustered high). A
backup of the project from just before this step was built is kept alongside this folder
(see "Backups", below).

## Backups

Git is not installed on this computer yet. Until it is, snapshots of the whole project are
taken by hand before anything exploratory, at `../backups/` and, for whole-folder copies
kept to work from, siblings of this folder (`../what-we-sound-like(1)`, `(2)`…). This file
is in `what-we-sound-like(2)`. The newest backup,
`../backups/what-we-sound-like(2)_2026-11-20_before-two-screens`, is this folder just
before the two-screen redesign. If something needs undoing, the previous copy still has
the old code; ask to roll back to it rather than trying to hand-edit your way back.

## What each file is for

```
what-we-sound-like/
├─ index.html          The sound screen, and the engine: loads p5 and our program
├─ semantic.html       The semantic screen, for the second display (it only draws)
├─ credits.html        Library and credits: every image and sound with author and license
├─ style.css           Looks: colors, fonts, positions
├─ DESIGN-two-screens.md  The two-screen redesign: decisions and plan (in Chinese)
├─ src/                The website's program (runs in the browser)
│  ├─ main.js          The engine: every part is plugged in from here; results go on the bus
│  ├─ screens.js       Sets up index.html's screens (both side by side, or the sound screen alone with ?view=sound)
│  ├─ semantic-main.js Entry of semantic.html
│  ├─ replay-main.js   Entry of index.html with ?replay=… (plays a recording into the screens)
│  ├─ config.js        All adjustable settings (rhythm, model names…)
│  ├─ library.js       Loads data/manifest.json
│  ├─ session-stats.js Counts rounds, timings and skips for the debug panel's summary line
│  ├─ credits.js       Fills the credits page
│  ├─ audio/
│  │  ├─ capture.js         Microphone or recording → one round every 5 s, or earlier at a pause
│  │  ├─ segmenter.js       Cuts the samples into rounds; tells speech from the room; testable in Node
│  │  ├─ capture-worklet.js Runs on the audio thread, collects raw samples
│  │  ├─ resample.js        Converts a segment to 48 kHz (CLAP) and 16 kHz (Whisper)
│  │  ├─ player.js          Plays each chosen sound for 10 s with fades; layers overlap
│  │  └─ texture-worklet.js Granular texture on each nature sound, stronger with mismatch
│  ├─ sound/
│  │  └─ sound-choice.js    Ranks library sounds against the voice, picks one (rest, bonus, draw)
│  ├─ semantic/
│  │  ├─ transcript.js      Tidies Whisper's text, drops phrases it hears in noise
│  │  ├─ speech-stream.js   Whisper listening continuously: words settle as they are said
│  │  ├─ words.js           Splits a transcript into words, skips repeats, keeps the ring of words
│  │  └─ llm-label.js       Asks the LLM for a label: prompt, key, remembered answers
│  ├─ image/
│  │  └─ image-choice.js    Picks a label's next image: shuffle bag, recent ones avoided
│  ├─ log/
│  │  └─ round-log.js       Records every round; downloads the log as JSON or CSV
│  ├─ shared/
│  │  ├─ bus.js             How the engine and the screens talk (BroadcastChannel), and every message type
│  │  ├─ match.js           The category × label table → a mismatch lookup
│  │  └─ replay.js          Records what the screens were shown; plays it back
│  ├─ views/
│  │  ├─ bridge.js          The live input spectrum across the middle, between the two screens
│  │  ├─ hud-kit.js         The HUD look both screens share: boxes, jitter, white → red, gold
│  │  ├─ sound/
│  │  │  ├─ sound-view.js          The sound screen: candidate boxes, their lines, the gold one
│  │  │  ├─ vector-ring.js         The CLAP vector, drawn as a ring of 512 rays
│  │  │  ├─ sound-visualization.js The live input spectrum, a small ring at the centre
│  │  │  └─ input-spectrum.js      FFT of the latest input → log-spaced bands
│  │  └─ semantic/
│  │     ├─ semantic-view.js The p5 sketch: images, energy, mismatch, settings → the shader
│  │     ├─ word-overlay.js  The ring of words, the label boxes and their lines (2D, over the image)
│  │     └─ shaders/
│  │        ├─ image.vert    Places the rectangle that covers the screen
│  │        └─ image.frag    Colours every pixel: grid, warp, colour, dissolve, outline, grain
│  ├─ workers/
│  │  ├─ worker-client.js   Lets the page call a Web Worker like a function
│  │  ├─ sound-worker.js    Runs CLAP off the main thread
│  │  └─ speech-worker.js   Runs Whisper, the multilingual text model, and the mismatch table
│  └─ ui/
│     └─ debug-panel.js The panel in the corner (press D)
├─ config/
│  ├─ labels.json           The label table (hand-edited): what the LLM may choose from
│  ├─ sound-categories.json The sound library's categories, described for the mismatch table
│  └─ excluded.json         Images or sounds to leave out, with the reason (hand-edited)
├─ tools/              Offline tools (run on your computer with Node)
│  ├─ build-assets.mjs  Copies a dataset snapshot into assets/ (evening out sound loudness)
│  │                    and writes data/manifest.json
│  ├─ check-speech.mjs  Finds sounds with human voices in them (AST), excludes them
│  ├─ build-vectors.mjs Runs CLAP on every library sound, writes data/sound-vectors.json
│  ├─ build-ring-order.mjs Orders CLAP's 512 dimensions for the sound screen's ring → data/vector-ring.json
│  ├─ try-sound.mjs     Lists the library sounds closest to any WAV file
│  ├─ reference-voices/ Recordings of people talking, averaged into "an average voice" (centering)
│  └─ lib/              Shared helpers: wav.mjs (read/write WAV), loudness.mjs, clap.mjs
├─ test-audio/         Recordings for repeatable tests (?input=…)
├─ experiments/
│  └─ visuals-lab/     Design tool for the visuals (step 10): sliders, no connection to src/
├─ assets/             Images and sounds for the site (generated, not in git)
├─ data/
│  ├─ manifest.json     The asset list the site reads (generated)
│  ├─ sound-vectors.json One CLAP vector per library sound (generated)
│  └─ vector-ring.json   The ring's dimension order and scale (generated by build:ring)
├─ server/             LLM relay that hides the API key (added in step 12)
└─ package.json        npm dependencies and commands of the offline tools; the site itself needs no npm
```

## Rebuilding the asset library

`assets/` and `data/` are generated from a dataset snapshot exported by
`dataset-tools/curate.py` (in the earlier demo folder). After editing `config/labels.json`,
or when a new snapshot is ready, run in this folder:

```
npm run build
```

This runs four steps, which can also be run one at a time (the fourth, `npm run
build:ring`, is described under "The sound screen"):

- `npm run check:speech` listens to every sound in the snapshot with AST, a model that
  recognises 527 kinds of sound (AudioSet), and excludes recordings with people talking,
  singing or laughing in them: a nature sound with voices matches every visitor and gets
  chosen over and over. It rewrites only the entries in `config/excluded.json` that start
  with `auto:`; entries you add by hand stay. `npm run check:speech -- --report` only prints
  the scores. Results are cached, so only new sounds are checked again.
- `npm run build:assets` checks every file in the snapshot (known label, allowed license,
  file exists), copies the images, evens out the loudness of the sounds (target −23 LUFS),
  and writes `data/manifest.json`. To use a different snapshot:
  `npm run build:assets -- "path/to/snapshot"`.
- `npm run build:vectors` runs CLAP on every sound and on the reference voices, and writes
  `data/sound-vectors.json`. The first run downloads the model and takes a few minutes;
  later runs reuse a cache and only compute new or changed sounds. It ends with two checks:
  1. how often a sound's nearest neighbour belongs to the same category;
  2. how many different sounds come first for the reference voices, without and with centering.

If you hear voices in a sound that the speech check missed, add its id (or its source id,
like `fs-860231`, for every clip from that recording) to `config/excluded.json` by hand,
with the reason, and run `npm run build` again.

The speech check's threshold (0.2, in `tools/check-speech.mjs`) was set on 2026-11-11 from
two recordings confirmed by ear: "Icy Water" scored 0.86 and the Alishan dawn ambience 0.35.
Three more were excluded (0.84, 0.40, 0.23); the next highest scored 0.17. Recordings just
below the threshold (dolphins, a loon, "strong windy night", a mud pool "with background
sounds") are worth a listen.

To hear which library sounds a recording is closest to (the same thing the site does
every 5 seconds with the microphone):

```
npm run try-sound -- "path/to/recording.wav"
```

### Why precompute?

The library sounds never change while the site runs, so their CLAP vectors never change
either. Computing them in each visitor's browser would mean downloading all ~90 MB of
sounds and running CLAP 186 times (a minute or two of waiting) before anything happens,
with identical results for everyone. Instead they are computed once here and shipped as
one small file. The site then only runs CLAP once per round, on the visitor's voice.

This only works if the browser uses exactly the same model and settings (`q8`) as
`tools/lib/clap.mjs`. Checked on 2026-11-11: browser and Node vectors for the same clip
agree to a similarity of 0.996–0.9995.

### Centering

With plain similarity, almost every voice matched the same one or two library sounds.
Every voice shares a big "someone is talking" component, and every library sound a big
"field recording" component; plain scores are dominated by those shared parts, so the
library sounds that happen to be most voice-like win every time.

Centering subtracts the shared parts before comparing:

- each library sound minus the average library sound = how it differs from nature sounds in general;
- the voice minus an average voice = how this voice, right now, differs from speech in general.

The average voice starts from the recordings in `tools/reference-voices/` and then drifts
towards the current visitor (`voiceAdapt` in `src/config.js`), so a visitor's own changes
of tone stand out. With 23 reference voice windows, the number of different first choices
went from 2 (plain) to 11 (centered). The debug panel shows the centered score with the
plain one in brackets; `centering: false` in `src/config.js` switches back, for comparison.

`tools/reference-voices/` currently holds synthetic voices (Windows text-to-speech).
Recordings of real people, in different languages and moods, will make the average voice
more representative: add WAV files there and run `npm run build:vectors`.

## Concept cheat sheet

| Term | Meaning |
|---|---|
| Module | A JS file can hand things out with `export`, and another file takes them with `import`. This lets code be split into files by purpose. |
| CDN | A public library host. `<script src="https://cdn.jsdelivr.net/...">` loads a library from a CDN, no download needed. |
| p5 instance mode | The professor's examples use global mode (writing `setup()` directly). In a module it becomes `new p5(p => { p.setup = ... })`. Same abilities, just with `p.` in front. |
| Local server | Your own computer pretending to be a website, so the browser can reach the files at `http://localhost`. |
| Node / npm | Node runs JS on your computer (not in a browser). npm is its package manager. We only use it for the offline tools. |
| `npm run build:assets` | Runs the command named `build:assets` in `package.json`, which is `node tools/build-assets.mjs`. A shortcut so you don't have to remember the path. |
| JSON | A text format for structured data (lists and named fields). `manifest.json` and `labels.json` are JSON. |
| `async` / `await` | Some things take time (loading a file, running a model). `await` waits for them to finish before the next line runs, without freezing the page. |
| `fetch` | How browser code downloads a file, e.g. `fetch("./data/manifest.json")`. |
| Vector / embedding | CLAP turns 5 seconds of sound into a list of 512 numbers. Similar-sounding clips get similar lists. |
| Cosine similarity | How alike two vectors are: 1 = pointing the same way (very similar), around 0 = unrelated. |
| LUFS | A loudness unit that follows how loud something *feels*, not just its peak. −23 LUFS is the broadcast standard; higher (less negative) is louder. |
| Sample rate | How many numbers describe one second of sound. CLAP expects 48000, Whisper 16000; the browser records at whatever the sound card uses. |
| dBFS | Decibels relative to the loudest possible value: 0 is the maximum, −20 is close speech, −60 a quiet room. The debug panel's level column uses it. |
| AudioContext | The browser's sound engine. Sources (mic, files) and effects are "nodes" connected into a chain that ends at the speakers. |
| AudioWorklet | A small piece of code that runs on the browser's separate audio thread, so it can touch every sample without making the sound stutter. |
| Web Worker | A second JS program running next to the page, on its own thread. Models run there so the visuals never freeze. The two sides only talk by sending messages. |
| Promise | A value that arrives later (e.g. a model's answer). `await` waits for it. |
| Envelope | How a sound's volume changes over its life: here, fade in, hold, fade out. Overlapping envelopes make the sounds blend. |
| Hub | A library item that sits close to almost everything, so it keeps winning. Here: sounds with people talking in them. |
| Token | A word piece. Whisper writes its answer one token at a time; a few special ones at the start say the language and the task. |
| Logits processor | A small function that sees the score of every possible next token and may change them before the model picks one. Used here to let Whisper choose the language. |
| Hallucination | Text a model produces that isn't in its input, like Whisper "hearing" "Thank you for watching" in silence. |
| Centering | Subtracting the average vector before comparing, so only what is particular about each item counts. |

## Progress

- [x] Step 0 · Project skeleton
- [x] Step 1 · Asset manifest
- [x] Step 2 · Precomputed sound vectors
- [x] Step 3 · Input (microphone, one chunk every 5 s)
- [x] Step 4 · Sound path
- [x] Step 5 · Meaning path (local)
- [x] Step 6 · Meaning path (LLM) (the relay that hides the key moves to step 12)
- [x] Step 7 · Image selection
- [ ] Step 8 · Timing and stability (built and run for 10 minutes; the speaker test is left)
- [x] Step 9 · Experiment logging
- [x] Step 10 · Visuals v2 (mismatch-driven shader; the discarded, simpler v1 is in a backup)
- [ ] Step 11 · Visual iterations + dataset finalization, now the two-screen redesign
      (`DESIGN-two-screens.md`): 1 split into two screens + replay ✓ (2026-11-20) ·
      2 sound screen ✓ (2026-11-20, built; **the look still needs tuning later**: it reads
      as stiff, see "待调整" in DESIGN-two-screens.md) · 3 semantic screen ✓ (2026-11-20) ·
      4 docs and visuals-lab · 5 dataset
- [ ] Step 12 · Deployment
- [ ] Step 13 · Audience testing and delivery
