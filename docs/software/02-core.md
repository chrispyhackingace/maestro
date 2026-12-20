# 02 — `src/core` architecture and camera beat detection

Part 02 of the [software plan](README.md). Scope: the module system, the move from `src/motion` to `src/core`, `core/pipeline.js`, camera beat detector v2, beat-in-bar labelling, the synthetic stroke generator, tempo and dynamics ports, the test set-up. Everything marked **[tested]** was run in the council's experiment folder `work-02-core/app` (a copy of the sandbox with hard-linked `node_modules`; session scratch space, not in the repo). The prototype code there is about 750 lines and can be copied as the starting point.

## 0. Decisions in one list

1. **Module system:** `src/core/package.json` containing `{"type":"module","sideEffects":false}`, plain `.js` files, and an explicit `.js` extension on every import inside core. It works in CRA dev, CRA build, CRA Jest and plain Node 22 **[tested]**.
2. **One test runner per world:** CRA Jest for everything under `src/` (core tests use `/** @jest-environment node */`), and `node --test "tools/**/*.test.mjs"` for the replay CLI. [part 03](03-logger-replay.md) has made the same split.
3. **Camera beat detector v2** uses a zero-phase local quadratic fit on real timestamps, with windows that scale with the beat interval, not the frame count. The ictus is where the smoothed vertical velocity crosses zero from down to up, interpolated between samples. On synthetic strokes the bias goes from **+111…+140 ms (old, 30 fps) to under 2 ms**, and the timing SD roughly halves.
4. **Look-ahead latency** is about half a window plus 1.5 frames: **≈ 120–136 ms at 30 fps, 76–117 ms at 60 fps, ≈ 240 ms at 15 fps**. The emitted time is back-dated and correct. The event just arrives that much later.
5. **Beat-in-bar** comes from an online HMM over the known meter. The features are stroke drop and horizontal travel, and the transitions use the IBI ratio, so skipped beats are handled. Labels were 100% correct from bar 2 on synthetic data. The fallback is counting from the first downbeat. A wrong handedness setting breaks it (1.6% correct), so the app needs a mirror check.
6. **Synthetic generator** `core/testing/synth.js`: seeded mulberry32, 2/3/4 patterns, known ictus times, camera frames, FrameRecords, and a hand-IMU stream at 225 Hz as [part 04](04-fusion.md)'s extension point.
7. **`core/config.js` replaces `conductingConfig.js`.** Each module exports frozen `*_DEFAULTS`. `config.js` gathers them, `resolveConfig()` rejects unknown keys, and the config hash goes into `session.json`.
8. **PLAN S1's "within one frame" holds only for noise-free strokes.** With realistic landmark noise, slow legato strokes and half-size gestures have SDs of 20–45 ms. That is physics, not a bug. So "Done when" has two tiers (§8).

---

## 1. Module system: the working recipe [tested]

**Files**

```
src/core/package.json      {"type": "module", "sideEffects": false}   (no "name": avoids Jest haste clashes)
src/core/**/*.js           ESM, named exports, every relative import ends in ".js"
tools/replay/*.mjs         import { createPipeline } from "../../src/core/pipeline.js"
```

A component imports core like this: `import { createPipeline } from "../core/pipeline.js";`.

**What I ran** (CRA 5.0.1, webpack 5.106, Jest 27.5, Node 22.23):

| Check | Result |
|---|---|
| `npx react-scripts build`, and `CI=true` build (warnings become errors) | Compiled successfully. The core string is in `main.*.js`. |
| `react-scripts start` + headless Chrome `--dump-dom` | Page renders, core value present. React-refresh uses `__webpack_module__.hot`, so strict ESM is fine. |
| Prod build served + headless Chrome | Renders. |
| `CI=true npx react-scripts test --watchAll=false` | 34 tests pass, including private fields, generators, async iteration and `node:fs` in core tests. |
| `node tools/replay/x.mjs` | Runs as native ESM. No warnings. |
| `node --test "tools/**/*.test.mjs"` | Passes. **Pitfall:** `node --test tools/` (a bare directory) fails. Use the glob. |
| Golden JSON written by native Node vs recomputed under babel-jest | **Bit-identical** (`exact.test.js`). |

**Pitfalls found**

| Mistake | Webpack | Node | Jest |
|---|---|---|---|
| Import without `.js` inside core | **Build fails** ("fully specified") | `ERR_MODULE_NOT_FOUND` | **Passes silently** |
| No `src/core/package.json` | Works | Works with a `MODULE_TYPELESS_PACKAGE_JSON` warning (needs Node ≥ 22.7, verify) | Works |
| `"type":"module"` in the **root** package.json | Every extension-less component import breaks | — | — |
| JSON `import … with {type:'json'}` in core | Not supported by CRA's Babel (verify) | Needs attributes | — |

Jest misses the first mistake, so two guards are needed:
- **ESLint override** in `package.json` `eslintConfig.overrides` for `src/core/**/*.js`, excluding tests:
  - `import/extensions: ["error","ignorePackages"]`;
  - `no-restricted-globals`: `window, document, navigator, performance, localStorage, requestAnimationFrame`;
  - `no-restricted-properties`: `Math.random`, `Date.now`, `performance.now`;
  - `no-restricted-imports`: `react`, `react-dom`.
  
  CRA's build applies this override **[tested]**: a planted `Math.random()` failed the build.
- **`src/core/purity.test.js`** scans every core file. Each import must be relative, end in `.js` and resolve inside `src/core` **[tested: it catches `../../config/…`]**.

The CRA build only lints files the app imports, so add `"lint": "eslint --max-warnings=0 src/core tools --ext .js,.mjs"`. Don't lint all of `src` yet: the existing `App.test.js` has 3 lint errors.

**Scripts:**
```json
"test:ci": "react-scripts test --watchAll=false",
"test:node": "node --test \"tools/**/*.test.mjs\"",
"golden:update": "node tools/golden/update.mjs"
```

---

## 2. Migration plan, `src/motion` → `src/core`

| Today | New | Action |
|---|---|---|
| `motion/BeatTracker.js` | `core/beats/cameraBeatDetector.js` | **Rewrite** (§3). Copy the old file verbatim to `tools/experiments/legacy/BeatTracker.v1.mjs`, for the comparison table only. |
| `BeatTracker.getHandPoint/getShoulderPoint/pointIsUsable` | `core/landmarks/*` ([part 01](01-camera.md)) | Moves. [part 01](01-camera.md) owns body units. |
| `motion/TempoEstimator.js` | `core/tempo/tempoEstimator.js` | **Port**: same maths, factory API, plus staleness (§7) |
| `motion/DynamicsEstimator.js` | `core/dynamics/dynamicsEstimator.js` | **Rewrite** in body units (§7) |
| `config/conductingConfig.js` (never imported) | `core/config.js` | **Delete in S0**; the new file is used by the pipeline |
| `feedback/feedback.js` | `core/feedback/` ([part 07](07-app.md)) | Keep it working through the adapter until S7 |
| `hooks/useMediaPipeConducting.js` | capture layer (01) + `useConductingPipeline` (07) | In S1, only swap the three motion classes for `pipeline.pushFrame` (§2.4) |
| `src/motion/` | — | Delete when [part 07](07-app.md)'s R5 lands |

### 2.1 `core/version.js` and `core/config.js`

```js
// core/version.js — bump on ANY change that can alter that algorithm's output
export const ALGORITHM_VERSIONS = Object.freeze({
  landmarks: "1.0.0", cameraBeat: "2.0.0", beatInBar: "1.0.0", tempo: "2.0.0", dynamics: "2.0.0",
  imuBeat: "1.0.0", fusionA: "1.0.0", features: "1.0.0", templates: "1.0.0",   // owners: 01, 04, 05
});
export const algoId = (name) => `${name}@${ALGORITHM_VERSIONS[name]}`;        // BeatEvent.algo
```

Values are bare semver, as in [part 03](03-logger-replay.md)'s `session.json`. The `algo` string is built as `name@version`.

`core/config.js`:
- imports each module's frozen defaults (`CAMERA_BEAT_DEFAULTS`, `BEAT_IN_BAR_DEFAULTS`, `TEMPO_DEFAULTS`, `DYNAMICS_DEFAULTS`, plus 01/04/05's);
- exports `DEFAULT_CONFIG = { beatHand: "right", landmarks, cameraBeat, beatInBar, imuBeat, fusion, tempo, dynamics, features }`;
- `resolveConfig(overrides)` deep-merges one level per module, **throws on unknown keys** (a typo must not silently use a default) and returns a deep-frozen object;
- `configHash(cfg)` = fnv1a32 of [part 03](03-logger-replay.md)'s `stableStringify`.

### 2.2 `core/pipeline.js`

Aligned with [part 03](03-logger-replay.md) (explicit methods, no clocks) and [part 07](07-app.md) (`state()`).

```js
export function createPipeline({ config = DEFAULT_CONFIG } = {}) → {
  pushFrame(rec: FrameRecord): OutEvent[],    // rec exactly as logged (03 quantises first)
  pushImu(s: ImuSample): OutEvent[],
  pushControl(ev): OutEvent[],                // trial.start {meter, bpm, firstBeatIsDownbeat}, trial.end, config
  flush(): OutEvent[],
  state(): { t, bpm, consistency, intensity, label, beatHandSeen, expressiveHandSeen, hand:{x,y,vis}|null },
  lookAheadMs(): { camera, imu, fused },      // current values, for the UI and session.json
  versions: ALGORITHM_VERSIONS,
}
// OutEvent = { type: "beat", ...BeatEvent } | { type: "trial.summary", ... } (05)
```

Inside, for each frame:
1. `landmarks.push(rec)` gives `{t, x, y, vis, src}`, or null.
2. `cameraBeat.push(...)` gives camera BeatEvents.
3. Each camera beat goes to `beatInBar.push`, which sets `beatInBar`.
4. Each beat goes to `fusion.pushCamera`.
5. Tempo and dynamics are fed from fused beats when the IMU is present, else from camera beats.

`pushImu` feeds `imuBeat`, which feeds `fusion.pushImu`.

- `trial.start` resets every detector and sets `meter`, `expectedBpm` and `firstBeatIsDownbeat` (true in study trials and lessons: count-in, prep, then beat 1).
- **Camera outputs never depend on IMU input** ([part 03](03-logger-replay.md)'s requirement). Only `source:'fused'` events do.
- **Fusion must not use time-outs.** It decides about time t only when both streams' *data* watermarks have passed t + 80 ms (+ look-ahead). If one stream's watermark is more than 500 ms ahead (in data time, never wall time) and the other's hasn't moved, the stalled stream counts as missing. Replay merges inputs by [part 03](03-logger-replay.md)'s global arrival counter `k`, so live and replay see the same interleaving.
- Events emitted by one push are sorted by `(t, sourceOrder)` with a total comparator.

### 2.3 Determinism rules (put them in `src/core/README.md`)

1. No clocks, no `Math.random`, no `Date`, no `Intl`/`toLocaleString`. Time comes only from records. Seeds are passed in.
2. No module-level mutable state. All state lives in the closure that `createX()` returns.
3. Loops run in index order. Sums keep a fixed order. Every sort has a total comparator. Never call `sort()` on numbers without a comparator.
4. Use `x*x`, not `x**2`/`Math.pow`, in hot maths. Never parse numbers back from `toFixed`.
5. The live pipeline consumes the **quantised record that is logged**. Otherwise replay can't match.
6. Processing time (`performance.now()` around `push`) is measured **outside** core and logged as a diagnostic. Core's own latency report is data-time (`latencyMs = t_of_triggering_input − t_beat`).
7. Within one V8 version, output is bit-identical (shown above). Across Chrome and Node, `Math.exp/sin/log` may differ, so live-vs-replay compares with 1 µs tolerance ([part 03](03-logger-replay.md)).

### 2.4 How the React hook wraps the pipeline

[part 07](07-app.md) owns `useConductingPipeline`, and [part 03](03-logger-replay.md)'s `core/runner.js` sits between them (adds `k`, `trial`, quantisation). For S1, before those exist, there is a small change in `useMediaPipeConducting.js`:
- create the pipeline inside `start()` (not during render, so StrictMode's double effects don't make two);
- keep it in a `useRef`;
- in `handleResults`, build a FrameRecord (`t = performance.now()`, `tSource:'now'` until S2 fixes capture time), call `pipeline.pushFrame(rec)`, push beats to a ref, and keep the existing 100 ms throttled `setAnalysis()`;
- map `pipeline.state()` to the old `analysis` shape so `ConductingCoach.jsx` keeps working;
- pass `beatHand: "right"` (PLAN S0).

Frame data never goes into React state.

---

## 3. Camera beat detector v2 (`core/beats/cameraBeatDetector.js`)

### 3.1 Inputs and conventions

One record per frame: `{ t, x, y, vis, src }`.
- `t` = capture time in ms.
- `x, y` = the beat-hand point in **body units (BU)**: origin at the shoulder midpoint, 1 BU = shoulder width, **y up**, **x positive toward the beat-hand side** (a left-hander is mirrored automatically).
- `vis` = 0..1.
- `src` = `'hand'|'pose'`.
- `x/y = null` means no point.

The hand point should be the one [part 05](05-features.md) uses (midpoint of hand landmarks 0 and 9, under the IMU shell). It is also the 240 fps marker, so all three systems measure the same spot.

### 3.2 Why the old detector is late

It smooths per frame:
- a position EMA with α = 0.42, lag (1−α)/α = 1.4 frames;
- velocity from differences of the smoothed positions, +0.5 frame;
- a velocity EMA with α = 0.36, +1.8 frames;
- the beat is declared on the first frame after the reversal with v ≤ −0.005, about +0.5–1 frame.

That is **4–4.5 frames of lag, fixed in frames**, so the lag in ms grows as the frame rate falls. On noise-free synthetic strokes (§6) I measured:
- **111–140 ms at 30 fps** (PLAN says 113);
- **63–73 ms at 60 fps** (PLAN 54);
- **212–246 ms at 15 fps** (PLAN 178). At 15 fps the lag also smooths away small rebounds, so 8–68% of beats are missed.

The live app adds two more delays:
- the timestamp is taken after inference, which adds `inferMs` (20–60 ms, verify);
- MediaPipe's own `smoothLandmarks` filter adds a speed-dependent lag that hasn't been measured.

The old detector also has a timing **SD of 14–31 ms at 30/60 fps**, and bias subtraction doesn't remove that. Its thresholds are in screen units, so a half-size gesture (or standing twice as far away) loses 17–100% of beats.

### 3.3 Algorithm

**Step 1. Validity and gaps.**
- A frame with `vis < 0.5` or a null point is skipped.
- A hole longer than `maxGapMs = 150`, or a change of `src`, **splits the track**: finish what can be finished, then start a fresh segment.
- No smoothing window crosses a split, and no camera beat is reported inside a hole (the IMU covers it).

**Step 2. Zero-phase local quadratic smoothing on real timestamps** (a time-based Savitzky–Golay filter).
- For each sample c, wait until a sample exists at t ≥ t_c + W.
- Then fit over samples with |t_j − t_c| ≤ W, using τ_j = (t_j − t_c)/1000 s and w_j = exp(−τ_j²/2σ²):

```
minimise Σ w_j (y_j − a − bτ_j − cτ_j²)²   with  S_k = Σ w τ^k,  T_k = Σ w y τ^k
[S0 S1 S2; S1 S2 S3; S2 S3 S4]·[a b c]ᵀ = [T0 T1 T2]ᵀ      (Cramer's rule, fixed order)
ŷ_c = a (BU),  v̂_c = b (BU/s)
```

- **Window:** W = clamp(0.10 × IBI, 60, 220) ms, widened until there are ≥ 2 samples on each side (at 15 fps this sets W ≈ 133 ms). σ = W/2.5.
- **IBI** = median of the last 5 accepted intervals (once there are 3), else 60000/`expectedBpm` from `trial.start`.
- The −3 dB point is ≈ 650/W Hz: 8.5–9 Hz at W = 75 ms, 6.5 Hz at 100 ms, 4.5 Hz at 150 ms, nearly the same at 30 and 60 fps **[tested]**. Scaling the window with the IBI keeps the filter matched to the stroke, the way [part 05](05-features.md) scales its cutoff with tempo.
- The fit is symmetric, so there is **no group delay to subtract**. That is why the bias is about 0.

**Step 3. Ictus = velocity zero crossing, refined between samples.**

For consecutive smoothed samples s1, s2 with v̂₁ < 0 ≤ v̂₂:

```
t* = t1 + (t2 − t1) · (−v̂1) / (v̂2 − v̂1)
```

The alternative I tested is the **3-point parabola vertex** on ŷ (s1 the lowest of s0, s1, s2), for any spacing:

```
t* = t1 − ½ · [(t1−t0)²(ŷ1−ŷ2) − (t1−t2)²(ŷ1−ŷ0)] / [(t1−t0)(ŷ1−ŷ2) − (t1−t2)(ŷ1−ŷ0)]
uniform spacing h:  t* = t1 + (h/2)(ŷ0 − ŷ2)/(ŷ0 − 2ŷ1 + ŷ2)
```

It is slightly better noise-free (worst P95 0.59 vs 0.96 frame at 60 fps). Under noise it is worse (mean SD 16.9 vs 14.8 ms; worst 36.5 vs 23.2) and 16 ms later. **Use `vzero`; keep `vertex3` as an option.**

Two more refinements were tested and rejected: a quadratic fit on samples near the bottom of the stroke, and a two-sided parabola with a free vertex. The two-sided one is nearly exact noise-free (SD 0.5–3 ms) but worse with noise.

**Step 4. Gates (body units, so size- and distance-independent).**
- Drop D = highest ŷ since the last beat (at most 1.5 s back) − ŷ(t*). D must be ≥ max(0.08 BU, 4·σ̂).
- σ̂ = running RMS (τ = 2 s, time-based) of leverage-corrected residuals r = (y_c − ŷ_c)/√(1 − h_cc), with h_cc = [M⁻¹]₀₀.
- Peak downward speed since the last beat ≥ 0.3 BU/s.
- Refractory period: 250 ms (240 BPM).

D is the same quantity as [part 05](05-features.md)'s stroke height Aₙ.

**Step 5. Output.**

```js
{ t: t*, source: "camera", algo: "cameraBeat@2.0.0", confidence, latencyMs,
  meta: { x, y, drop, peakDownSpeed, noiseRms, halfWindowMs } }
```

with confidence = min(1, D/0.24) × mean vis.

`lookAheadMs` ≈ max(W, 2 frames) + 1.5 frames.

The core loop is about 160 lines. See `work-02-core/app/src/core/beats/cameraBeatDetector.js` (council experiment, not in the repo) and `core/math/localPoly.js`.

### 3.4 Parameters (all pre-registered; tune only `winFracOfIbi`, on the 4 tuning participants, from {0.08, 0.10, 0.12, 0.15})

| Name | Default | Unit |
|---|---|---|
| `winFracOfIbi`, `minHalfWindowMs`, `maxHalfWindowMs`, `minSamplesPerSide`, `kSigma` | 0.10, 60, 220, 2, 2.5 | —, ms, ms, —, — |
| `minVis`, `maxGapMs` | 0.5, 150 | —, ms |
| `minDropBU`, `noiseGate`, `minDownSpeedBU` | 0.08, 4, 0.3 | BU, ×σ̂, BU/s |
| `refractoryMs`, `maxStrokeMs`, `noiseTauMs` | 250, 1500, 2000 | ms |

### 3.5 Known limits (state them in the paper)

- **Asymmetric strokes.** If the fall into a beat is steeper than the rebound, a symmetric window biases t*. The analytic bias for a uniform window is −(3W/8)(c_R − c_L)/(c_R + c_L).
  - In my patterns (drop into beat 1 = 2× its rebound) this gives ±5–10 ms per beat label.
  - A skewed stroke (skew ±0.3) gives a constant ±13–28 ms.
  - A constant offset doesn't change a participant's SD. The per-label part does add scatter. This is a real camera limit, not tuning.
- **Noise floor.** At σ = 0.015 BU, the vertex of a flat legato bottom moves by about σ/(2c·√Στ²). That is 6–20 ms, and it doubles for a half-size gesture. **The real MediaPipe noise in BU is unknown (verify): measure it in S2 with a 30 s still-hand recording at 2.5 m.**

---

## 4. Beat-in-bar labelling (`core/beats/beatInBar.js`)

The meter is known from `trial.start`. Every new beat updates an **online HMM forward filter** over the states ℓ = 1..M.

- **Transition:** ρ = Δt / IBI_ref, where IBI_ref = median of recent single-step IBIs (else the expected tempo).
  - Steps s = 1..M get weight exp(−½((ρ − s)/0.15)²), so a beat lost to occlusion (ρ ≈ 2) advances the label by 2.
  - If ρ < 0.6, the beat is an **extra** beat. It gets the previous label with confidence 0, and the state is not updated, so a false beat can't shift the count.
- **Emission** (only when geometry is present):
  - r = D / median(D over last 2M beats);
  - dx = (x_k − x_{k−1}) / median D.
  - Gaussian log-likelihood against templates with wide SDs (σ_r = 0.4, σ_dx = 0.8). The templates encode only the robust facts:
    - beat 1 has the biggest drop: r ≈ 1.7–1.8;
    - 4/4: beat 2 moves in (dx ≈ −1.0), beat 3 moves out (≈ +2.0), beat 4 comes back (≈ −0.8);
    - 3/4: beat 2 moves out (≈ +1.0), beat 3 comes back (≈ −0.8).
- **Output:** `{ beatInBar = argmax, confidence = max posterior, posterior[] }`.
- **Prior:** uniform, or 0.9 on beat 1 when `firstBeatIsDownbeat` (study trials and lessons).

**Results** (10 seeds × 32 or 24 beats, camera v2 output as input; the % are correct labels for all beats / from bar 2 on) **[tested]**:

| Condition | 4/4 | 3/4 |
|---|---|---|
| 30 fps, 90 BPM, legato, noise 0.015 | 98.4 / 100% | 97.9 / 100% |
| 30 fps, 60 BPM, half size | 98.0 / 99.8% | 97.7 / 99.8% |
| 15 fps, noise 0.03 BU | 98.4 / 100% | 97.9 / 100% |
| 3 beats lost (occlusion), bars 5–6 | 98.4 / 100% | 97.8 / 100% |
| 2 false beats inserted | 98.4 / 100% | 97.9 / 100% |
| "Flat" conductor: downbeat drop only 1.33×, pattern half as wide | 98.4 / 100% | 97.3 / 99.3% |
| Any of the above + `firstBeatIsDownbeat` | 100 / 100% | 100 / 100% |
| Counting only (no geometry), first beat known; with lost or false beats | 100 / 100% | 100 / 100% |
| **Mirrored pattern (wrong beat-hand setting)** | **1.6 / 0%** | **23 / 23%** |

These are synthetic, and the templates match the generator, so **the numbers are optimistic**. Expected on real data: ≥ 95% from bar 2 (verify on the pilot; [part 05](05-features.md)'s click-based `labelBeats` gives a free agreement rate).

- **Fallback:** if the posterior max is < 0.6 for 4 beats in a row, emit labels by counting from the last confident downbeat (same transition model, no emission) and flag `meta.labelMode = 'count'`.
- **Diagnostic:** run a second tracker with mirrored templates. If it beats the main one by > 3 log-units over 2 bars, raise a "check the beat-hand setting" warning.

---

## 5. Synthetic stroke generator (`core/testing/synth.js`) [tested]

**Coordinates and model**
- All positions are in the beat-hand frame in BU (x outward, y up); all times in session ms.
- Every interval between ictuses is `base(u) + H_k·sin(π·w(u))^p`, with u ∈ [0,1] and `base` a smoothstep between ictus heights (zero slope at both ends). So **y has an exact minimum at every ictus**.
- p = 2 is legato. p = 1.3 is marcato.
- `skew` warps the phase: w(u) = u − (skew/π)·sin(πu).
- There is a prep stroke from rest before beat 1 and a cutoff after the last beat.

```js
createPrng(seed) → { next(): [0,1), normal(), int(n) }                    // mulberry32 + Box–Muller
PATTERNS[meter] = { x: [..per beat, ×A], reboundAfter: [..per beat, ×A] }  // 2, 3, 4
makeBeatTimes({ bpm, meter, bars, startMs=2000, ibiJitterMs=0, seed }) → [{ t, bar, beatInBar }]
makeTrajectory(beats, { meter, amplitudeBU=0.6, articulation=2, skew=0, planeY=-0.9,
   heightJitter=0.1, plateJitterBU=0.02, pattern=null, roundMs=0, seed })
   → { pos(tMs) → {x,y}, truth: [{ t, bar, beatInBar, x, y }] }
   // roundMs>0: Gaussian-rounded cusp (finite acceleration for IMU work); truth re-found numerically
sampleCamera(traj, { fps, startMs=0, endMs, noiseBU=0.015, frameJitterMs=1.5, timestampNoiseMs=0,
   dropRate=0.02, occlusions=[{t0,t1,mode:'missing'|'frozen'}], seed }) → [{ i, t, x, y, vis }]
toFrameRecord(frame, { beatHand, cam=CAMERA_MODEL, inferMs }) → FrameRecord   // unmirrored camera,
   // pose[11],[12],[15|16] and the beat hand[21] (landmarks 0 and 9 straddle the hand point)
syntheticConductor({ bpm, meter, bars, beatHand, fps, jitterMs, noiseBU, occlusions, startT, seed })
   → iterator of FrameRecord                                                 // [part 07](07-app.md)'s E2E source
sampleImu(traj, { rateHz=225, endMs, dev='hand', shoulderWidthM=0.38, accelNoiseG, gyroNoiseDps,
   accelBiasG, rangeG=16, clockOffsetUs, clockDriftPpm=20, hostJitterMs, dropRate,
   orientation(t)→R3x3|null, gyro(t)→[dps]|null, lowpassHz=51, seed }) → ImuSample[]
makeSession({ bpm, meter, bars, fps, amplitudeBU, articulation, roundMs, camera:{}, imu:{}, seed })
   → { truth, traj, frames, imu }
```

**IMU stream**
- Accel = specific force (a − g) in g: the second difference of the position in metres, then a 51 Hz one-pole low-pass.
- `tDevUs` = offset + drift, wrapped to uint32.
- The `orientation` and `gyro` hooks are **[part 04](04-fusion.md)'s extension point**. For now the sensor frame equals the world frame and the gyro reads 0.

**Tests** **[tested]**
- Same seed gives the same JSON; a different seed gives different JSON.
- FrameRecord → body units round trip within 1e-9 for both hands, using a stand-in for 01's normaliser.

**Two warnings for [part 04](04-fusion.md)**
1. With `roundMs = 0` and p = 1.3, the acceleration at the cusp is infinite: it clips at 16 g. Use `roundMs ≈ 12` (6 g peaks).
2. For legato (p = 2, `roundMs = 12`), the time of peak upward acceleration lands **−35 to +27 ms** from the lowest point, depending on the beat label. Legato acceleration peaks are broad. If real legato behaves like this, the IMU's beat point will scatter more than the camera's on legato trials (verify on the pilot).

---

## 6. Experiment: old `BeatTracker` vs v2 [tested]

**Set-up**
- Synthetic 4/4, 16 bars, 5 seeds (320 beats per cell). Noise 0.015 BU (≈ 6 mm), 2% dropped frames, 1.5 ms frame jitter, capture-time stamps.
- The old tracker was copied verbatim. It got the same frames converted to normalised screen coordinates (1 BU = 0.19 of image height, verify), with dominant hand set to match.
- Matching window −200/+400 ms, so the old tracker's late beats still count.
- Scripts: `work-02-core/app/tools/experiments/{final-table,robust,labels,tune}.mjs` (council experiment, not in the repo). Raw tables: `work-02-core/{final-0.015,robust,labels,tune-final,old-clean}.md` (council experiment, not in the repo).

**Beat-time error in ms: bias / SD.** "missed" is out of 320. Half-size = 0.3 BU (≈ 11 cm).

| fps | BPM | Old, legato | Old, marcato | **v2, legato** (P95 abs) | **v2, marcato** (P95 abs) | Half-size: old missed · v2 bias / SD | v2 latency |
|---|---|---|---|---|---|---|---|
| 15 | 60 | 246 / 48 (57 missed) | 233 / 56 (38) | **1.5 / 20.4** (40) | **1.8 / 21.8** (37) | 277 · 0.1 / 32.4 | 239 |
| 15 | 90 | 230 / 50 (137) | 214 / 61 (105) | **−0.2 / 16.3** (27) | **0.4 / 19.7** (31) | 295 · −1.3 / 21.7 | 237 |
| 15 | 120 | 217 / 41 (228) | 230 / 48 (227) | **1.5 / 15.6** (29) | **1.6 / 20.2** (36) | 320 · 1.7 / 17.6 | 244 |
| 30 | 60 | 140 / 27 | 128 / 31 | **−1.6 / 23.2** (44) | **0.5 / 15.5** (26) | 152 · −13.5 / 44.1 | 136 |
| 30 | 90 | 130 / 26 | 122 / 30 | **−1.2 / 13.8** (31) | **0.2 / 10.9** (18) | 174 · −6.8 / 26.7 | 121 |
| 30 | 120 | 120 / 23 (9) | 116 / 27 (11) | **0.6 / 9.7** (18) | **0.8 / 10.2** (18) | 223 · 0.1 / 16.1 | 121 |
| 60 | 60 | 67 / 23 | 65 / 19 | **−0.5 / 16.4** (33) | **0.9 / 13.0** (20) | 53 · −4.6 / 30.6 | 117 |
| 60 | 90 | 71 / 17 | 65 / 17 | **0.3 / 13.7** (28) | **0.5 / 8.5** (16) | 57 · −3.1 / 23.6 | 84 |
| 60 | 120 | 69 / 14 | 63 / 16 | **0.3 / 9.3** (19) | **0.6 / 8.1** (14) | 87 · −1.6 / 16.3 | 76 |

v2 missed or added at most 5 beats in any cell (one is usually the very first beat at 15 fps).

**Noise-free** (the algorithm's floor):
- v2: |bias| ≤ 1.4 ms everywhere.
- Worst P95 |error| = **0.44 frame at 15 fps, 0.49 at 30, 0.96 at 60** (16.0 ms, 60 BPM marcato).
- Half-size gives the **same beats within 2.1 ms** at 90 and 120 BPM. At 60 BPM, one beat out of 64 is lost at half size (it sits at the speed gate).

**Sensitivity**, 4/4 legato 90 BPM, SD at 15 / 30 / 60 fps:

| Condition | SD (ms) |
|---|---|
| Noise 0.005 BU | 14.2 / 7.5 / 6.4 |
| Noise 0.03 BU | 21.6 / 26.7 / 23.6 |
| 10% dropped frames | 25.2 / 15.0 / 13.5 (27 missed at 15 fps) |
| 4 ms timestamp error (`tSource:'now'`) | ≤ +0.4 ms change |
| 3/4 meter | same as 4/4 |
| 144 BPM marcato | 32 / 10.4 / 7.1 |

**False beats on a still hand** (60 s, 5 seeds):
- 0 per minute at 0.015 BU;
- at 0.03 BU: **9.2 per minute at 30 fps and 1.6 at 60 fps**. Camera-only is weak here; fusion rule 4/5 rejects them when the IMU is worn.

**What this means for H1.** At 60 fps, v2's camera SD is 8–16 ms on full-size strokes. That is the baseline the IMU must beat by 40%. The old detector would have made the camera look worse than it is (SD 14–31 ms), and a reviewer could call that a strawman.

---

## 7. Tempo, dynamics, tests, style

**Tempo** (`core/tempo/tempoEstimator.js`)
- Same maths as today: median-centred IBI outlier rule (35%), mean of the inliers, consistency = 1 − SD/mean, maxBeats 10.
- New factory API: `createTempoEstimator(opts) → { pushBeat(t), at(t), reset() }`.
- Fed `beat.t` (sub-frame, back-dated), not the frame time.
- `at(t)` returns bpm 0 with `stale: true` once t − lastBeat > 2.5 IBI. This replaces the unused `staleAfterMs`.
- Test: identical output to the legacy class on 200 random beat lists.

**Dynamics** (`core/dynamics/dynamicsEstimator.js`, v2)
- Today's version uses speed and acceleration in screen units per frame, so it depends on frame rate and distance.
- The new one uses **stroke size**, the per-beat drop D in BU (the same as [part 05](05-features.md)'s Aₙ; conductors show dynamics by size):
  - level = clamp((ln D − ln 0.15) / (ln 1.2 − ln 0.15)), so 0.15 BU ≈ pp and 1.2 BU ≈ ff (verify on the pilot);
  - smoothed per beat with attack 0.6 / release 0.3;
  - same pp…ff thresholds as today.
- Between beats the level holds. A UI meter may interpolate.

**Runner.** Jest via `react-scripts` for all of `src/`. It is the student's single `npm test`, it already runs the UI tests, and babel-jest output was bit-identical to native Node. `node:test` only for `tools/` (real ESM, `child_process`, file I/O): the replay determinism and golden-session tests ([part 03](03-logger-replay.md)) and a core smoke test.

**Golden files**
- `src/core/__golden__/*.json` are synthetic, seeded and small. Each holds `versions` plus the events.
- `golden.test.js` checks three things: the stored `versions` equal the current `ALGORITHM_VERSIONS` (so a bump without a regenerate fails), labels are equal, and times match within 1e-6 ms.
- Rule: an output change means bump the version, run `npm run golden:update`, and review the JSON diff in the PR.
- Golden files with real data stay outside the repo (`data/`), never committed.

**Code style**
- Named exports; factories `createX(opts)` returning `{push…, flush, reset}`; frozen `X_DEFAULTS`; units in names (`Ms`, `BU`, `Hz`, `Dps`).
- JSDoc typedefs in `core/types.js`; optional `// @ts-check` at the top of core files.
- No `console` in core: diagnostics go in `meta`.
- Prettier with defaults on new files. The current one-token-per-line formatting is unreadable.
- One algorithm per file, under about 200 lines.

---

## 8. Steps, milestones, "Done when", hours

> **Schedule.** The months in this section are the council draft. **The schedule that counts is [README §6](README.md#6-milestones)**, which moves S1, S4, S4b, S6 and S5 after the pilot and sets the freeze tags (D17, D30). The hours and "Done when" criteria still apply.

| # | Milestone | Work | Done when | h |
|---|---|---|---|---|
| 1 | S0 | Delete `conductingConfig.js`; scaffold `src/core/package.json`, `version.js`, `config.js`, `types.js`; ESLint override; `purity.test.js`; scripts; `tools/replay/smoke.mjs` + `smoke.test.mjs` | build, `test:ci`, `test:node`, `lint` pass; a planted `Math.random()` fails the build; a planted `../../config` import fails `purity.test.js` | 2.5 |
| 2 | S1 | `prng.js`, `synth.js` (camera part, FrameRecord, `syntheticConductor`) + tests | same seed gives the same JSON; round trip ≤ 1e-9 | 3 |
| 3 | S1 | `core/math/localPoly.js` + tests | exact on quadratics with random spacing (1e-9); `parabolaVertex` exact on a parabola | 1.5 |
| 4 | S1 | `cameraBeatDetector.js` + S1 tests | **Tier 1** (noise-free, 15/30/60 fps × 60/90/120 BPM × legato/marcato): 0 missed, 0 extra, \|bias\| ≤ 3 ms, P95 \|err\| ≤ 1 frame. **Half-size**: same count and per-beat \|Δt\| ≤ ¼ frame at 90/120 BPM. Determinism: two runs give the same JSON. A 400 ms hole emits nothing inside it. **Tier 2** (noise 0.015): every cell within +10% of the §6 table (golden) | 4 |
| 5 | S1 | `tools/experiments/compare-v1-v2.mjs` + legacy copy | reproduces §6 within ±1 ms | 1 |
| 6 | S1 | `pipeline.js` (camera path, `pushControl`, `state()`), `config.js` wired; S1 adapter in `useMediaPipeConducting`; delete `src/motion` imports from the hook | app runs; raising the right hand flashes beats; `npm test` green | 4 |
| 7 | S1→Feb | tempo port + dynamics v2 | legacy-equality test; dynamics: 0.3 BU strokes read mp and 0.6 BU strokes read f | 3 |
| 8 | S1→Feb | `beatInBar.js` + mirror diagnostic | §4 table reproduced; mirrored pattern raises the warning within 2 bars | 3 |
| 9 | S1→Feb | golden tests + `golden:update` | changing a default without a version bump fails `npm test` | 1.5 |
| 10 | S2 (with 01) | Still-hand noise recording (30 s at 2.5 m, hand and pose sources) | σ in BU reported; set the realistic Tier-2 noise | 1 |
| 11 | S4 (with 03) | Pipeline under replay | two replays byte-identical; live vs replay within 1 µs | 1 |
| 12 | S6 (Mar), run in Apr | Write the tuning script in March; run it on the 4 tuning participants once they are annotated (April); commit the value before `study-v1.0` | chosen value and table committed before the test set is touched | 2 |

**Calendar:** steps 1–6 are about 16 h. That fits January next to S0/S2 and is enough for the **30 January demo**: the old-vs-v2 table and the live app on v2. Steps 7–9 (about 7.5 h) move to the first half of February. [part 03](03-logger-replay.md) already expects S2 to finish around 10 February, so this is consistent. Total for this part is about 27.5 h.

---

## (a) Interfaces this part needs from other parts

- **01 camera/landmarks:**
  - `createLandmarkNormalizer({ beatHand }).push(FrameRecord) → { t, x, y, vis, src } | null`, in the beat-hand frame (x + toward the beat hand, y up, BU, shoulder midpoint origin);
  - a **causal** body-unit scale (running median over about 10 s), with the offline trial-median as an option for features;
  - hand point = mid(hand 0, 9), with the pose wrist plus offset as fallback, and `src` flagged;
  - `smoothLandmarks: false` in research recordings (agrees with 03; MediaPipe's filter adds an unmeasured, speed-dependent lag);
  - FrameRecord `t` = capture time.
- **03 logger/replay:**
  - global `k` and the quantised record are what the pipeline consumes;
  - `trial.start` carries `meter`, `bpm`, `firstBeatIsDownbeat`;
  - `stableStringify`/`fnv1a32` for `configHash`.
- **04 fusion/IMU:**
  - `createImuBeatDetector`, `createBeatFusion({...}).pushCamera/pushImu/flush` with watermark logic (no clocks);
  - `lookAheadMs`;
  - fusion copies `beatInBar` from the matched camera beat and calls `beatInBar.push({t})` (counting only) for unmatched IMU beats;
  - owns the `sampleImu` orientation/gyro models.
- **05 features:** `ALGORITHM_VERSIONS.features/templates`; uses D/Aₙ under the same definition.
- **07 app:** owns `useConductingPipeline`; uses `pipeline.state()` and `onEvent`; shows the mirror-check warning.

## (b) Interfaces this part provides

- `src/core/package.json` + the module recipe, ESLint override, `purity.test.js`, scripts.
- `core/version.js` (`ALGORITHM_VERSIONS`, `algoId`), `core/config.js` (`DEFAULT_CONFIG`, `resolveConfig`, `configHash`), `core/types.js`.
- `core/pipeline.js`: `createPipeline({config}) → { pushFrame, pushImu, pushControl, flush, state, lookAheadMs, versions }`.
- `core/beats/cameraBeatDetector.js`: `createCameraBeatDetector(opts) → { push, flush, lookAheadMs, frameIntervalMs }`, `CAMERA_BEAT_DEFAULTS`.
- `core/beats/beatInBar.js`: `createBeatInBarTracker({ meter, expectedBpm, firstBeatIsDownbeat, useGeometry }) → { push({t,x?,drop?}) → {beatInBar, confidence, extra?, posterior}, reset }`.
- `core/math/localPoly.js`: `localQuadratic`, `parabolaVertex`.
- `core/tempo/tempoEstimator.js`, `core/dynamics/dynamicsEstimator.js`.
- `core/testing/{prng,synth,goldenCases}.js` (API in §5); `src/core/__golden__/`; `tools/golden/update.mjs`; `tools/experiments/compare-v1-v2.mjs`.

## (c) Open questions and disagreements with PLAN.md

1. **S1 "within one frame"** is true only noise-free. Use the two-tier "Done when" in §8.
2. **§7's old-detector numbers:**
   - My simulation agrees at 30 fps (111–140 vs 113 ms).
   - It is higher at 60 fps (63–73 vs 54) and 15 fps (212–246 vs 178), and 15 fps also misses 8–68% of beats.
   - Suggested wording: "about 4 frames of lag: ≈ 70 ms at 60 fps, ≈ 130 ms at 30 fps, ≈ 230 ms at 15 fps, plus inference time, because the timestamp is taken after inference."
3. **§3's physics argument** ("±17 ms at 30 fps even for a perfect detector") understates sub-frame refinement. With interpolation, quantisation costs under 1 ms. The real camera limit is landmark noise × stroke curvature, plus stroke asymmetry: 8–23 ms SD in simulation. That is still a good argument for the IMU, and it is honest. The real noise must be measured (step 10).
4. **The x-axis convention differs.** [part 05](05-features.md) writes "+ toward the conductor's right"; [part 07](07-app.md) writes "+ = beat-hand side". The labeller templates need the beat-hand frame. *Adopted ([decision log](README.md#5-decision-log), D3).* I propose the beat-hand frame everywhere in core: left-handed mirroring (PLAN §14) then comes for free.
5. **Body-unit scale:** [part 05](05-features.md)'s trial median is offline. The live pipeline needs a causal estimate, so live and offline Aₙ can differ slightly (verify; likely < 1%).
6. **Legato IMU beat point** may scatter ±30 ms around the lowest point (§5, synthetic). [part 04](04-fusion.md) and the PLAN §10 beat definition should be checked on the pilot before pre-registration.
7. **Contract changes I propose:**
   - BeatEvent gains top-level `latencyMs` (with 03), and pipeline outputs add `type:'beat'`;
   - `ALGORITHM_VERSIONS` values are bare semver;
   - the landmark output gains `src`;
   - the pipeline has explicit `pushFrame/pushImu/pushControl` instead of an overloaded `push` (with 03).
8. **The live beat flash** arrives 75–135 ms late at 30/60 fps, about as late as today's flash, but with correct times. If the lesson needs a snappier flash, add a UI-only provisional flash. It must never be logged as a beat.
