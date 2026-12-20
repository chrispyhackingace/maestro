# 01 · Camera pipeline: webcam → `FrameRecord`s, live and offline

Part 01 of the [software plan](README.md). Scope: everything from the webcam to a stream of timestamped `FrameRecord`s that `src/core` consumes, both live and from a recorded video.

**Evidence used.** I ran small experiments in headless Chromium 158 with a fake camera. The scripts and raw results are in the council's experiment folder `work-camera` (session scratch space, not in the repo) (`www/*.html` pages, `scripts/*.js` runners, `rec/`, `raw-*.json`). Headless Chromium has no real camera and no GPU, so **all timing numbers below are for the code paths, not for real hardware**. Anything about real cameras is marked **(verify)**.

## 0. Decisions

1. **Frame loop on `requestVideoFrameCallback` (rVFC).** `t = metadata.captureTime`. Fallback order: `presentationTime`, then `performance.now()`. Never use `expectedDisplayTime` or the callback's `now` argument (§1.2). Contract change: the `tSource` values become `'captureTime'|'presentationTime'|'now'|'pts'`.
2. **Call `send()` inside the rVFC callback, and only when nothing is in flight.** A `<video>` read 5 ms later already returns a newer frame in 234 of 237 cases (§1.4). Do one warm-up `send()` first, because the first `send()` read the wrong frame.
3. **Study and June app: keep legacy `@mediapipe/holistic` at exactly `0.5.1675471629`, self-hosted** (about 30 MB of files), with `smoothLandmarks: false` and `selfieMode: false`. Moving to tasks-vision `PoseLandmarker` + `HandLandmarker` in a worker is an optional step after June, behind the same `poseRunner` interface.
4. **Handedness is settled.** With raw getUserMedia frames and `selfieMode: false`, `rightHandLandmarks` is the subject's **right** hand. I checked this in the code and by experiment (§5). Maestro's current `dominantHand: "left"` therefore beats with the left hand. Fix: `beatHand: 'right'`.
5. **Body frame:** pixel-isotropic image landmarks in **shoulder-width units (SWU)**, origin at the smoothed mid-shoulder, **u = toward the subject's right, v = up**. The shoulder width is a **10 s** running median, not 2 s (§6). Use `poseWorld` for logging only.
6. **Holistic will not run at 60 fps live on a typical laptop.** Record `video.webm` alongside, then rebuild a full-rate `frames.full.jsonl` offline. Decode every frame with WebCodecs through `mediabunny`. Do not play the video back or seek it. This is tested end to end (§7).
7. **The MediaRecorder timeline maps exactly onto capture time.** PTS = captureTime − captureTime(first recorded frame), with a residual SD of 0.27 ms. One offset per session, found by matching landmarks (§7.3).
8. **The 30 fps condition comes from re-running MediaPipe on time-binned alternate frames**, in two phases. Do not subsample the 60 fps landmarks. Report it as an upper bound for a real 30 fps webcam (§7.5).

---

## 1. The frame loop on `requestVideoFrameCallback`

### 1.1 Metadata fields

Spec: WICG video-rvfc (fetched 2026-12-20). "Observed" means headless Chromium 158 with a fake camera, in 3 runs of 4 s each at 30 and 60 fps.

| Field | Spec meaning | Observed for a getUserMedia camera | Use |
|---|---|---|---|
| `captureTime` | When the camera captured the frame (local source) | **Present**, on the `performance.now()` timeline. Frame-to-frame Δ = 16.67 ms median (15.1–18.3) | **`t`** |
| `presentationTime` | When the browser submitted the frame for composition | Present. Always captureTime + 0.3–2.3 ms (SD 0.1–0.2 ms), not snapped to vsync | Fallback 1 |
| `expectedDisplayTime` | Expected vsync time | Present. **Snapped to vsync**: SD of (expectedDisplayTime − captureTime) is 6.1 ms at 30 fps | Don't use for `t` |
| `mediaTime` (s) | PTS of the frame | Present and **non-zero** for a live stream. Equals (captureTime − constant) with zero drift | Log it. A jump means the stream restarted |
| `presentedFrames` | Count of frames submitted | Present, increases by 1 per frame | Counting dropped frames |
| `width`, `height` | Frame size in media pixels | Present | `w`, `h` |
| `processingDuration` | Decode time | **Absent** (camera frames aren't decoded) | — |
| `receiveTime`, `rtpTimestamp` | WebRTC only | **Absent** | — |
| callback arg `now` | Start time of the rendering step | Can be **before** captureTime (median −5.5 ms in one run) | Don't use |

**Browser support** (MDN browser-compat-data 8.1.14):

| Browser | rVFC | `captureTime` for getUserMedia |
|---|---|---|
| Chrome / Edge | 83+ | Yes in Chromium 158 headless. Real webcams: **(verify)** on the study laptop |
| Safari | 15.4+ | **(verify)**. Assume absent; fall back to `presentationTime` |
| Firefox | 132+ (Oct 2024) | **(verify)**. Assume absent |

Research sessions run in Chrome only, because Web Serial is Chrome/Edge only. A study session is valid only if **100% of frames have `tSource === 'captureTime'`**. The public app accepts any `tSource`.

### 1.2 Picking `t` (pure, so Jest can test it)

```js
// src/capture/frameTime.js — pure: no DOM
/** @returns {{tAbs:number, tSource:'captureTime'|'presentationTime'|'now'}} ms on the performance.now() timeline */
export function pickFrameTime(meta, perfNowAtCallback) {
  if (Number.isFinite(meta.captureTime) && meta.captureTime > 0) return { tAbs: meta.captureTime, tSource: 'captureTime' };
  if (Number.isFinite(meta.presentationTime) && meta.presentationTime > 0) return { tAbs: meta.presentationTime, tSource: 'presentationTime' };
  return { tAbs: perfNowAtCallback, tSource: 'now' };
}
```
`FrameRecord.t = tAbs − originPerfMs`. Here `originPerfMs` is the `performance.now()` value at session start, which the logger stores in `session.json`.

Why `presentationTime` beats `expectedDisplayTime`: both run later than the capture by an offset, and a constant offset is removed later as bias (PLAN §10). What can't be removed is scatter. `expectedDisplayTime` adds up to about ±8 ms of vsync-snapping scatter. `presentationTime` added 0.1–0.2 ms SD in the experiment.

### 1.3 The loop (one `send()` in flight, latest frame wins)

```js
// src/capture/frameLoop.js — browser only
import { pickFrameTime } from './frameTime.js';

/** Calls onFrame(frame, tAbs) for the newest frame whenever the previous call has settled. */
export function startFrameLoop(video, onFrame, { originPerfMs }) {
  const stats = { callbacks: 0, processed: 0, busySkips: 0, missedPf: 0, nonMonotonic: 0, errors: 0 };
  let handle = 0, busy = false, stopped = false, prevPf = null, prevT = -Infinity, i = 0;

  function onVideoFrame(_now, meta) {
    if (stopped) return;
    handle = video.requestVideoFrameCallback(onVideoFrame);       // re-arm first
    stats.callbacks++;
    if (prevPf !== null) stats.missedPf += Math.max(0, meta.presentedFrames - prevPf - 1);
    prevPf = meta.presentedFrames;
    if (busy) { stats.busySkips++; return; }                     // a send() is still running

    const { tAbs, tSource } = pickFrameTime(meta, performance.now());
    if (!(tAbs > prevT)) { stats.nonMonotonic++; return; }       // MediaPipe needs increasing timestamps
    prevT = tAbs; busy = true;
    const frame = { i: i++, t: tAbs - originPerfMs, tSource, mediaTime: meta.mediaTime,
                    presentedFrames: meta.presentedFrames, w: meta.width, h: meta.height };
    // onFrame MUST start reading the video synchronously (see 1.4). Don't await anything before send().
    onFrame(frame, tAbs)
      .then(() => stats.processed++, (e) => { stats.errors++; console.error(e); })
      .finally(() => { busy = false; });
  }
  handle = video.requestVideoFrameCallback(onVideoFrame);
  return { stats, stop() { stopped = true; video.cancelVideoFrameCallback(handle); } };
}
```

The caller (`src/capture/liveCamera.js`):
```js
await runner.warmup(video);                       // one discarded send(); see 1.4
const loop = startFrameLoop(video, async (frame, tAbs) => {
  const r = await runner.process(video);          // send() starts inside the rVFC callback
  const rec = { ...frame, inferMs: r.inferMs, tArr: performance.now() - originPerfMs,
                pose: r.pose, poseWorld: r.poseWorld, rightHand: r.rightHand, leftHand: r.leftHand };
  logger.writeFrame(rec);                         // the logger, part 03
  const events = pipeline.pushFrame(rec);         // core (via core/runner.js, which adds k and trial)
  overlay.draw(rec, events); uiStore.offer(rec, events);
}, { originPerfMs });
```

### 1.4 Reading the right frame (tested)

The clip's top-left block encodes the frame index as brightness (`work-camera/www/framematch.html` (council experiment, not in the repo)). Results:

| Read the `<video>`… | Got the frame the metadata describes |
|---|---|
| synchronously in the callback | 237/237 |
| after one microtask | 237/237 |
| 5 ms later | **3/237** (all others were newer frames) |
| from `new VideoFrame(video)` made in the callback, read 40 ms later | 79/79. Its `timestamp` (µs) equals `mediaTime` exactly |

Legacy `holistic.send()` uploads the texture only after awaiting its internal promises. With nothing pending, those are microtasks, so the frame is correct. In the loop test (`loop.html`), 10 of 11 frames were correct. **The first `send()` read a newer frame**, because the first call does real async graph setup (7.6 s with software GL). Hence `warmup()`: one `send()` of the live video whose result is thrown away.

`tasks-vision.detectForVideo()` is synchronous, so it is correct by construction.

### 1.5 Counting dropped frames, and `inferMs`

There are three different losses. Report each one per trial:

| Loss | How to see it |
|---|---|
| Camera didn't deliver the frame (low light, USB) | Gaps in `video.webm` PTS > 1.5 × the frame interval |
| Compositor gave no callback (display rate, busy main thread) | `presentedFrames` jumps (`stats.missedPf`) |
| We were still busy with inference | `stats.busySkips` |

Check: in the experiment, `presentedFrames` jumps matched real skipped source frames (frame-index brightness steps of 2 frames). With a simulated 25 ms inference per frame, 106 of 237 frames were missed and the counter caught them.

`inferMs` = `performance.now()` after `send()` resolves minus `performance.now()` just before it. The `onResults` callback runs before `send()` resolves; I checked this. `tArr` (session ms; the logger's name for it, [part 03](03-logger-replay.md) §1.3) gives the live latency `tArr − t`. This is a proposed contract addition.

Pitfalls:
- rVFC runs at most at the display rate. Even with an idle main thread, a 60 fps camera on a 60 Hz display missed 0–9 callbacks per 4 s.
- rVFC stops when the tab is hidden. Log `visibilitychange` as an event. MediaRecorder keeps recording, so the offline path recovers the frames.

---

## 2. getUserMedia constraints, read-back, locking

```js
// src/capture/cameraSource.js
export async function openCamera({ deviceId, width = 1280, height = 720, fps = 60 } = {}) {
  const stream = await navigator.mediaDevices.getUserMedia({ audio: false, video: {
    deviceId: deviceId ? { exact: deviceId } : undefined,
    width: { ideal: width }, height: { ideal: height }, frameRate: { ideal: fps },
    resizeMode: { ideal: 'none' },        // a native camera mode; no browser crop/scale/decimation
  }});
  const track = stream.getVideoTracks()[0];
  const capabilities = track.getCapabilities?.() ?? {};
  const locked = await lockControls(track, capabilities);
  return { stream, track, capabilities, locked, settings: track.getSettings(), label: track.label };
}
export async function lockControls(track, caps, { exposureTime = 80 /* 100-µs units = 8 ms */ } = {}) {
  const want = {};
  if (caps.exposureMode?.includes('manual') && caps.exposureTime) {
    want.exposureMode = 'manual';
    want.exposureTime = Math.min(caps.exposureTime.max, Math.max(caps.exposureTime.min, exposureTime));
  }
  if (caps.focusMode?.includes('manual')) want.focusMode = 'manual';
  if (caps.whiteBalanceMode?.includes('manual')) want.whiteBalanceMode = 'manual';
  if (!Object.keys(want).length) return { ok: false, reason: 'camera exposes no manual controls' };
  try { await track.applyConstraints({ advanced: [want] }); return { ok: true, want, after: track.getSettings() }; }
  catch (e) { return { ok: false, reason: String(e) }; }
}
```
- Use `ideal`, not `exact`. Then read back and log `settings`, `capabilities`, `label` and `locked` in `session.json.camera`. The 30 fps laptop case is the same call: the camera simply returns 30.
- **`settings.frameRate` is the configured mode, not the delivered rate.** Measure the real rate from the median `captureTime` Δ on the camera-check screen (§10, C0.3).
- **Locking works in Chrome only where the platform exposes it.** On the fake camera, `exposureMode: 'manual'` with `exposureTime` 50→80 applied without error (`lock.html`). On real webcams this depends on OS and driver: Windows and Linux usually work, macOS is often missing **(verify on the study laptop)**. Firefox doesn't support these constraints. `exposureTime` is in **100 µs units** (W3C Image Capture spec).
- **Why it matters.** In a dim room, auto-exposure lengthens the exposure past 16.7 ms. The camera then silently drops to 30 or 15 fps and blurs the fast downbeat. An 8 ms exposure at 60 fps needs the LED panels. Where locking isn't available, bright light keeps auto-exposure short. Either way, the camera check must show **≥ 58 fps measured** before a session.
- **Resolution vs cost.** The pose model works on a 256×256 crop and the hand model on 224×224 crops. Resolution mostly helps the hands: at 2.5 m a hand is about 70 px tall at 720p and about 35 px at 360p. Use **1280×720 at 60**. The extra cost is the texture upload and the video encoder, not inference. Don't go higher.

---

## 3. MediaPipe choice

What is installed: legacy `@mediapipe/holistic` 0.5.1675471629 (last release Feb 2023, unmaintained) and `@mediapipe/tasks-vision` **1.0.1** (pinned by the lockfile). tasks-vision is very active: 1.5.0 came out 2026-12-18, and there is a release candidate almost every day. `HolisticLandmarker` exists in 1.0.1 (`vision.d.ts:1053`) and **works**. It returned 33 pose, both hands and world landmarks in IMAGE and VIDEO mode on CPU (`tasks.html`, `tasksloop.html`). The GPU delegate couldn't be tested here (no GPU).

| | A: legacy Holistic (pinned, self-hosted) | B: tasks `HolisticLandmarker` | B′: tasks `PoseLandmarker` + `HandLandmarker` |
|---|---|---|---|
| Already integrated | Yes | No (6–10 h) | No (8–12 h) |
| Timestamps | None we can set. The inner solution has `send(a, b)`, but the exported wrapper is `send=function(a){…h.send(a)…}`, so a 2nd argument is dropped (checked in the installed `holistic.js` by the red team). MediaPipe uses its own clock internally; with `smoothLandmarks: false` that doesn't matter, and we never use its timestamps. | `detectForVideo(frame, tMs)` | same |
| Smoothing control | `smoothLandmarks: false` | **None in the JS API.** The `LandmarksSmoothingCalculator` is in the wasm, presumably on in VIDEO mode **(verify)** | same |
| World landmarks | Yes, but under the obfuscated key **`results.za`** | `poseWorldLandmarks` | same |
| Face mesh | Always runs (extra cost) | Always runs | Not run |
| CPU cost here (4 vCPU, no GPU) | n/a (software GL ≈ 450 ms) | 100 ms/frame | pose-full 45 ms (+ hands) |
| Worker / `VideoFrame` input | No (main thread only, needs `window`) | Yes | Yes |
| Download, self-hosted | **30.1 MB** | 11.8 MB wasm + 13.7 MB model = 25.5 MB | 11.8 + 9.4 + 7.8 = 29 MB |
| Maintenance | Frozen (no fixes, but nothing moves) | Active (pin exact; re-validate on every bump) | same |

**Recommendation.**
- **Study: A.** It is already wired in. It lets us turn off smoothing, it takes our timestamp, and it is frozen, so the git-tagged study pipeline can't change under us.
- **Public app in June: A as well.** One pipeline to validate.
- **After June (optional, as PLAN §12 already says):** B′ in a Web Worker, so inference leaves the main thread. B′ rather than B because there is no face cost.
  - Assign hands to pose wrists by nearest distance; don't trust the handedness labels.
  - Accept the switch only if replaying 3 pilot sessions through B′ (via the reprocess page) changes camera beat bias by < 5 ms and scatter by < 10%.
  - Pitfall: tasks hand landmarks report `visibility: 0`. The current `pointVisible()` would treat them as invisible.

**Self-hosting A** (S0). Pin `"@mediapipe/holistic": "0.5.1675471629"` (no caret). `scripts/copy-mediapipe.mjs` runs before `start`/`build` and copies these files from `node_modules` into `public/mediapipe/holistic/0.5.1675471629/`. Do not commit them.

| File | Bytes | Needed for complexity 1? |
|---|---|---|
| `holistic.binarypb` | 1,741 | yes |
| `holistic_solution_packed_assets_loader.js` | 9,786 | yes |
| `holistic_solution_packed_assets.data` (pose detector, hand, palm, face models) | 16,877,755 | yes (one blob, can't be trimmed) |
| `holistic_solution_simd_wasm_bin.js` + `.wasm` | 276,482 + 6,511,073 | yes |
| `pose_landmark_full.tflite` | 6,440,512 | yes (complexity 1 fetches this one) |
| `holistic_solution_wasm_bin.js` + `.wasm` | 276,477 + 6,400,002 | only without wasm SIMD. Ship them, never fetched by current browsers |
| `pose_landmark_heavy.tflite` / `_lite.tflite` | 27,709,200 / 2,819,824 | **no** |

Then set `locateFile: f => \`${process.env.PUBLIC_URL}/mediapipe/holistic/0.5.1675471629/${f}\``. That gives a versioned path, so it can be cached as immutable.

Deploy notes:
- `.wasm` must be served as `application/wasm`.
- No COOP/COEP headers are needed. Both libraries ran without cross-origin isolation (tested).
- getUserMedia needs HTTPS on the public domain.
- Delete `public/mediapipe/hands` (24 MB).
- Remove the unused `tasks-vision` dependency now and re-add it at an exact version if B′ happens.

---

## 4. `smoothLandmarks`: off for research and for the app

Turn it **off**, and smooth in core with time-based filters. Reasons:
- MediaPipe's velocity filter lags at the stroke reversal, which is exactly the ictus.
- The amount of lag depends on frame rate, so it would bias the 30 vs 60 fps comparison.
- It isn't tunable on the tuning set, and its state isn't replayable.
- With raw landmarks logged, any smoothing can be redone offline.

Cost: with smoothing off, the tracking crop follows raw landmarks and may jitter. Check it in S4 by reprocessing one pilot `webm` twice (on and off). Accept "off" if the beat-hand detection rate is at least 98% of the "on" rate. Record `smoothLandmarks` in `session.json`.

---

## 5. Handedness: `rightHandLandmarks` is the subject's right hand

**Code evidence.** In `holistic.js`, `rightHandLandmarks` is the graph stream `right_hand_landmarks`. Holistic crops each hand from the pose wrist (15 = left, 16 = right), not from a handedness classifier. `selfieMode` maps to `GlScalerCalculator.flip_horizontal`: the input image is flipped *before* inference.

**Experiment** (`holistic.html`, frontal photo `male_full_height_hands.jpg`, legacy 0.5.1675471629):

| Setting | Right shoulder 12 x | Left shoulder 11 x | `rightHand[0]` | Pose wrist it sits on |
|---|---|---|---|---|
| `selfieMode:false`, raw image | 0.397 | 0.636 | (0.247, 0.497), image-left | 16 RIGHT_WRIST (0.244, 0.493) |
| `selfieMode:true`, raw image | 0.363 | 0.601 | (0.397, 0.397) | 16 in **mirrored** coordinates. It is the hand that was LEFT above |

`selfieMode:true` gives exactly the same output as feeding a flipped image: coordinates are mirrored and the labels swap. tasks-vision 1.0.1 `HolisticLandmarker` matches the legacy `selfieMode:false` row.

**Conclusion.** getUserMedia frames are not mirrored. Maestro mirrors only in CSS (`ConductingCoach.css:77`, `scaleX(-1)`) and leaves `selfieMode` false. So `rightHandLandmarks` / pose 16 is the subject's right hand, and `BeatTracker({dominantHand:"left"})` beats with the left. PLAN §7's diagnosis is correct.

Rules:
1. Never set `selfieMode: true`.
2. All core coordinates are raw (unmirrored). Only screen mapping uses `x → 1 − x`.
3. Choose hands by `beatHand`, never by left/right text.

The S0 real-camera check is in §10.

---

## 6. Body units: `src/core/landmarks/bodyFrame.js` (pure)

**Formula.** Frame size w×h px; normalised landmark (x, y).
- Pixel point: P = (x·w, y·h). This corrects the aspect ratio, because MediaPipe normalises x by width and y by height.
- Shoulder sample: s(t) = |P₁₂ − P₁₁|, used only if both visibilities are ≥ 0.5.
- Scale: S(t) = median of s(τ) for t − 10 s < τ ≤ t. Require at least 15 samples, otherwise `settled: false`.
- Origin: O(t) = mid-shoulder, smoothed with a time-based EMA: k = 1 − exp(−Δt / 200 ms).
- Body coordinates of any point P (in SWU):
  - **u = (O_x − P_x) / S**, positive toward the **subject's right**
  - **v = (O_y − P_y) / S**, positive **up**
  - For a left-handed conductor, `outward = −u`.

> **Reconciled ([decision log](README.md#5-decision-log), D3).** Everything downstream of `bodyFrame.js` uses one convention, the **beat-hand frame**: `x = outward` (positive toward the beat-hand side, so `x = u` for a right beat hand and `x = −u` for a left one) and `y = v` (up), both in BU = shoulder width. `bodyFrame.js` returns `{x, y}` in that frame, given `beatHand` from `session.json`. Live code uses the causal 10 s median scale above; the features of [part 05](05-features.md) use the trial median, computed offline.

**Why 10 s, not 2 s.** Torso rotation during a pattern changes the projected shoulder width by a few percent, in time with the beat. A 2 s median partly follows it. At a hand 1.5 SWU from the origin, a 3% scale wobble is about 1.6 cm, which is the size of a small beat. A 10 s median is effectively constant at the taped floor spot and still follows real walking. The detector uses only `frame.t`, so it is deterministic and identical live and in replay.

```js
// src/core/landmarks/bodyFrame.js
export function createBodyFrame({ windowMs = 10000, minVis = 0.5, minSamples = 15, originTauMs = 200 } = {}) {
  const widths = []; let O = null, lastT = null, S = null;
  return { push(f) {
    const p = f.pose;
    if (p && p[11][3] >= minVis && p[12][3] >= minVis) {
      const a = [p[11][0] * f.w, p[11][1] * f.h], b = [p[12][0] * f.w, p[12][1] * f.h];
      widths.push([f.t, Math.hypot(a[0] - b[0], a[1] - b[1])]);
      const m = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
      const k = O === null ? 1 : 1 - Math.exp(-(f.t - lastT) / originTauMs);
      O = O === null ? m : [O[0] + k * (m[0] - O[0]), O[1] + k * (m[1] - O[1])]; lastT = f.t;
    }
    while (widths.length && widths[0][0] <= f.t - windowMs) widths.shift();
    if (widths.length) S = median(widths.map(w => w[1]));
    return S && O ? { S, O, settled: widths.length >= minSamples } : null;
  }};
}
export const toBody = (lm, f, bf) => [(bf.O[0] - lm[0] * f.w) / bf.S, (bf.O[1] - lm[1] * f.h) / bf.S];
```

**Hand point** (`src/core/landmarks/handPoint.js`, stateful, pure):
- Primary: the midpoint of hand landmarks 0 (wrist) and 9 (middle-finger knuckle). That is the back of the hand, where the IMU shell and the annotators' marker sit (PLAN §8, §13.4).
- Fallback: the mean of pose 16/18/20 (right side) or 15/17/19 (left side), plus a running offset learned (EMA in SWU) while both points are available. This avoids a jump when the hand model drops out.
- Output: `{u, v, src: 'hand'|'pose', vis}`, where `vis` is the pose wrist visibility. Fusion uses `vis` to gate (§10 of PLAN).

**Metres** (for sharpness A, PLAN §11):
- Once per room setup, hang a 1 m tape at the participant's taped spot and record `camera.pxPerMetre` in `session.json`.
- Then metres = SWU × S / pxPerMetre.
- A ±30 cm change in hand depth at 2.5 m gives about ±12% scale error. Note it as a limitation.

**`poseWorld`** (metres, origin at the hips, y down; legacy `results.za`): log it for Student A's elbow angle, but don't use it for beats. Its scale is a model estimate, not a measurement. Its origin is the hips, which are often poorly seen. Its x/y jitter is larger than the 2D image landmarks.

---

## 7. Throughput and the offline full-rate path

### 7.1 Reality

The 60 fps budget is 16.7 ms per frame for everything. Holistic runs pose, face and two hand models every frame. Here (CPU, 4 vCPU) it took about 100 ms in tasks-vision. On laptop GPUs it is probably 25–60 ms **(verify with the camera check, C0.3)**. **Plan for live at 15–30 fps.** The live path serves the app and the live-vs-replay check. The study's camera conditions come from the recording.

### 7.2 Recording (`src/capture/recorder.js`)
- Make a `MediaRecorder` on the same stream.
- Pick `video/webm;codecs=h264` if `isTypeSupported` says yes, else `vp8`. In the experiment, VP8 software encoding dropped frames under load (gaps of 64–170 ms) and H.264 dropped none.
- Set `videoBitsPerSecond: 8e6` and `start(1000)`.
- **Each 1 s chunk goes straight to disk through the logger.** 720p60 at 8 Mbps is about 60 MB/min, which would exhaust memory.
- Record `onstart` (session ms) and the mimeType.

### 7.3 Mapping the webm timeline to the session clock (tested)

Chrome writes timestamps in ms (time_base 1/1000). The file has **no Duration** (`ffprobe: duration=N/A`). In both codecs, **PTSₖ = captureTimeₖ − captureTime of the first recorded frame**:
- H.264: residual SD 0.27 ms, max 0.62 ms, 300/300 frames.
- VP8: SD 0.26 ms.

So one offset T0 per session is enough: `t = T0 + PTS − originPerfMs`. In my runs `onstart` came 13–16 ms after the first recorded frame (about one frame, and this will differ by machine), so it can't give T0 exactly. Find T0 with `alignRecording()`:

```
candidates c = round(t_live_i − PTS_k) for live frames i in the first 60 s, |c − onstart| < 1 s
score(c)     = median over live frames i of |handPoint_i − handPoint(frame with PTS = t_i − c, ±1 ms)|  (px)
T0           = argmin score;  then least-squares t_i = T0 + b·PTS_k on all matches
accept if    ≥ 95% of live frames match within 1 ms, residual SD < 1 ms, |b − 1| < 50 ppm
```
Cross-check: the LED flash time must come out the same from the live frames and from the reprocessed frames. A real-camera check is in S4 **(verify that PTS comes from capture time on real webcams)**.

### 7.4 Reprocess (`/reprocess` page, `src/capture/reprocess.js`)

Decode **every** frame with WebCodecs via `mediabunny`. Don't play or seek the video: playback is tied to the clock and drops frames, and per-frame seeking on a webm without cues is slow and unreliable.

Tested here: all 300 of 300 H.264 frames and 253 of 253 VP8 frames were decoded. Timestamps were identical to `ffprobe`. Holistic ran on every frame, and the missing Duration was no problem.

```js
const input = new Input({ source: new BlobSource(webmFile), formats: ALL_FORMATS });
const sink = new VideoSampleSink(await input.getPrimaryVideoTrack());
for await (const s of sink.samples()) {
  const pts = s.timestamp * 1000; s.draw(ctx, 0, 0); s.close();      // canvas input for legacy Holistic
  const r = await runner.process(canvas);                              // same runner, same options as live
  out.write({ vi: vi++, t: T0 + pts - originPerfMs, tSource: 'pts', w, h, ...r, led: ledLuma(ctx, ledRoi) });
}
```
- Output: `frames.full.jsonl`. Then `frames.d30e.jsonl` / `frames.d30o.jsonl` (§7.5).
- The runner's `info` must equal `session.json.camera.pose`.
- Run it once per session and freeze the output. GPU results may not be bit-identical across runs **(verify)**. Node replay (S4) reads the frozen files, so replay stays deterministic.
- Cost: about 54k frames per 15 min of trials × ~40 ms ≈ 40 min per session on the laptop.
- `mediabunny` 1.66.8 is MPL-2.0 (file-level copyleft; fine to use unmodified). Pin the exact version.

Pitfalls:
- VFR: never assume 16.67 ms spacing; use PTS.
- Frames the encoder dropped are gone. Report them (§1.5).
- Rolling shutter: rows are read top to bottom over ≤ 16 ms, so the LED and the hand are captured at slightly different times. Put the LED at about hand height in the frame.
- Compression changes landmarks a little. Check that the median wrist difference between live and reprocessed versions of the same frame is < 1 px, and the 95th percentile < 3 px.

### 7.5 Is "30 fps = every other 60 fps frame" valid?

Yes, as a **controlled sampling-rate comparison** (same motion, same person, paired), with three conditions:
1. **Re-run MediaPipe** on the decimated frames. The tracker and the core filters must see 33 ms steps; dropping alternate rows from the 60 fps landmarks is not the same thing.
2. Decimate **by time, not by index**: keep the first frame in each 33.33 ms bin, which tolerates dropped frames. Bins are anchored at the PTS of the first frame of `video.webm` (PTS 0): `e` = bins [0, 33.33) ms and so on, `o` = bins offset by 16.67 ms. Use both as replicas.
3. **Report it as optimistic.** A real 30 fps webcam in an ordinary room exposes for up to 33 ms, so it has more blur than our 8 ms frames. It also has a different sensor and image processing. Optional: record 2 pilot trials with a real 30 fps webcam as a sanity check.

---

## 8. Overlay and React

Per frame, in `liveCamera.js` (outside React):
- `overlay.draw(rec)` draws on the `<canvas>` through a ref, in raw coordinates; CSS mirrors it.
- `uiStore.offer(rec, events)` keeps only the latest summary.

React reads `uiStore` with `useSyncExternalStore`. The store notifies **at most every 100 ms**, plus immediately on a beat event for the flash.

Remove the per-frame `setPointer` / `setHoveredQuadrant` / `setAnalysis` calls in `useMediaPipeConducting.js:384-497`; today they cause 20–60 renders a second. The beat flash toggles a CSS class through a ref.

The hook shrinks to: refs + `start()`/`stop()` + the store.

---

## 9. Testing without a camera (done here; repeatable)

Chromium flags: `--use-fake-ui-for-media-stream --use-fake-device-for-media-stream[=fps=60] --use-file-for-fake-video-capture=clip.y4m`. Add `--enable-unsafe-swiftshader` for WebGL. `chromium.launch({args})` worked with no other options.

`scripts/make-test-clip.sh` (ffmpeg) builds a 960×540 y4m at 60 or 30 fps (93 / 47 MB for 2 s, looped). It contains a moving person image and the **frame-index brightness block** (`geq` filter). Generate the clip at test time; don't commit it.

Observed:
- **rVFC fields:** `captureTime`, `presentationTime`, `expectedDisplayTime`, `mediaTime`, `presentedFrames`, `width`, `height`. `processingDuration`, `receiveTime` and `rtpTimestamp` were absent.
- **Rates:** 60 callbacks/s at 60 fps; 30/s when 30 fps is requested from a 60 fps file (Chrome decimates).
- **Fake device controls:** `getCapabilities()` lists `exposureMode`, `exposureTime`, `focusMode`, `focusDistance`, `frameRate`, `resizeMode`.
- **Frame identity and warm-up:** as in §1.4.
- **MediaRecorder mapping:** as in §7.3.
- **mediabunny decode:** as in §7.4.
- **Handedness:** as in §5.

Headless results may differ from real cameras: there is no real exposure, USB or GPU, and the display is virtual.

Repo tests, `e2e/camera.e2e.mjs` (Node + `playwright` as a pinned devDependency). Pass criteria:
- 100% `tSource === 'captureTime'`.
- Frame identity 100% after warm-up (≥ 20 frames).
- `t` strictly increasing.
- `processed + busySkips + missedPf` = `presentedFrames` span.
- Recorder ↔ live residual SD < 1 ms.
- Reprocess frame count = webm frame count.

Pose-dependent tests use a short clip of a team member, stored outside the repo. The MediaPipe sample images have an unclear licence.

---

## 10. Files, functions, steps

> **Schedule.** The months in this section are the council draft. **The schedule that counts is [README §6](README.md#6-milestones)**, which moves S1, S4, S4b, S6 and S5 after the pilot and sets the freeze tags (D17, D30). The hours and "Done when" criteria still apply.

**Files**
- `src/capture/`:
  - `frameTime.js`: `pickFrameTime`
  - `cameraSource.js`: `openCamera`, `lockControls`, `listCameras`
  - `frameLoop.js`: `startFrameLoop`
  - `poseRunner.js`: `createHolisticRunner({base, modelComplexity, minDetectionConfidence, minTrackingConfidence})` → `{info, warmup(src), process(src) → {inferMs, pose, poseWorld, rightHand, leftHand}, close}`. It converts MediaPipe objects to plain rounded arrays (x, y to 5 decimals, z to 4, visibility to 3) and reads `poseWorld` from `za`.
  - `recorder.js`: `startRecording(stream, {onChunk})`
  - `liveCamera.js`: wiring
  - `overlay.js`: `drawOverlay`
  - `uiStore.js`
  - `reprocess.js`: `reprocessSession(dirHandle, {mode:'full'|'d30e'|'d30o'})`
- `src/core/landmarks/`:
  - `bodyFrame.js`: `createBodyFrame`, `toBody`
  - `handPoint.js`: `createHandPoint({beatHand})`
- `src/core/sync/alignRecording.js`: pure, §7.3
- `scripts/copy-mediapipe.mjs`, `scripts/make-test-clip.sh`, `e2e/camera.e2e.mjs`

**Steps**

| # | Milestone | Work | h | Done when |
|---|---|---|---|---|
| C0.1 | S0 | Pin and self-host Holistic; delete the CDN URL and `public/mediapipe/hands` | 2 | The app tracks with `cdn.jsdelivr.net` blocked in DevTools; ≤ 31 MB of MediaPipe fetched; heavy/lite never requested |
| C0.2 | S0 | `beatHand: 'right'` default; diagnostics say "Beat hand"; `tracking` uses the beat hand (today `ConductingCoach.jsx` checks `leftHandDetected`) | 2 | Real camera: raising the right hand lights "Beat hand (right) visible"; 20 right-hand strokes give ≥ 18 beats; 20 left-only strokes give ≤ 2 |
| C0.3 | S0 | Camera-check view: settings, capabilities, lock result, measured fps (from `captureTime`), missed %, `inferMs` median/p90 | 3 | Numbers from the study laptop plus 1 other laptop over 60 s, pasted in the lab notebook; answers §7.1 |
| C1.1 | S1 | `bodyFrame.js`, `handPoint.js` + Jest tests | 5 | The same skeleton at pixel scales 1.0 and 0.5 gives identical (u, v) to 1e-9; hand above the shoulder gives v > 0, subject-right gives u > 0; one outlier frame moves S by < 1%; 300 ms of missing pose doesn't reset S; two runs bit-identical |
| C1.2 | S1 | `frameTime.js` + tests | 1 | All 3 fallbacks covered |
| C2.1 | S2 | `cameraSource.js` | 3 | `session.json.camera` holds settings, capabilities, lock result and label |
| C2.2 | S2 | `frameLoop.js` + warm-up | 3 | e2e identity 100%; stats add up exactly |
| C2.3 | S2 | `poseRunner.js` (`smoothLandmarks: false`) | 3 | `FrameRecord`s validate against `core/types.js`; `poseWorld` present |
| C2.4 | S2 | `recorder.js` (H.264 → VP8, 1 s chunks to the logger) | 2 | A 10-min real session: webm PTS gaps > 25 ms in < 0.1% of intervals; memory flat |
| C2.5 | S2→Feb | Overlay + `uiStore` + thin hook | 5 | React renders ≤ 12/s (Profiler) while tracking |
| C2.6 | S2→Feb | e2e harness (§9) | 4 | `npm run e2e` passes headless |
| C2.7 | S2 | Real-hardware 10-min session | 2 | Every camera frame is accounted for: in `frames.jsonl` or counted as skipped, and present in the webm; Python loads both |
| C4.1 | S4 | Reprocess page (full, d30e, d30o) | 6 | Frame count = `ffprobe` count; ≤ 3× real time on the laptop |
| C4.2 | S4 | `alignRecording` + LED luma | 4 | Criteria in §7.3 met on 2 real sessions; LED time agrees between live and reprocessed within 1 ms |
| C4.3 | S4 | Smoothing on/off check (§4); live vs reprocessed landmark check (§7.4) | 2 | Thresholds met, or a documented decision |

**Calendar.**
- About 36 h of camera work lands in January (C0–C2). That is the whole January budget at 8–10 h/week, before any core or logger work.
- So **C2.5 and C2.6 move to early February**, alongside S3–S4.
- C4.1 (the reprocess page) is needed in March for the S6.2 beat-point check ([part 04](04-fusion.md)); C4.2–C4.3 can follow in May (README §6).

---

## (a) Interfaces this part needs from other parts
1. **Logger:**
   - `logger.writeFrame(rec)`, `logger.writeEvent(ev)`, `logger.writeVideoChunk(blob)` (streamed to disk).
   - `originPerfMs` and `performance.timeOrigin` in `session.json`.
   - A session folder handle that the reprocess page can open and write `frames.full.jsonl` / `frames.d30e.jsonl` / `frames.d30o.jsonl` into.
2. **Core pipeline:** `pipeline.pushFrame(frameRecord) → OutEvent[]` (D2).
   - It must handle **irregular frame spacing** (live 15–30 fps, with jitter) and never assume a fixed fps.
   - Its filters must be time-based.
3. **Sync (clock fit, [part 04](04-fusion.md)):**
   - The LED ROI definition (session setup).
   - It consumes the `led` field to find the LED flashes in the webcam frames (the camera side of the `led.flash` trains).
4. **App:** `beatHand` setting, camera choice, and a research-mode switch (recording on/off).
5. **Stats/fusion:** agreement on which frames file defines each camera condition (see (c)1).

## (b) Interfaces this part provides
- **`FrameRecord`**, with these changes to the contract:
  ```
  { i | vi, t, tSource: 'captureTime'|'presentationTime'|'now'|'pts', mediaTime?, presentedFrames?, w, h,
    inferMs, tArr?, pose: [[x,y,z,vis]x33]|null, poseWorld: [[x,y,z,vis]x33]|null,
    rightHand: [[x,y,z]x21]|null, leftHand: [[x,y,z]x21]|null, led?: 0..255 }
  ```
  - Hands have no visibility; a hand is present when its array isn't null.
  - `i` = live sequence number; `vi` = frame index in the video file. (`k` is the logger's global arrival counter, [part 03](03-logger-replay.md) §1.2; it is not a frame index.)
- **Files:** `frames.jsonl` (live), `frames.full.jsonl`, `frames.d30e.jsonl`, `frames.d30o.jsonl`.
- **`session.json.camera`:** `{label, settings, capabilities, locked, measuredFps, pose: runner.info, recorder: {mimeType, onstartT, T0}, pxPerMetre, ledRoi}`.
- **Core functions:**
  - `createBodyFrame()`, `toBody()`: SWU, u = subject's right, v = up.
  - `createHandPoint({beatHand})` → `{u, v, src, vis}`.
  - `alignRecording(live, full) → {T0, slope, residualSdMs, matchedFrac}`.
- **Per-trial QC numbers:** camera drops, compositor drops, busy skips, `inferMs` median/p90, live latency `tArr − t`.

## (c) Open questions and disagreements with PLAN.md
1. **§13.6 "replay as it arrived, with real dropouts" vs §3 "Camera at 60 fps".** On a typical laptop the live stream won't have 60 fps of landmarks.
   - I propose: pre-registered camera conditions come from `frames.full.jsonl` (60) and `frames.d30*.jsonl` (30), described as "all frames processed".
   - The live `frames.jsonl` is reported descriptively as "as run on this laptop".
   - IMU dropouts stay as they arrived.
   - *Adopted by the lead ([decision log](README.md#5-decision-log), D6). Replay of reprocessed frames uses a simulated arrival time `tArr = t + the session's median live latency`; IMU samples keep their logged `tArr`.*
2. **Contract change:** replace `tSource: 'expectedDisplayTime'` with `'presentationTime'` and add `'pts'` (evidence in §1.1). Add `tArr` (first called `doneT` here), `led` and `vi`. *(Adopted in the [contract](README.md#4-contract-v1).)*
3. **§12 S2 "Done when: saves every frame"** should read: "every camera frame is either processed or counted, and present in `video.webm`". The full-rate landmarks arrive in S4.
4. **§9 "lock the camera at 60 fps"** is not fully possible on every platform. Make it: lock exposure where supported, light the room, and **measure** ≥ 58 fps before each session.
5. **§10 camera beat point "lowest point of the wrist path".** I propose the back-of-hand point (midpoint of hand landmarks 0 and 9) to match the IMU shell and the annotators' marker. *Adopted ([decision log](README.md#5-decision-log), D4).*
6. **Still to verify on real hardware:**
   - `captureTime` on the study webcam;
   - exposure lock support;
   - real `inferMs`;
   - whether the webm PTS still comes from capture time;
   - GPU determinism of reprocessing;
   - Safari/Firefox `captureTime`.
