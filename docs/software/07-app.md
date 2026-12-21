# 07 · Beginner app: React UI, lesson flow, feedback

Part 07 of the [software plan](README.md). This covers how Student B turns the 264-line `ConductingCoach.jsx` into a structured app, fixes the hands, and builds the lesson "4/4 at 80 BPM" (drafted for June; moved to July by D34). It also covers the per-trial feedback in `src/core/feedback/`, the public/research build split, public-site UX and tests. Nothing here links a domain or deploys anything. The plan only makes the code ready to deploy.

## 0. Decisions in one screen

1. **Restructure in January and February, before the study freeze.** It is done in 8 small steps (R0–R7). The 5 existing tests stay green after every step. From 1 March until the study data is in, no structural refactor happens. The June lesson only **adds** files.
2. **Routing: a 25-line hash router of our own** (`#/lesson`, `#/virtual`…). Hash routes need no server rewrites on any static host. No `react-router` dependency.
3. **State:** React context + `useReducer` for settings and orchestra state (they change rarely). A tiny external store read through `useSyncExternalStore` holds live readouts and is updated **at most every 100 ms**. Frame data (30–60 Hz) never enters React state: canvases subscribe to the pipeline and draw in `requestAnimationFrame`.
4. **Hands:** `beatHand: "right" | "left"`, default right, saved in `localStorage`. All labels use roles. **Verified:** in Holistic, `rightHandLandmarks` is the subject's right hand (§1). `beatHand: "left"` reproduces today's behaviour exactly, which is useful for regression checks.
5. **Lesson score = beats on time:** "19 of 23 beats on time". A beat is on time if it comes 0.75 s ± 60 ms after the previous beat. The first beat only starts the count. The score measures timing only, and the results screen says so. **Exactly one tip** follows, in the order tempo → clarity → pattern → rebound → size. Tips have hysteresis across trials.
6. **Public build = camera only.** IMU, Web Serial, logger and trial runner live in `src/research/`. They are imported only under `process.env.REACT_APP_FLAVOUR === "research"`. **Verified:** with this pattern, CRA's webpack leaves the research chunk out of the public build entirely (§1).
7. **The model download (30.2 MB measured) starts only on "Start camera".** It shows byte-accurate progress: we fetch the three big files ourselves and hand Holistic blob URLs through `locateFile`. **Verified to work, with no double download.**
8. **Metronome:** Web Audio clicks scheduled on `AudioContext.currentTime`. Click times are mapped to `performance.now()` with `getOutputTimestamp()`. In headless Chromium the measured offset was stable to 0.05 ms.

## 1. What I verified (council experiments in `work-07-app`, session scratch space, not in the repo)

| # | Experiment | Result |
|---|---|---|
| E0 | Existing tests on a copy of the repo | `5 passed` (App.test.js has 4 tests, Podium.test.jsx has 1) |
| E1 | Mini CRA app with `if (process.env.REACT_APP_FLAVOUR === "research") routes["/research"] = lazy(() => import("./views/Research"))`, built twice | **Public build:** only `main.js`; marker string and `requestPort` absent. **Research build:** extra `472.chunk.js` containing them. Jest can test the research flavour by setting the env var and then calling `jest.isolateModules(() => require("./app/App"))`, and that test passes. |
| E3a | Playwright 1.63 + Chrome 158, `--use-fake-device-for-media-stream --use-file-for-fake-video-capture=person-640x360.y4m` (still photo of a person, made with ffmpeg) | `getUserMedia` works. `requestVideoFrameCallback` fires on a **detached** `<video>` (not in the DOM) and gives `captureTime` ≈ callback time − 1 ms. |
| E3b | Holistic 0.5.1675471629 loaded from local files. The 3 big files were fetched with `fetch()` + `ReadableStream` progress, then passed as blob URLs via `locateFile` | Works. Progress reports at 5, 10, 16, 23 and 29 MB. Resource timing shows each file downloaded **once**. Total for modelComplexity 1 (SIMD) = **30.2 MB** (packed assets 16.9, wasm 6.5, pose_full 6.4, js 0.37). |
| E3c | Which landmark is which | `rightHandLandmarks[0]` = (0.407, 0.498) and `poseLandmarks[16]` (RIGHT_WRIST) = (0.407, 0.493): this is the subject's right hand on unmirrored input. The current app beats with the subject's **left** hand, which confirms PLAN §7. |
| E3d | Headless inference speed (SwiftShader, no GPU) | About 580 ms per frame. **So CI end-to-end tests cannot rely on real-time beat detection through MediaPipe** (§9). |
| E4 | `AudioContext` timing in headless Chromium | `getOutputTimestamp()` offset `performanceTime − 1000·contextTime` = 103.6 ms, SD 0.05 ms over 20 samples. `currentTime − contextTime` = 41 ms ≈ `baseLatency` 10 ms + `outputLatency` 32 ms. The fallback formula (§5.5) disagreed by about 5 ms. |
| E5 | Prototype of the scoring and tip code in Node (`work-07-app/feedback/` (council experiment, not in the repo)) | Steady 80 BPM gives 100. Steady 72 BPM gives 9. Slowing to 72 when the click stops gives 52. Missing every 3rd beat gives "not scored". Hysteresis holds the tip while the value wobbles inside the margin. A perfect conductor scores 100 / 99.5 / 96.9 / 91.8 when camera per-beat noise is 10 / 15 / 20 / 25 ms. |

Two findings that are not in PLAN §7:
- **Virtual and Live use the wrist sensor by default today.** The code has `source = mode === "Research" ? trialSource : "sensor"`. Without a USB sensor, `tracking` is false in both views. The camera-only default (§7) fixes this.
- **`buildConductingFeedback` output is never rendered.** The repo has no reader of `analysis.feedback` or `messages`. `src/feedback/` can be deleted in S0 with no visible change. **Google Fonts are also unused in practice:** `.maestro` sets `"Segoe UI", Arial`, which overrides Nunito Sans, and Fraunces is never referenced. Delete the three `<link>` tags. No font needs self-hosting unless 08 wants a new typeface.

## 2. Target structure

```
src/
  App.js                      export { default } from "./app/App";   (keeps index.js and tests working)
  app/
    App.jsx                   providers → Layout → route outlet
    router.js                 useHashRoute()
    routes.js                 route table; research route gated inline (see §7)
    state/settings.js         SettingsProvider, useSettings(); localStorage "maestro.settings.v1"
    state/orchestra.js        OrchestraProvider: sections, levels, audio URLs, photo, marks, rehearsal report
    state/liveStore.js        createLiveStore(), useLive(store, selector)
    pipeline/PipelineProvider.jsx, useConductingPipeline.js, cameraErrors.js, support.js, pointer.js
    pipeline/syntheticSource.js     E2E builds only (REACT_APP_E2E)
    audio/clockMap.js, audio/metronome.js
    lesson/lessons.js         lesson definitions (data)
    lesson/lessonMachine.js   pure reducer for lesson phases
    components/               Masthead, CameraCanvas, CameraCard, ReadingCard, BeatFlash, TempoNeedle,
                              PathReplay, GhostPattern, ModelLoading, CameraErrorPanel, PrivacyNote, Podium, Rehearsal
    views/                    Home, Lesson (Framing, Demo, Trial, Results), Virtual, Live, Setup
    styles/app.css (renamed ConductingCoach.css), styles/lesson.css
  research/                   ResearchSession.jsx (one component, owned by part 03; D35), ImuSetupCard, TrialRunner, protocol-v1.json
  core/feedback/              slots.js, score.js, tips.js, summarizeTrial.js        (pure)
  core/framing/framingCheck.js                                                         (pure, new dir)
  core/landmarks/handRoles.js                                                          (pure)
e2e/                          Playwright specs, fixtures script
```

**Routing.** I wrote a small hash router rather than using `react-router`: the app has 7 routes and no parameters, and any static host serves `index.html` for every hash route. `navigate` must update React state **synchronously**. The existing test clicks "Live" and checks the heading in the same tick, and jsdom fires `hashchange` asynchronously.

```js
// src/app/router.js
const read = () => window.location.hash.replace(/^#/, "") || "/";
export function useHashRoute() {
  const [path, setPath] = useState(read);
  useEffect(() => {
    const sync = () => setPath(read());
    window.addEventListener("hashchange", sync); window.addEventListener("popstate", sync);
    return () => { window.removeEventListener("hashchange", sync); window.removeEventListener("popstate", sync); };
  }, []);
  const navigate = useCallback(to => { if (to !== read()) window.history.pushState(null, "", "#" + to); setPath(to); }, []);
  return [path, navigate];
}
```

On every route change, move focus to the view's `<h1 tabIndex={-1}>`. Screen readers then announce the new page.

**Live store** (built into React, no new dependency):

```js
export function createLiveStore(initial) {
  let state = initial; const subs = new Set();
  return { get: () => state, set(patch) { state = { ...state, ...patch }; subs.forEach(f => f()); },
           subscribe(f) { subs.add(f); return () => subs.delete(f); } };
}
export const useLive = (store, select) => useSyncExternalStore(store.subscribe, () => select(store.get()));
// Pitfall: select must return a primitive or a stored object. A new object per call loops forever.
```

**Pipeline hook.** I own the hook. Its inside comes from the camera and core parts (see (a)):

```js
const p = useConductingPipeline();
p.status    // 'idle'|'loading'|'starting'|'running'|'error'          (React state; changes rarely)
p.progress  // { loaded, total, fromCache } while loading
p.error     // { code, title, fix } from mapCameraError()
p.start(); p.stop(); p.reset();
p.onFrame(cb)   // cb(frame: FrameRecord, view: { beat, expressive, pointer }) at 30–60 Hz → unsubscribe. Never setState in cb.
p.onEvent(cb)   // BeatEvent etc. → unsubscribe
p.live          // liveStore: { fps, bpm, intensity, beatHandSeen, expressiveHandSeen, pointer, quadrant, framing } ≤ 10 Hz
p.video         // HTMLVideoElement owned by the capture layer, never rendered by React
p.record()      // in-memory trial buffer → { stop(): { frames, events } }
```

The `<video>` element lives outside React (E3a showed that rVFC works when it is detached). Any view can then show the camera through `<CameraCanvas>`. That component runs `drawImage(video)` plus the overlays in its own rAF loop, so the camera survives route changes. The pointer dot, the beat-hand trail and the beat flash are drawn through refs (`style.transform`, `element.animate()`). Today `setPointer` re-renders the whole monolith on every frame; after R3 that stops.

## 3. Refactor order (each step: `npm test` green, `npm run build` OK, one PR)

| Step | Work | Test change | h |
|---|---|---|---|
| **R0 (S0)** | Hand fix in the monolith (§4); `beatHand` setting; delete the `feedback.js` import; remove the Google Fonts links | none; add `handRoles.test.js` | 5 |
| R1 | Move helpers (`formatTime`, `initialLevels`, `exportCsv`) to `app/lib/`; `src/App.js` re-exports `app/App.jsx`; rename CSS | none | 1.5 |
| R2 | Split the JSX into prop-only views: `VirtualView`, `LiveView`, `SetupView`, `ResearchView`, `Sidebar`, `Masthead`. `ConductingCoach` keeps all state and still renders `<X hidden={mode!==…}/>` | none (identical DOM) | 3 |
| R3 | `SettingsProvider`, `OrchestraProvider`, `PipelineProvider` (wrapping the *old* hooks for now) + live store; views read context; `ConductingCoach` → `Layout`; the hidden `<audio>` elements stay in `OrchestraProvider` | none; add a render-rate test (§9) | 5 |
| R4 | Hash router replaces `mode`. `/` stays **Virtual** until June. Only the current view is mounted. Live's unmount ends a running rehearsal and stores the report in the orchestra context, as `changeMode` does today | none | 2 |
| R5 (after S2) | `useConductingPipeline` switches to the capture layer + `core/pipeline`; delete `useMediaPipeConducting`, `src/motion`; `<CameraCanvas>` draws overlays | none; fake-pipeline tests | 4 |
| R6 (with S3) | Flavour split (§7): `src/research/`; public Setup without IMU; camera-only default; old `useWristSensor` replaced by the hub reader | big App test runs in research flavour via `isolateModules` (body unchanged); new public test | 4 |
| R7 | `audio/clockMap.js`, `audio/metronome.js` with a fake `AudioContext` in tests; camera-error panel and model progress (§8). The research trial runner and the pilot need all of these. | new unit tests | 7 |

Two tests import `./components/Podium` and `./components/Rehearsal`. When those files move (R2), only the import paths in the tests change. The test bodies stay the same. In R6 the Setup button is labelled **"Connect wrist sensors (USB hub)"**, so the existing `/connect wrist sensor/i` still matches.

## 4. Handedness and roles (S0, PLAN §7, §14)

```js
// src/core/landmarks/handRoles.js  (pure; FrameRecord names; Holistic results add the "Landmarks" suffix)
const SIDE = { right: { hand: "rightHand", wrist: 16, elbow: 14, shoulder: 12 },
               left:  { hand: "leftHand",  wrist: 15, elbow: 13, shoulder: 11 } };
export function handRoles(beatHand = "right") {
  const other = beatHand === "right" ? "left" : "right";
  return { beat: { side: beatHand, ...SIDE[beatHand] }, expressive: { side: other, ...SIDE[other] } };
}
```

What changes in existing code (R0):

| Where | Now | After |
|---|---|---|
| `useMediaPipeConducting.js:347` | `new BeatTracker({ dominantHand: "left" })` | `new BeatTracker({ dominantHand: beatHand })`, re-created in an effect on `[beatHand]` |
| `:422-426` dynamics | `motion.leftMotion` | `beatHand === "left" ? motion.leftMotion : motion.rightMotion` |
| `:384` pointer | `results.rightHandLandmarks?.[8]` | `results[roles.expressive.hand + "Landmarks"]?.[8]`; still mirrored `x → 1 − x`; quadrant maths unchanged; the 150 ms dwell uses frame time |
| `analysis` | `leftHandDetected` / `rightHandDetected` | add `beatHandDetected`, `expressiveHandDetected`; camera `tracking` uses `beatHandDetected` (today it is `leftHandDetected`) |
| Research diagnostics | "Left/Right hand visible" | keep the side and add the role: "Right hand visible (beat hand)". That is the S0 "Done when". |
| Setup / Live / Podium text | "left wrist IMU", "Right-hand section cues", "Right hand not visible long enough" | "beat-hand wrist", "Expressive-hand section cues", "Expressive hand not visible long enough" |
| Canvas colours | right = green, left = orange | beat hand = accent colour, expressive = neutral; legend by role |

**Setup:** a radio group "Beat hand (holds the baton): Right / Left", with the hint "Most conductors beat with the right hand. Left-handed conductors may use the left." **First run:** while `settings.handChosen` is false, the Home page (before June: a banner on Virtual) asks "Which hand beats time?", with Right highlighted. Changing hands resets the detectors and the lesson's tip history. `localStorage` can throw in Safari private mode, so wrap it in try/catch and fall back to memory.

The section pointer always uses the expressive hand's index fingertip. It is only a "select a section" control. It is never scored (PLAN §14).

## 5. The lesson "4/4 at 80 BPM", screen by screen

`lessons.js`: `{ id: "44-80", meter: 4, bpm: 80, countInBeats: 4, clickBeats: 12, silentBeats: 12, cutoff: true }`. Phases (pure reducer): `intro → camera → framing → demo → ready → countin → trial → analysing → results → (retry → ready)`. **Esc** cancels at any phase. If the tab is hidden during a trial, the trial is abandoned ("Trial stopped because the tab was hidden"): rAF stops in background tabs.

### 5.1 Home (first visit)
- One sentence: "Maestro watches you conduct through your webcam and gives you one tip after each try."
- What you need: a laptop or desktop with a webcam, room to raise both arms, 3 minutes.
- **Privacy line:** "Your video stays on this device. It is processed in your browser and never uploaded. Your settings and scores are saved only in this browser." This is true only while the public build has no analytics and no upload code. 08 must keep it that way, or the line changes.
- The hand choice (§4), then **Start the lesson**. Secondary links go to Virtual orchestra and Live rehearsal.
- The support check runs here (§8). The model is **not** downloaded yet.

### 5.2 Start camera and load the model
On the **Start camera** click (a user gesture):
1. Create and `resume()` the `AudioContext`; autoplay rules need a gesture.
2. Run `getUserMedia` and the model download **in parallel**. Model files come from Cache Storage `maestro-models-<version>` if present ("Loading from this device"); otherwise they are fetched with progress and put in the cache. The total comes from a hard-coded `MODEL_MANIFEST` of byte sizes, because CDNs may drop `content-length` when compressing.
3. Show `<progress value max>` with "Downloading the body-tracking model (first time only): 12 of 30 MB". Screen readers get a text update at every 25%.
4. If the camera fails, abort the download (`AbortController`) and show the camera error (§8).
5. Then "Starting the tracker…" (`holistic.initialize()`, 0.5–3 s).

### 5.3 Framing check ("Get in the picture")
The view shows a big mirrored camera canvas with a body-outline guide and a live checklist. A pure `createFramingMonitor({ aspect })` in `core/framing/` takes FrameRecords plus a light reading and returns the state of each check. It keeps a 1 s window. Each check flips to fail only after 0.5 s of failing and back to pass after 0.3 s. All required checks must pass together for 1.5 s. Then it advances on its own, or with a **Continue** button.

| Check | Signal | Pass (provisional; tune on 5 home setups) | Message if not |
|---|---|---|---|
| Upper body | pose landmarks 0, 11–14 visibility | ≥ 0.6 in ≥ 80 % of frames in the last 1 s | "Stand so we can see your head, shoulders and elbows." |
| Distance | shoulder width as a fraction of frame width, `sw = hypot(x12−x11, (y12−y11)·H/W)` | `0.09 ≤ sw ≤ min(0.25, 0.31·H/W)` (16:9 → 0.09–0.17). The conducting space is about 4 sw wide and 3.2 sw tall. | "Step back a little" / "Come a bit closer". The E3 test person gave sw = 0.085, so that fixture shows "Come a bit closer". |
| Both hands | pose 15 and 16 visibility ≥ 0.6 and inside [0.04, 0.96]²; hand landmarks for both hands in ≥ 60 % of frames; nose y ≥ 0.10 (room above the head) | user is asked to "hold both hands up at shoulder height, like holding a beach ball" | "Keep both hands inside the picture." |
| Light | not MediaPipe: every 500 ms draw the video to a 32×18 canvas; mean luma Y = 0.2126R + 0.7152G + 0.0722B. Proxy check: mean visibility of landmarks 11–16 ≥ 0.75 | Y ≥ 0.25; body-box luma / frame luma ≥ 0.55 | "Too dark: turn on a light in front of you." / "There's a bright light behind you. Face the window or lamp instead." |
| Camera speed (warn only) | fps from FrameRecord `t` over 2 s | ≥ 24 fps | "Your camera sends only 15 pictures a second, so timing will be rougher. More light often helps (webcams slow down in the dark)." |

The checklist is a `<ul aria-live="polite">`. Announcements are throttled to one per 2 s.

### 5.4 Demo ("Watch the pattern")
- A ghost 4/4 pattern is drawn over the live camera, anchored at the user's shoulders: origin = mid-shoulder, unit = shoulder width, +x = beat-hand side. A dot moves along it in time with the clicks, for 2 bars (6 s).
- Text: "1 goes down. 2 goes across toward your other hand. 3 goes out. 4 goes up. Every beat bounces, like a ball." Then: "Before beat 1, lift your hand on count 4: that's the breath in. At the end, make a small circle and stop: that's the cutoff."
- Buttons: **Watch again**, **I'm ready**. With `prefers-reduced-motion`, show a static numbered diagram.
- The template should come from 05's `patternTemplate({ meter: 4, beatHand })`. A display-only fallback until then (x mirrored for the left hand):

| Point | top | 1 | rebound | 2 | rebound | 3 | rebound | 4 |
|---|---|---|---|---|---|---|---|---|
| (x, y) in sw | (0.5, 0.1) | (0.5, 1.1) | (0.35, 0.65) | (−0.2, 1.1) | (−0.05, 0.7) | (1.3, 1.1) | (1.2, 0.75) | (0.75, 1.05) |

Use a Catmull-Rom spline through these points. Within each beat, the rebound takes the first 40 % of the time and the fall the last 60 %, with ease-in so the dot speeds up into the ictus.

### 5.5 Count-in and trial
On screen: the camera, a **beat flash** (lights on each beat the *camera detected*) and a **tempo needle** (±10 BPM around 80, green zone ±3, from the median of the last 3 intervals, hidden until 3 beats are seen). There is nothing else, following Salmoni et al. 1984. Phase labels: "1 2 3 4", "With the click", "Now without the click: keep going", "Cut off on the next 1". Visuals are `aria-hidden` during the trial so speech doesn't cover the clicks. Phase changes are announced politely.

Timeline at 80 BPM (T = 750 ms), with c₀ = `ctx.currentTime + 0.5` s:

| What | Context time | Clicks |
|---|---|---|
| Count-in 1–4 (accent on 1; prep gesture during 4) | c₀ + i·T, i = 0…3 | yes |
| Beats 1–12 (slots 1–12) | c₀ + (3 + j)·T | yes, accent on j ≡ 1 (mod 4) |
| Beats 13–24 | c₀ + (3 + j)·T | **silent** |
| Cutoff cue / cutoff beat | c₀ + 27T / c₀ + 28T | no |
| Recording stops | c₀ + 28T + 1.5 s | total ≈ 23 s |

**Clicks:** two prebuilt `AudioBuffer`s (accent 1500 Hz, normal 1000 Hz, 1 ms attack, 30 ms decay). Each click is an `AudioBufferSourceNode.start(c_k)`. A fixed 16-click trial is scheduled all at once. Keep the nodes so Esc can `stop()` them. Open-ended metronomes (research warm-ups) use the usual lookahead loop: a 25 ms timer that schedules 100 ms ahead.

**Mapping audio time to `performance.now()`.** `getOutputTimestamp()` returns a pair (C, P): the context time of the sample now leaving the speaker, and the `performance.now()` time at which it does. So for any scheduled context time c:

```
perf(c) = 1000·c + Δ,     Δ = median_i (P_i − 1000·C_i)                    (n < 10 samples)
perf(c) = a + b·1000·c,   (a, b) = least squares over the (1000·C_i, P_i) pairs   (n ≥ 10; b ≈ 1 ± 1e-4, audio vs system clock drift)
Fallback (no getOutputTimestamp, or C = 0):
Δ ≈ median_i (now_i − 1000·currentTime_i) + 1000·(baseLatency + (outputLatency ?? 0))   [method = 'latencyEstimate']
```

Implementation rules:
- Start a silent keep-alive node (gain 0) when the context is created. Poll each rAF until `C > 0` (timeout 1 s, then use the fallback).
- Sample every 500 ms during the trial. Store `{ method, n, residualSdMs }`.
- The count-in numbers appear in rAF when `now ≥ perf(c_k) − 8 ms`.
- E4 measured Δ with SD 0.05 ms. The fallback was 5 ms off. **(verify)** in Firefox and Safari, and with Bluetooth headphones. Bluetooth latency may not be reported; the lesson says "use laptop speakers or wired headphones".

The lesson score uses **intervals**, so a constant audio-output or camera delay cancels out. The mapping matters for:
- placing slot windows: `firstSlotT = perf(c₀ + 4T)`;
- drawing the count-in on time;
- the research runner's `metronome.click` events, which need it for the "leading vs following" analysis.

### 5.6 Results
- **Headline:** "Score 83 · 19 of 23 beats on time".
- **`<PathReplay>` canvas** (devicePixelRatio-scaled):
  - The beat-hand path in body units for each frame: `u = (x_mirror − mid_x)/sw`, `v = (y − mid_y)·(H/W)/sw`, with mid and sw taken as the median over 0.5 s.
  - All 6 bars are overlaid in ink at 35 % alpha. A slider (keyboard-accessible) highlights one bar, and a **Play** button animates the drawing in real time.
  - **Ghost:** the correct pattern at the *experienced median size*. It is anchored at the user's median beat height and median beat-1 x, so a too-small pattern is visible as smaller than the ghost.
  - **Beat dots** coloured by timing grade **and** shaped by direction, for colour-blind users: ● on time (blue), ▲ early / ▼ late (amber for "near", vermilion for "off"), grey ring = a beat we expected but didn't see, and a hollow square for beat 1 ("start"). Beats 1–12 and 13–24 are labelled "with click" and "no click".
- **One tip card** (§6) with **Try again** (Enter) as the primary button.
- A collapsed **"How this score works"** section:
  > Your score counts how many of your beats came at the right time. "On time" means the beat came 0.75 seconds after the one before, give or take 0.06 seconds; that is a steady 80 beats per minute. Your first beat just starts the count. The score only looks at timing. It does not judge your pattern or your musical style; the tip covers one of those. The camera sees about 30 pictures a second and can be off by a few hundredths of a second, so we made the "on time" window wide enough that this doesn't count against you. A grey ring means we didn't see a beat there. That can be our camera's fault or a very soft beat, so it counts as not on time. If we miss more than 6 beats, we don't give a score at all.
- A collapsed **beat-by-beat table** (beat, bar, with click?, "on time" / "0.08 s early"). This is the text alternative to the canvas. "Details" shows the measured numbers, but no other tips.

## 6. `src/core/feedback/` (replaces `src/feedback/feedback.js`)

It is pure, has no clock and runs in Node. `FEEDBACK_VERSION = "feedback@1.0.0"` goes into `ALGORITHM_VERSIONS`.

```js
assignBeatsToSlots(beatTimes, { firstSlotT, periodMs, nSlots, windowFrac = 0.45 })
  // Sequential matcher. predicted_k = last matched t + (k − lastK)·T_user,
  // T_user = clamp(median of the last 4 IBIs, 0.75·T, 1.33·T); window ± windowFrac·T_user.
  // Survives drift in the silent half. Unmatched detections → extras.  → { slots:[{k,t|null,predT}], extras }
scoreSlots(slots, { periodMs, tolMs, nearMs = 2*tolMs, minSeen = 18 })
  // Beat 1 = 'start'. Beat k ≥ 2: error = t_k − (t_prev + (k − k_prev)·T), prev within 2 slots, else 'afterGap'.
  // grade onTime ≤ tol < near ≤ 2·tol < off; value = round(100·onTime/23); scored = seen ≥ 18.
summarizeTrial({ lesson, slots, features, quality, reference, prevState }) → TrialSummary
  // { version, scored, noScoreReason?, score?, beats[], extras, tip:{id,dimension,title,text,values}, praise?, details, state }
```

**Tolerance.** `tolMs = max(60, 3·√2·σ_cam)`, where σ_cam is the camera-only per-beat SD at 30 fps after bias removal, taken from the RQ1 result (06). E5 shows why: with σ_cam = 25 ms and tol = 60, a perfect conductor would lose about 2 of 23 beats to camera noise.

**Done when:** a seeded synthetic perfect conductor, with the measured σ_cam, averages ≥ 99 over 200 seeds.

**Tip selection with hysteresis** (prototype tested, E5):

```js
// RULES[dim] = [{ id, bad: f => number, on, off }], larger "bad" is worse; off is "on" improved by ≈ 1 trial-to-trial SD.
// Thresholds for clarity/pattern/rebound come from reference-44.json (experienced p10/p25 or p75/p90).
function chooseTip(f, prev = { tipId: null, streak: 0, pending: {} }, enabled) {
  failing = for dim in ORDER (tempo, clarity, pattern, rebound, size) ∩ enabled, for rule in RULES[dim]:
              thr = (prev.tipId === rule.id) ? rule.off : rule.on;  if (rule.bad(f) > thr) push {dim, id, margin = (bad − on)/|on − off|}
  pending[id] = prev.pending[id] + 1 for failing rules with margin ≥ 1 (others reset)
  current = failing.find(id === prev.tipId)
  pick = current ? (failing.find(higher priority than current && pending ≥ 2) || current) : (failing[0] || null)
  praise = prev.tipId && !current ? prev.tipId : null        // "Better: your beats are even now."
  return { tipId: pick?.id ?? 'allGood', praise, state: { tipId: pick?.id ?? null, streak, pending } }
}
```

The tip sticks while its problem persists. A higher-priority problem takes over only if it is clearly bad two trials running. After 2 repeats, the tip switches to its second wording. The state is saved in `localStorage` (`maestro.feedback.v1`). Changing hands resets it.

**Quality gate first:** if the beat hand was unseen for more than 20 % of the trial, or fewer than 18 of 24 beats were seen, show no score and no technique tip.

**Tip table** (plain English, external focus following Wulf 2013; numbers filled from features):

| id | When (provisional; June: from reference-44.json) | Title | Text (second wording after 2 repeats) |
|---|---|---|---|
| quality.handHidden | beat hand unseen > 20 % | We lost sight of your hand | We couldn't see your beat hand for {pct}% of the try, so there's no score this time. Step back until your raised hand stays inside the picture. |
| quality.fewBeats | seen < 18 | We missed too many beats | We found {seen} of 24 beats. Make each beat bounce clearly and keep your hand inside the picture. |
| tempo.fast | median BPM > 84 (release ≤ 82.5) | A bit fast | You averaged {bpm} beats per minute; the goal was 80. Let each beat take one full step of a slow walk. *(Let the ball fall all the way to the floor before it bounces.)* |
| tempo.slow | < 76 (release ≥ 77.5) | A bit slow | You averaged {bpm}; the goal was 80. Keep the beat moving forward, like walking next to someone half a step ahead. |
| tempo.dropWhenSilent | click − silent > 4 BPM | You slowed down when the click stopped | With the click you were at {bpmClick}; without it, {bpmSilent}. Keep the click going in your head and land each beat on it. |
| tempo.rushWhenSilent | silent − click > 4 BPM | You sped up when the click stopped | With the click: {bpmClick}. Without it: {bpmSilent}. Keep the click going in your head and land each beat on it. |
| tempo.uneven | detrended IBI CV > 0.08 (release ≤ 0.06) | Make the beats even | Some beats came early and some late (the orange marks). Space them like the ticks of a clock. *(Think of a pendulum: each beat lands at the bottom of the swing.)* |
| clarity.soft | sharpness < experienced p10 | Make the beat point clear | The bottom of each beat was hard to see. Tap the beat on an imaginary drum: quick and crisp at the bottom. |
| pattern.unclear | pattern distance > experienced p90 | Make the shape clearer | Your shape was hard to read. Compare it with the grey line. Paint it on a window in front of you: down, across, out, up. |
| rebound.dead | rebound ratio < experienced p10 | Let the beat bounce | Your hand stopped at the bottom of the beat. Let it bounce back up, like a ball dropped on the floor. |
| size.small | stroke height < 0.4 sw (release ≥ 0.5) | Make it bigger | Your pattern was small. Draw it about the size of a beach ball in front of your chest. |
| size.big | > 1.8 sw (release ≤ 1.6) | Make it smaller | Your pattern was very big. Keep it inside a beach ball in front of your chest. |
| allGood | nothing fails | Nice and steady | Everything we measure looks like an experienced conductor's 4/4. Try once more without looking at the screen. |

**Honesty rule.** A dimension is offered only if `reference-44.json` marks it `enabled`. That requires:
- its camera-only feature has test–retest ICC ≥ 0.5 (PLAN §11);
- for clarity, the camera-only sharpness correlates positively with the teachers' ictus-clarity ratings (reported with a confidence interval, not tested).

Otherwise the dimension is skipped, and that is written in the "How this works" text.

## 7. Public vs research build

- Research-only code lives in `src/research/`. It is imported only in `routes.js` and `SetupView`, behind the inline condition `process.env.REACT_APP_FLAVOUR === "research"`. **Never** use a re-exported constant there: webpack only drops a branch when it is the literal `process.env` comparison (E1).
- Scripts (08 wires them up):
  - `build` (public, the default);
  - `build:research` = `REACT_APP_FLAVOUR=research react-scripts build`, written as a small Node wrapper so it also works on Windows;
  - `build:e2e` = public + `REACT_APP_E2E=1`.
- **CI check:** `! grep -rlE "requestPort|navigator\.serial|showDirectoryPicker|Record trial|syntheticSource" build/static/js` on the public build.
- **Camera-only default.** Public builds have no IMU UI. `source = "camera"` always. The `tracking` check uses `beatHandDetected`. Research Setup offers "Beat source: Camera / Camera + IMU hub (fused)".
- **Research view sketch** (built in Feb–Mar):
  1. **Session panel:**
     - participant code (`P\d{2}`), beat hand, tuning/test tag;
     - camera settings actually granted (from `track.getSettings()`) and measured fps;
     - hub status, node firmware IDs, clock-fit residual (ms);
     - a calibration checklist (§8 of PLAN).
  2. **Logger panel** ([part 03](03-logger-replay.md)'s API): Start session (the logger writes to OPFS; **Export** copies the finished session to the encrypted SSD with `showDirectoryPicker`), Stop; live counts of frames, dropped frames, IMU packets, gap %, write-queue size, errors.
  3. **Trial runner.** The protocol lives in `protocol-v1.json`: blocks, conditions, `countInBeats`, `clickBeats`, `silentBeats`, cue texts (e.g. crescendo "p" at beat 1, "cresc." at 17, "f" at 33).
     - **Order:** core trials are shuffled with Fisher–Yates driven by `mulberry32(fnv1a(participantCode + protocolVersion))`. Seed and order go into `session.json`, so the order can be reproduced. No `Math.random`.
     - **Card:** each trial shows a large card for the conductor ("3/4 · 120 · legato").
     - **Run trial:** hub LED sync flash + tap prompt → count-in → clicks for the first 12 beats → silent for the last 12 → auto-end after the cutoff + 2 s → **Keep / Redo (reason)**.
     - **Events** written to `events.jsonl`, with the kind names of [part 03](03-logger-replay.md) §1.5: `trial.start {trial, cond, attempt, block, order, seed, rep, meter, bpm, articulation, beats, metronomeBeats, occlusion}`, `metronome.click {bar, beatInBar, audible, tSched, ctxTime}`, `audio.clockMap {method, a, b, residualSdMs}`, `trial.end {reason}`, `trial.redo {trialId, reason}`. The hub's 3-flash LED trains at trial start and end are logged by the hub reader as `led.flash`.
  4. **Remove "Mark reference beat".** PLAN §13.4 rules out mouse clicks as ground truth.

## 8. Public-site UX checklist

| Need | How |
|---|---|
| Support check (Home) | Requires `window.isSecureContext`, `navigator.mediaDevices?.getUserMedia`, `WebAssembly`, and a WebGL2 context **(verify that Holistic needs WebGL2)**. A phone is detected by `matchMedia("(pointer: coarse)")` and a short side < 600 px. Message: "This lesson works best on a laptop or desktop with a webcam, in Chrome or Edge. Phones aren't supported yet: the tracker is a 30 MB download and the screen is too small to watch yourself." Offer **Try anyway**. Firefox/Safari **(verify)** before saying they work. |
| Camera errors (`cameraErrors.js`, keyed on `err.name`) | **NotAllowedError:** "Camera access is blocked. Click the camera icon in the address bar and choose Allow, then Try again. On a Mac, also check System Settings → Privacy & Security → Camera." **NotFoundError:** "We can't find a camera. Plug one in, or check that it's switched on (some laptops have a camera switch or key), then Try again." **NotReadableError:** "Another app is using the camera. Close Zoom, Teams, FaceTime or other tabs using it, then Try again. If that fails, restart the browser." **OverconstrainedError:** retry once with `{ video: true }` before showing anything. **SecurityError / insecure context:** "Camera only works on a secure (https) page." **Model download failed:** "Couldn't download the tracker. Check your internet connection and Try again." |
| Model loading | Only on **Start camera**. Progress bar plus MB text. "First time only" when not cached. Cache Storage name tied to the model version; old caches are deleted. |
| Keyboard | Every control is a `<button>` or `<input>`. Enter/Space start, Esc cancels. "Skip to main content" link. Visible focus (CSS has it). Focus moves to `h1` on each route. |
| Screen readers | The results canvas has a summary sentence plus the beat table. Live regions are polite and throttled. No announcement per beat. |
| Motion and colour | `prefers-reduced-motion`: static demo, opacity-only flash. Beat dots use shapes as well as colour. Contrast ≥ 4.5:1 in both themes. |
| Theme | Exists. The default comes from `prefers-color-scheme`, saved in settings. `<meta name="theme-color">` updates with it. |
| Fonts | System stack `system-ui, -apple-system, "Segoe UI", Roboto, Arial, sans-serif`. No Google Fonts. |
| Paths | `/section-images/...` becomes `` `${process.env.PUBLIC_URL}/section-images/...` ``, so a sub-path host works (08). |
| Data | Settings, lesson history (last 50 trials: date, score, tip id) and feedback state go in `localStorage` only. Setup has a **Delete my data on this device** button. |

## 9. Tests

**Component tests (Jest, jsdom), with a fake pipeline.** `createFakePipeline()` implements the hook contract. Tests drive it with `emitFrame(rec)`, `emitEvent(beat)` and `setStatus()`, and inject it through `<PipelineProvider value={fake}>`. A fake `AudioContext` has a settable `currentTime` and a `getOutputTimestamp` that returns `{ contextTime, performanceTime }`.

| Test | Pass criterion |
|---|---|
| Existing 5 | unchanged bodies; green at every step R0–R7 |
| `handRoles` + hook mapping (R0) | beatHand right → beat uses `rightHandLandmarks`/pose 16, pointer from the left index tip; left → the reverse; a right-hand stroke stream yields ≥ 7 of 8 beats with right and 0 with left |
| Render rate (R3) | fake pipeline emits 60 frames/s for 10 s of fake timers; `<Profiler>` counts ≤ 12 renders/s for the Layout and the current view |
| Router (R4) | click nav → view heading present synchronously; back (`popstate`) returns to the previous view |
| Flavour (R6) | public: no "Research" nav, no "Connect wrist sensors"; research (via `isolateModules`): the old big test passes |
| clockMap | fed samples with offset 103.6 ms and 50 ppm drift → `perfOf` error < 0.5 ms over 30 s; fallback path used when `contextTime` stays 0 |
| metronome | lesson schedule → exactly 16 `start()` calls; accents on count-in 1 and beats 1, 5, 9; none at beats 13–24 |
| core/feedback (Node) | E5 cases: steady 80 → 100; 72 BPM → tip `tempo.slow` with "72"; drop when silent → `tempo.dropWhenSilent`; 1 in 3 missed → not scored; CV path 0.09, 0.075, 0.085, 0.07, 0.065, 0.059 → same tip 5×, then praise |
| framing | synthetic frames: sw 0.085 → "closer"; 0.2 at 16:9 → "back"; wrist x 0.98 → hands fail; failing a check for 0.3 s does not flip it |
| Lesson flow (fake pipeline + fake audio) | Start → framing pass → demo → trial → results shows one `[data-testid=tip]` |

**Playwright end-to-end** (`e2e/`, `@playwright/test`, Chromium; the browsers are already in this container at `/opt/pw-browsers`):
- **Setup.** `webServer: npx serve build-e2e -l 5055`. `launchOptions.args`: `--use-fake-ui-for-media-stream --use-fake-device-for-media-stream --use-file-for-fake-video-capture=e2e/fixtures/person.y4m --autoplay-policy=no-user-gesture-required`.
- **Fixture.** The y4m (20 MB for 2 s at 640×360) is **generated, not committed**. `npm run e2e:fixtures` runs ffmpeg on a committed **CC0 / public-domain** photo of an adult, with its source URL and licence in `e2e/fixtures/LICENSES.md`. Never commit a photo or video of the students or of any participant: both students and most participants are minors, and the repo is public ([decision log](README.md#5-decision-log), D14).
1. **Camera smoke (real MediaPipe).** `#/lesson` → Start camera → the progressbar appears → within 60 s "upper body" shows `data-state="pass"` and "Come a bit closer" is visible (fixture sw = 0.085). At about 580 ms per frame in software GL, no beat timing is asserted here.
2. **Lesson with synthetic conductor.** `?e2e=synthetic&bpm=80#/lesson`. `syntheticSource` (E2E build only) emits FrameRecords from core's seeded synthetic-conductor generator, phase-locked to `firstSlotT`, at 30 fps with 10 ms jitter. These frames go through the **real** core pipeline and feedback.
   - **Pass:** the results heading shows within 30 s, score ≥ 95, exactly one tip.
   - **Variants:** `bpm=72` → tip text contains "slow"; `occlude=0.5` → "We lost sight of your hand" and no score.

**"Done when" for S7** (PLAN: "a beginner finishes it and sees the feedback"):
1. All of the above pass in CI.
2. 5 beginners who are not the developers, given only the URL on their own laptop: ≥ 4 reach the results screen within 5 minutes of opening the page, and ≥ 4 can say the tip back in their own words.
3. The median time from Start camera to the framing screen is ≤ 20 s on home Wi-Fi.
4. No video leaves the device: the DevTools network log during a lesson shows only app and model files.
5. Ask the IRB contact whether this informal usability test needs approval (minors, no recording kept) **(verify)**.

## 10. Schedule (8–10 h/week)

> **Schedule.** The months in this section are the council draft. **The schedule that counts is [README §6](README.md#6-milestones)**, which moves S1, S4, S4b, S6 and S5 after the pilot and sets the freeze tags (D17, D30). The hours and "Done when" criteria still apply.
> **L5 applies:** R1–R6 (the refactor of the old monolith) are cut from the study path. The research page is built fresh in `src/research/` and the lesson in `src/app/`; R0 and the R7 metronome and clock map stay before the pilot.

| When | Work | h |
|---|---|---|
| Jan wk 1 (S0) | R0 hand fix, settings, font/feedback cleanup → **30 Jan demo uses the right hand** | 5 |
| Jan wk 2–4 (with S1/S2) | R1–R4. Order: R0 → S1 (core move, no UI) → R1–R4 (UI only) → S2 (rVFC loop lands inside the capture layer) | 11.5 |
| Feb (with S3–S4) | R5, R6 (flavour split, hub reader slot), R7 (metronome, clock map, camera errors, model progress) | 15 |
| Feb | Trial-runner panel and IMU setup card inside [part 03](03-logger-replay.md)'s `ResearchSession.jsx` (D35: one component, owned and counted by 03, 5 + 6 h) | 6 |
| **Mar: freeze** | Tag `prereg-v1.0`; the research build is built from the tag ([part 08](08-deploy.md) §6 gives the commands). On `main`, a CI rule fails any PR that changes the **recording path** (`src/logger/**`, `src/research/**`, `src/core/schema/**`, `src/core/runner.js`, the live parts of `src/capture/**`, `protocol-v1.json`) without the label `study-change`. Detector, replay and analysis code stays open until `study-v1.0` (D37). | 1 |
| Apr–mid May | No app work (sessions, annotation, analysis) | 0 |
| Jul (S7, moved by L9) | Home and first visit, privacy, support (3); framing check (5); demo and ghost (4); count-in and trial (3); results replay (7); core/feedback + tests (7); a11y pass (3); Playwright E2E (5); 5 beginner tests and fixes (5) | 42 |

**Total** ≈ 80.5 h (74.5 h without the research panel, which README §7.1 counts under 03), of which 42 h fall in July. *Reconciled (D34):* lever L9 is taken now, so the lesson no longer competes with the test-set run and the write-up in June. The cost: the lesson isn't ready for the THINK final presentation; show the S0 app and the study results there.

**Cut order if July slips:**
1. Replay animation (keep the static plot).
2. The lighting check (advisory text only).
3. Pre-emption in the hysteresis (keep "stick until released").
4. The synthetic E2E variants (keep the smoke test and one 80 BPM run).

**Pull forward:** the framing check helps position pilot participants and can be built in March if the pilot shows a need.

S7 adds only new files: `views/Lesson*`, `core/feedback`, `core/framing`. It changes no frozen detector, so `ALGORITHM_VERSIONS` entries used for study data stay valid.

## (a) Interfaces this part needs from other parts

1. **Camera pipeline:**
   - `createCameraSource({ constraints, modelBaseUrl, manifest, onProgress, signal })` → `{ video, start(), stop(), onFrame(cb(FrameRecord, rawResults)), stats(): { fps, dropped, inferMsMedian }, settings }`;
   - it must use the blob-URL `locateFile` pattern from E3b (or accept my prefetched URLs);
   - it must rethrow `getUserMedia` errors untouched, so `err.name` survives;
   - it must throw a `ModelLoadError` with `cause` for download and initialise failures;
   - it must export `MODEL_MANIFEST` (file names + bytes, per pinned version).
2. **Core (02):**
   - `createPipeline({ beatHand, ...algo })` → `push(FrameRecord) → events`, `state()` → `{ bpm, intensity, beatHandSeen, expressiveHandSeen }`, plus reported latency;
   - `bodyFrame(pose, aspect)` → mid-shoulder origin and a shoulder-width unit (camera-only body units);
   - `core/testing/syntheticConductor({ bpm, meter, beatHand, fps, jitterMs, occlusion, seed, startT })` → FrameRecord iterator;
   - acceptance of `core/landmarks/handRoles.js`, `core/framing/`, `core/feedback/` in the layout.
3. **Features (05):**
   - `computeTrialFeatures({ frames, beats, slots, lesson, beatHand, units: "shoulderWidth" })` → `{ tempoBpm, tempoBpmClick, tempoBpmSilent, steadinessCv, sharpness, patternDistance, reboundRatio, strokeHeight, valid }`;
   - `patternTemplate({ meter, beatHand })` in the same units, with ictus indices.
4. **Statistics (06):**
   - `reference-44.json`: experienced p10/p25/p50/p75/p90 per feature, computed with the **camera-only, 30 fps, shoulder-width** variant on 4/4 trials;
   - per-feature trial-to-trial SD (sets the hysteresis margin);
   - an `enabled` flag per dimension (§6 honesty rule);
   - σ_cam (camera-only per-beat SD at 30 fps) for `tolMs`.
5. **Logger:** `createSessionLogger()` with `start(meta)`, `logFrame`, `logImu`, `logEvent`, `stop()`, `stats()`; it accepts my event types (§7).
6. **Hub reader / fusion (S3):** `createHubReader()` → `{ connect, disconnect, status, stats, onSample }`; research only.
7. **Deploy/build (08):**
   - the `REACT_APP_FLAVOUR` / `REACT_APP_E2E` scripts and the CI grep check;
   - the pinned model base URL and long-cache headers;
   - `Permissions-Policy: camera=(self), microphone=(), serial=(), usb=()`;
   - a CSP that allows the model host;
   - **no analytics** (the privacy line depends on it);
   - `PUBLIC_URL` / `homepage`;
   - Playwright in CI.

## (b) Interfaces this part provides

- `useSettings()`: `{ beatHand, handChosen, theme, clickVolume }` with dispatch actions `setBeatHand`, `setTheme`, `resetData`; key `maestro.settings.v1`.
- `handRoles(beatHand)` (pure, in `core/landmarks`).
- `useConductingPipeline()` contract (§2).
- `createLiveStore` / `useLive`.
- `useHashRoute()` and route paths `/`, `/lesson`, `/virtual`, `/live`, `/setup`, `/research` (research build only).
- `createClockMap(ctx)` → `{ sample, perfOf, ctxOf, quality }`.
- `createMetronome(ctx, clockMap)` → `scheduleTrial({ bpm, meter, countInBeats, clickBeats, silentBeats, startDelayS }) → { c0, firstSlotT, clicks: [{ k, ctxTime, t, accent, audible }], cancel() }`.
- `core/feedback`: `assignBeatsToSlots`, `scoreSlots`, `chooseTip`, `summarizeTrial`, `TIP_TABLE`, `FEEDBACK_VERSION`.
- `core/framing`: `createFramingMonitor({ aspect })` → `push(frame, light) → { checks, hint, values }`.
- `mapCameraError(err)` → `{ code, title, fix }`.
- Trial-runner events `trial.start`, `metronome.click`, `audio.clockMap`, `trial.end`, `trial.redo` (§7).
- The research-gating convention (`src/research/`, inline `process.env` checks).

## (c) Open questions and disagreements with PLAN.md

1. **Score vs PLAN §11** ("compare a beginner's features with the experienced range"). I keep that comparison for choosing tips, but the headline score is timing only. Six experienced conductors are too few for percentile-style scores, and a beats-on-time count can be explained honestly.
2. **Units.** Public users have no tape measure, so app features use MediaPipe shoulder width. Reference ranges are only valid if 05 and 06 compute them in those units, from camera-only data at 30 fps. That is extra analysis work in May.
3. **80 BPM is not a study tempo.** Ranges come from 4/4 at 60, 90 and 120, pooled. That is fine for tempo-normalised features (CV, S, rebound ratio, phase-aligned pattern distance). Stroke height depends on tempo, so it must be interpolated or the size thresholds kept provisional.
4. **The clarity tip may not ship.** Camera-only sharpness at 30 fps may fail ICC ≥ 0.5, and PLAN's S uses IMU acceleration. If it fails, the tip order skips clarity.
5. **New directories** for the shared contract: `src/core/framing/`, `src/core/landmarks/handRoles.js`, `src/research/`, `e2e/`.
6. **Today's default sensor source.** Virtual and Live currently need the wrist sensor to track. That is not listed in PLAN §7 and is fixed in R6. If the demo on 30 Jan has no sensor, apply the camera-only default early (one line in R0).
7. **June workload** (42 h) competes with the write-up. Building the lesson's shared parts (metronome, camera errors, progress) before the freeze moves about 10 h out of June. The cut list is in §10. *Resolved (D34): the lesson moves to July.*
8. **IRB:** do beginner usability tests of the public app need approval (minors, nothing recorded)? Ask with the §15 questions.
9. **(verify):**
   - `getOutputTimestamp` and `outputLatency` in Safari and Firefox;
   - Bluetooth latency reporting;
   - whether legacy Holistic needs WebGL2;
   - rVFC on a detached `<video>` in Safari and Firefox (verified only in Chrome 158);
   - all framing thresholds;
   - tip thresholds marked provisional.
