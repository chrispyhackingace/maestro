# 05 — Technique features (`src/core/features/`)

Part 05 of the [software plan](README.md). Scope: beat steadiness, tempo error and drift, ictus sharpness (H4), rebound ratio, pattern accuracy, beat-plane consistency, size vs dynamics. Wrist-flick ratio and joint contribution belong to Student A; only their interface is here (§3.8).

Numeric checks for this section are in the council's experiment folder `work-features` (session scratch space, not in the repo) (`sharp.mjs`, `tempo_scaled.mjs`, `heights.mjs`, `pattern_arc.mjs`, `misc.mjs`; run with `node <file>`). `dsp.mjs` there is a working prototype of the filter code below.

## 0. Decisions in one list

1. **One call per trial, after the cutoff, on the whole trial buffer.** The app and the Node replay call the same `computeTrialFeatures(trial)`, so zero-phase filters are allowed everywhere. Nothing in features runs per frame.
2. **Only IMU sharpness needs metres.** Every other feature is a ratio, so the scale cancels. The app needs no tape measure.
3. **The sharpness constant is right.** A sinusoid of peak-to-peak height A and period T has a_peak = 2π²A/T², so S = 1. A stroke that takes a fraction f of the beat and rests at the top gives S = 1/f² exactly. Both are unit tests.
4. **S_imu (H4):** a_peak from the hand IMU's gravity-removed vertical acceleration ([part 04](04-fusion.md)'s `aUp`), smoothed with **the same 20 Hz Gaussian FIR the IMU beat detector uses** ([part 04](04-fusion.md) §4; one filter, so a_peak and the beat time come from the same curve, [decision log](README.md#5-decision-log), D10). A from the camera, at the hand point nearest the IMU, in metres. No IMU double integration.
5. **S_cam (app):** the second derivative of the camera height track, with a tempo-scaled cutoff **fc = 3/T_target Hz** (6 Hz at 120 BPM). Its bias then depends only on how sharp the beat is, not on tempo or frame rate: about −4% at S = 2, −15% at S = 4, −36% at S = 8. It never reorders beats.
6. **Pattern templates come from one named textbook**, not from the tuning conductors (circular for RQ4, and 2 people are too few). Each beat segment is resampled by **arc length**, each bar normalised (centroid, RMS radius), and DTW run per beat segment (band ±2 of 21 samples).
7. **Test–retest needs 2 repeat trials** in the core block (4/4 legato 60 and 4/4 marcato 120, in the random order; about +1.5 min). Odd/even-bar split-half is secondary. H4 is tested whatever S's ICC is.
8. **Drift becomes the silent-half tempo change in %.** A BPM-per-minute slope over 6–12 s carries ±10–40 BPM/min of noise; it stays as a secondary column.

---

## 1. Live vs offline, and the trial buffer (problem 1)

**Confirmation.** PLAN §14 gives feedback only after a trial. During a trial the app shows a beat flash and a tempo needle, which come from the streaming detectors, not from features. So:

- App: the trial controller fills a `TrialBuffer` while the trial runs. At `trial.end` it calls `computeTrialFeatures(buffer.finish('app'))`. That is one call on about 40 s of data, under 50 ms (a "Done when" check).
- Replay: `tools/replay` rebuilds the same buffer from `frames.jsonl`, `imu.csv` and `events.jsonl`, using the logged `trial.start`/`trial.end` events, then calls the same function.
- Zero-phase filters (filtfilt) are fine in both places because the whole buffer exists. Same input gives the same output, so "same code live and offline" holds.

**Three conditions make that true. Each one is a test.**

1. **Same numbers in.** If the logger rounds landmarks (say to 5 decimals), the live buffer must hold the *rounded* values. Use one shared core function, `quantiseFrame(frameRecord)`, before both logging and buffering. This is an interface with [part 03](03-logger-replay.md). `JSON.stringify` and `JSON.parse` round-trip doubles exactly, so no rounding at all is also fine.
2. **Same beats in.** The app scores with the beats its live detector emitted, and the logger writes those to `events.jsonl`. Replay can either use the logged beats (to reproduce the app exactly) or re-run the detector, which gives the same beats if it is deterministic ([part 02](02-core.md)'s contract).
3. **Same trial window.** The window is taken from the logged events, never re-derived.

The app also logs its own result as a `trial.summary` event. Replay must match it to within 1e-9 relative. Both run on V8 (Chrome and Node), and features use only `+ − × ÷ sqrt`, plus `Math.tan` once per filter design. Safari and Firefox may differ in the last bit, which doesn't matter for the public app.

**Trial buffer.** Columnar and compact. It stores only the landmarks features use, about 130 bytes per frame instead of about 5 KB as raw objects.

```js
// src/core/features/trialBuffer.js
/** @typedef {Object} TrialMeta
 * @property {string} trialId      e.g. "core-44-legato-60" ; repeats get rep: 2
 * @property {number} rep          1 | 2
 * @property {3|4}   meter
 * @property {number} bpm          target tempo
 * @property {'legato'|'marcato'|'crescendo'|'free'} style
 * @property {number} nBeats       24 (core), 48 (crescendo), lesson-specific in the app
 * @property {number} metronomeBeats  beats 1..metronomeBeats have clicks (12 in core)
 * @property {number} tClick1      session ms of the click scheduled for beat 1
 * @property {'right'|'left'} beatHand
 * @property {number} tStart, tEnd session ms (count-in − 1 s … last beat + 1.5 s)
 * @property {number} frameW, frameH  pixels (assert constant within a trial)
 */
/** @typedef {Object} TrialData
 * @property {TrialMeta} meta
 * @property {'fused60'|'fused30'|'cam60'|'cam30'|'imu'|'app'} system   whose beats these are
 * @property {{t:Float64Array, lsx,lsy,lsv, rsx,rsy,rsv, wx,wy,wv, h0x,h0y, h9x,h9y : Float64Array}} cam
 *           normalised MediaPipe coords; ls/rs = pose 11/12, w = pose wrist of beat side (15|16),
 *           h0/h9 = beat-hand landmarks 0 and 9; NaN when missing
 * @property {{t:Float64Array, aUp:Float64Array, sat:Uint8Array}|null} imuHand
 *           aUp in g, up positive, gravity removed ([part 04](04-fusion.md)); host ms; null in the app
 * @property {BeatEvent[]} beats  sorted by t
 * @property {{shoulderWidthM:number|null}} calib
 */
export function toFeatureFrame(frameRecord, beatHand) { /* picks the 12 numbers above */ }
export function createTrialBuffer(meta) {
  // returns { pushFrame(frameRecord), pushImu(t, aUp, sat), pushBeat(beatEvent), finish(system) -> TrialData }
}
```

`imuHand.aUp` is computed by [part 04](04-fusion.md)'s tilt filter over the **whole session**, so the filter has settled before the trial. Replay slices out the trial window. `cam30` comes from the offline 30 fps reprocessing (`frames.d30e.jsonl`, MediaPipe re-run on every other frame by time; `d30o` is the second phase), the same as in RQ1 ([part 01](01-camera.md) §7.5).

## 2. Shared pre-processing (used by every feature)

### 2.1 Hand track in body units
File `core/features/handTrack.js`, `buildHandTrack(trial, opts) → {t, X, Y, valid, src, swPx}` on a uniform 100 Hz grid.

1. **Pixels first.** `x_px = x·frameW`, `y_px = y·frameH`. MediaPipe x and y are normalised to different lengths at 1280×720. Computing distances in normalised units, as `BeatTracker.distance2d` does now, is anisotropic.
2. **Body unit (BU)** = the trial median of the 2D distance between pose 11 and 12 in pixels. Use frames with both visibilities ≥ 0.5.
3. **Hand point** = the midpoint of beat-hand landmarks 0 (wrist) and 9 (middle-finger knuckle). The IMU shell sits over the 3rd metacarpal, between those two. If the hand model is missing for a frame, use the pose wrist plus the trial's median offset (hand point − pose wrist). If the hand model is present in fewer than 20% of frames, use the pose wrist for the whole trial and set `src='poseWrist'`. Keep `hand_point` as an option `'handCentre'|'poseWrist'`, compare both on the pilot, and freeze one in March. [part 01](01-camera.md)'s Holistic test shows `rightHandLandmarks[0]` lying on pose 16, so hand and pose labels agree.
4. **Conductor frame.** `s = sign(median(x12 − x11))`, which is −1 for an unmirrored front camera. Then:
   - `X = s·(x_px − xRef)/BU`, positive toward the conductor's right.
   - `Y = −(y_px − yRef)/BU`, positive up.
   - xRef and yRef are the shoulder midpoint, low-passed at 0.5 Hz. This removes slow sway but not beat-rate motion.
   - For a left beat hand, set `X → −X`, so every template is a right-hand template.
   - *Reconciled ([decision log](README.md#5-decision-log), D3): after the flip this is exactly the beat-hand frame of [part 02](02-core.md) §3 (x toward the beat-hand side, y up, 1 BU = shoulder width). Only the scale differs: features use the trial median, live code a causal 10 s median.*
5. **Resample** to 100 Hz with a cubic Hermite (central-difference tangents). Frame gaps over 100 ms split the track into segments, and nothing is interpolated across them. Each grid point gets `fill = true` if it lies in a gap over 50 ms or uses the fallback hand point.
6. **Two filtered copies.** All filters are 2nd-order Butterworth run forward and backward, so −6 dB at fc, effectively 4th order:
   - `pos` at **10 Hz**, for heights and the pattern path.
   - `acc` at **fc_cam = clamp(3/T_target, 2.5, 7.5) Hz**, for camera sharpness only. T_target is in seconds. In free conducting, use the trial median IBI instead.

### 2.2 Filter implementation (pre-registered)

```js
// core/features/dsp.js  (prototype: work-features/dsp.mjs)
export function butter2(fc, fs) {            // bilinear transform with pre-warping
  const K = Math.tan(Math.PI * fc / fs), n = 1 / (1 + Math.SQRT2 * K + K * K), b0 = K * K * n;
  return { b: [b0, 2 * b0, b0], a: [1, 2 * (K * K - 1) * n, (1 - Math.SQRT2 * K + K * K) * n] };
}
// filtfilt: odd-reflection padding of padLen = min(N-1, 3*round(fs/fc)) samples,
// direct-form-I state initialised to the first padded value (steady state), forward pass,
// reverse, forward pass, reverse, strip padding. Equals scipy.signal.filtfilt(b, a, x,
// padtype='odd', padlen=padLen) in exact arithmetic.
```

| Signal | Rate | Filter | Used for |
|---|---|---|---|
| Camera hand height and path | 100 Hz grid | 10 Hz, 2nd order, zero-phase | A, rebound, beat plane, size, pattern |
| Camera height for acceleration | 100 Hz grid | 3/T_target Hz (2.5–7.5), zero-phase | S_cam only |
| Hand IMU aUp | native ~225 Hz on host time, no resampling | the detector's Gaussian FIR (σ = 1.5 samples, −3 dB ≈ 20 Hz, linear phase, no overshoot) | S_imu |
| Shoulder reference | 100 Hz | 0.5 Hz | xRef, yRef |

Beats within 0.3 s of a segment edge are flagged `edge` and get no camera features. Second derivative: `a[i] = (y[i+1] − 2y[i] + y[i−1])·fs²`.

### 2.3 Which beats count (`core/features/labelBeats.js`)

Each core trial runs: count-in, prep beat, 24 beats, cutoff. Clicks sound for beats 1–12 and are silent for 13–24. Labelling uses the scheduled click times, which [part 07](07-app.md)'s audio scheduler logs. A tolerance of ±0.4 beat makes audio output latency irrelevant here.

```
P = 60000/bpm ; W = 0.4·P
for n = 0 .. nBeats:                      // n = 0 is the prep beat
  E = (n <= metronomeBeats) ? tClick1 + (n−1)·P          // clicked beats
                            : tLast + median(last 4 matched IBIs, else P)   // silent beats
  pick the unassigned detected beat nearest E with |t − E| <= W and t > tLast + 0.5·P
  if none: missing; tLast = E            // after 2 missing in a row, widen W to 0.5·P
  else: label it n; tLast = t
beatInBar(n) = ((n−1) mod meter) + 1 ; bar(n) = floor((n−1)/meter) + 1
half(n) = n <= metronomeBeats ? 'on' : 'silent'
extra = detected beats in [t_0 − W, t_nBeats + W] not labelled
```

- **Excluded:** everything before the prep beat (count-in), the prep beat itself, and everything after beat nBeats + W (cutoff).
- **IBIs:** `I_n = t_n − t_{n−1}` for n = 2..24, only when both beats were detected. The prep-to-1 interval is excluded.
- **IBIs by half:** on half = n 2..12 (11 IBIs); silent half = n 13..24 (12 IBIs, the first starting at the last click).
- **A trial counts for features** if ≥ 20 of 24 beats are detected.
- If the count label disagrees with fusion's `beatInBar` by a constant offset on most beats, set `label_offset_suspect`. This catches a conductor who starts a beat late. The agreement rate is also a free accuracy figure for fusion's beat numbering.
- **Systems** (the variant names of [part 06](06-statistics.md) §3.2): `fused60`/`fused30` use fused beats, `cam60`/`cam30` use camera beats, `app` is the live app. RQ3 uses `fused60`. App norms use `cam30`.
- **Trials with features:** core (8, plus 2 repeats), fast and crescendo. Occlusion and false-beat trials get none.

## 3. The features

Notation for beat n: t_n is its time; T_n = (t_{n+1} − t_{n−1})/2 is the local period (one-sided at the ends); h(t) = Y from the `pos` track.

Heights:
- **Ictus height** h_n = min h over t_n ± 0.15·T_n. Using a window makes it robust to whether the beat time came from the IMU or the camera.
- **Stroke height** A_n = max h over [t_{n−1}, t_n] − h_n, in BU. In metres: A_n × `shoulderWidthM`.

All per-trial values are medians over beats 1–24 (excluding NaN). Each is also reported per half.

### 3.1 Beat steadiness (RQ3 pair: tempo control, expected negative)
- **Definition:** fit I_n = a + b·n by ordinary least squares. Steadiness = sqrt(Σ r_n² / (m − 2)) / mean(I), where r_n are the residuals and m is the number of IBIs. Dimensionless; report as %.
- **Columns:** `steadiness_all` (n = 2..24) is the RQ3 measure, because teachers see the whole clip. `steadiness_on` and `steadiness_silent` are also reported. NaN if m < 8.
- **Bias to know about:** detector jitter σ adds itself in quadrature: CV_meas² ≈ CV_true² + 2σ²/I². At 30 fps (σ ≈ 12 ms) and 120 BPM that is a 3.4% floor. This is why RQ3 uses `fused60` beats.
- **Camera variant:** the same formula on camera beats.
- **Expected (verify on pilot):** experienced 2–5%, beginners 4–12%.
- **Unit test:** I_n = 500 + 2n + e_n, with e = d·(+1, −1, −1, +1) repeated. That pattern is orthogonal to 1 and n, so the fit removes exactly the trend. With n = 1..12 and d = 10, the result is 10·sqrt(12/10)/513 = **0.021354** (± 1e-6; checked in `misc.mjs`).

### 3.2 Tempo error and drift
- **Tempo:** BPM = 60000 / median(I) over a half.
- **Errors:** `tempo_err_pct_on`, and **`tempo_err_pct_silent`** = 100·(BPM_silent / bpm_target − 1). Positive means rushing. The BPM difference is also reported.
- **Drift (main):** `silent_change_pct` = 100·(BPM_silent / BPM_on − 1). It answers "what happened when the click stopped", and its noise is about ±1.5% against expected effects of 3–10%.
- **Drift (secondary):** `drift_bpm_per_min` = OLS slope of 60000/I_n against the interval midpoint in minutes (silent half). Its standard error is about 9 BPM/min at 60 BPM and 36 BPM/min at 120 BPM with 3% IBI noise. That is why it isn't the main measure. `drift_pct_per_bar` = slope of I_n against n ÷ mean(I) × meter.
- **Camera variant:** the same formulas on camera beats.
- **Expected (verify):** experienced |silent error| < 3%; beginners 2–10%, usually rushing.
- **Unit tests:**
  - Silent beats at exactly 126 BPM against a 120 target give +5.000% (1e-9).
  - Build BPM_n = B0 + s·m_n exactly, where m_n is the interval midpoint: B_n = (c + sqrt(c² + 2s))/2 with c = B0 + s·t_{n−1}/60000. With B0 = 100 and s = 12, the fitted slope is **12.000000** BPM/min (checked).

### 3.3 Ictus sharpness (H4) (problem 2)

**Derivation.**
- Take h(t) = (A/2)·cos(2πt/T). Then a(t) = −(A/2)(2π/T)²·cos(2πt/T), so |a|_peak = (A/2)·4π²/T² = **2π²A/T²**.
- So S = a_peak·T²/(2π²A) = 1 for any sinusoid. The PLAN constant is correct, provided T is the period of one down-up cycle, which is one beat.
- The peak that counts is the **upward** acceleration at the bottom of the stroke.
- Staccato model: the stroke uses a fraction f of the beat and rests at the top. Then a_peak = 2π²A/(f²T²), so **S = 1/f²**: S = 4 means "the stroke took half the beat".
- Checked numerically: `sharp.mjs` gives S = 1.000000 for the sinusoid.

**Study version, S_imu (pre-registered for H4):**
1. a_up(t) = 9.80665 × [part 04](04-fusion.md)'s `aUp` (g → m/s²). Hand IMU, gravity removed, world vertical, up positive. Then the detector's 20 Hz Gaussian FIR ([part 04](04-fusion.md) §4). *Changed from a 20 Hz Butterworth in the council draft: a Butterworth overshoots next to marcato spikes and would inflate a_peak. Re-run the §3.3 table with the Gaussian in step F5.*
2. a_peak,n = max a_up over t_n ± 0.2·T_n, using the fused beat time. Since fused time is IMU time plus the tuning bias, ±0.2·T covers it.
3. A_n from the camera `pos` track at the hand point (§2.1), converted to metres. *Reconciled ([decision log](README.md#5-decision-log), D21):* the primary conversion is [part 01](01-camera.md) §6's `pxPerMetre` from the tape hung at the participant's spot, a direct measurement at body depth. The tape-measured biacromial `shoulderWidthM` (× BU) is the sensitivity check. Compare the two on the pilot and pre-register the choice.
4. S_imu,n = a_peak,n·T_n² / (2π²·A_n,m). The per-trial value `S_imu_med` is the median over beats 1–24. NaN if fewer than 12 valid beats.

**Why A comes from the camera, not IMU double integration.**
- Integrating over one beat needs zero-velocity or periodicity assumptions that legato breaks.
- A 2° tilt error leaks about 0.3–1 m/s² into the vertical. Over 0.5–1 s that gives centimetre errors on 10–30 cm strokes.
- It would also make S a shape ratio of one sensor's own waveform.
- The camera A is the same A that rebound, beat plane and size use.

**Known errors of the metre scale.** These shift S_imu's absolute value by a near-constant factor across people, so they hardly change the ranks H4 tests.
- **Perspective:** the hand is about 0.4 m nearer the camera than the shoulders, so it looks 15–25% larger at 2.5 m and S_imu reads 15–25% low.
- **Landmarks:** MediaPipe's shoulder points aren't the acromion points (verify the ratio once on a pilot with a metre stick at shoulder level).
- **Diagnostic:** per trial, fit a_imu ≈ k·a_cam,BU below 4 Hz. Report `scale_k_fit_ratio = k / shoulderWidthM` (expected 1.1–1.3), and re-run H4 with k as a sensitivity check.

**App version, S_cam.**
- a_peak and A both come from the `acc` track (cutoff 3/T_target). Then S_cam = a_peak·T²/(2π²A), dimensionless.
- Because a and A pass through the same filter, a sinusoid still gives exactly 1. No tape measure is needed.
- Tempo scaling the cutoff fixes two problems a fixed 6 Hz cutoff has. A fixed cutoff makes the bias depend on tempo. Worse, at 60 BPM, landmark jitter of σ = 0.02 BU makes a pure sinusoid read S = 1.78, because the peak is a maximum taken over noise. With the scaled cutoff it reads 1.05.

`tempo_scaled.mjs`, 30 fps, staccato model, S_cam/S_true (noise-free; σ = 0.01–0.02 BU changes these by ≤ 0.02 at S ≥ 2):

| S_true | 60 BPM | 90 BPM | 120 BPM | 144 BPM | fixed 6 Hz at 60 / 144 BPM |
|---|---|---|---|---|---|
| 1.0 | 1.00 | 1.00 | 1.00 | 1.00 | 1.00 / 1.00 |
| 2.0 | 0.96 | 0.96 | 0.96 | 0.95 | 0.99 / 0.90 |
| 4.0 | 0.85 | 0.85 | 0.85 | 0.84 | 0.99 / 0.75 |
| 8.2 | 0.65 | 0.65 | 0.64 | 0.62 | 0.96 / 0.52 |

- 60 fps and 30 fps agree within 1–2%, because the filter, not the frame rate, sets the bias.
- Per-beat noise at σ = 0.01 BU is a CV of 1–6% (largest for smooth beats).
- Not modelled: MediaPipe's own temporal smoothing and motion blur. Both will lower S_cam further. On the tuning participants, fit S_cam against S_imu and report the curve. Don't use it to correct anything.
- In the study, S_cam (cam30) against teacher clarity is a reported secondary result. It tells us whether the app's camera-only sharpness means anything.

**Edge cases:**
- A_n < 0.05 BU (about 2 cm): NaN.
- An IMU gap over 20 ms inside the window: NaN.
- Raw |accel| ≥ 15.5 g on any axis in the window (hand range ±16 g): `imu_sat=1`, NaN. At A = 0.3 m and 120 BPM, a sinusoid peaks at 2.4 g, so ±16 g clips only above S ≈ 6.6.
- Camera parts NaN if the fill fraction in [t_{n−1}, t_{n+1}] is over 30%, or the minimum wrist visibility is under 0.5.
- `fps_median` < 24 (dim room, auto-exposure): S_cam = NaN, and the app says why.

**Expected (verify on pilot):** legato 1.0–2.5, marcato 2–6, beginners closer to 1. S depends on tempo and articulation by design, so compare only within an exercise. See §9(c) on mixing clip types in H4.

**Unit tests (analytic):**
- A sinusoid with any A, T and fs gives S = 1 ± 0.01, on both paths.
- Staccato f = 0.5, T = 1 s: S_imu = 4.00 ± 0.02 with true A.
- S_cam (fc = 3/T) = 0.85·4 ± 0.1 at 60, 90 and 120 BPM.
- S_cam strictly increases over f ∈ {1, 0.71, 0.5, 0.35}.
- A trial scaled ×0.5 in pixels gives an identical S_cam (1e-9).

### 3.4 Rebound ratio
- **Definition:** R_n = max h over [t_n, (t_n + t_{n+1})/2] − h_n, i.e. the height regained in the first half of the next interval. ρ_n = R_n / A_n. `rebound_med` is the median over n = 1..23 (beat 24 has no following beat). Per-position medians are also reported, because in 4/4 beat 1 naturally has ρ < 1 and beat 4 has ρ > 1.
- **Why not "next apex ÷ previous apex":** in a continuous pattern the apex after beat n is the apex before beat n+1. That ratio averages to 1 for everybody.
- **Meaning:** a dead beat (the hand sticks at the bottom and lifts late) gives ρ < 1. A lively bounce gives about 1 or more.
- **Units:** dimensionless.
- **Filter:** `pos` (10 Hz).
- **Edge cases:** NaN if A_n < 0.05 BU or the window is filled or edge-flagged.
- **Camera variant:** this feature is camera-only in both app and study.
- **Expected (verify):** 0.7–1.1 experienced, 0.4–0.9 beginners.
- **Unit tests:** use h = A·sin(π·u^γ) on each beat interval, apex at u_a with γ = ln½ / ln u_a.
  - Sinusoid → 1 ± 0.005.
  - Early apex (u_a = 1/3) → 1.
  - Late apex (u_a = 2/3, γ = 1.7095) → sin(π·2^−γ) = **0.8195** ± 0.005 (checked).

### 3.5 Pattern accuracy (RQ3 pair, expected negative) (problem 3)

**Templates: textbook, digitised.**
- Pick **one** standard text before any data, for example Rudolf, *The Grammar of Conducting* (verify edition and figure numbers). Digitise its 3/4 and 4/4 diagrams, legato and marcato: 4 templates. The crescendo trial uses 4/4 legato.
- **Why not the tuning experts' mean path:** experts would match an expert template by construction (circular for RQ4); 2 tuning experts are too few; styles vary; teachers rate against the textbook shape.
- **How:**
  - A 20-line Python script with `matplotlib.ginput`: click 12–20 points per beat segment, mark the ictus points, save JSON.
  - Check whose viewpoint the figure uses (conductor's or ensemble's). Convert to the conductor's view, right hand: X right, Y up.
  - Ship self-drawn keypoints, not the scan, and cite the figure.
  - A conducting teacher who isn't a rater signs off the four plots before the March freeze.

```json
{ "id": "4-4-legato", "meter": 4, "style": "legato", "hand": "right", "view": "conductor",
  "source": "Rudolf 1995, Fig. … (verify)", "segments": [ {"from":1,"to":2,"points":[[0,0],[0.1,0.3],…,[-0.6,0.02]]}, … ] }
```
The SHA-256 of each file goes into `templates_version` and the pre-registration.

**Score:**

```
for each complete bar b (downbeat to next downbeat; all meter+1 beats detected, fill <= 30%):
  # the last bar of a 24-beat trial ends at the cutoff, so it is skipped: 5 bars (4/4), 7 bars (3/4)
  for each beat segment k = 1..meter: take (X,Y) from the pos track between t_k and t_{k+1}
      seg_k = resampleByArcLength(points, 21)          # removes speed: shape only
  P = concat(seg_k) ; c = mean(P) ; s = sqrt(mean(|P − c|^2))
  normalise every point: (p − c)/s                     # centre and isotropic scale, no rotation
  template bar: same steps on the template polylines
  for each k: (cost_k, len_k) = DTW(seg_k, tmpl_k, band = ±2, steps (1,0),(0,1),(1,1), Euclidean)
  d_b = Σ cost_k / Σ len_k                            # mean distance, in units of the bar's RMS radius
pattern_dist_med = median_b d_b      (NaN if fewer than 3 bars)
```

- **Left-handers:** X was already mirrored in §2.1. Test: a mirrored performance with `beatHand='left'` scores exactly the same as the original.
- **Choices made from the numeric check (`pattern_arc.mjs`):**
  - Time-uniform resampling made correct marcato and staccato bars score 0.26 just from speed differences (moving fast, then stopping). Arc-length resampling plus a ±2 band cuts that to 0.08–0.09.
  - Per-segment DTW anchors the ictus points, so a beat can't be warped onto its neighbour.

| Synthetic bar (σ = 0.01 BU jitter, 10 Hz filter) | d |
|---|---|
| exact template (any scale, position, tempo) | 0.02–0.04 |
| correct shape, marcato or staccato speed profile | 0.08–0.09 |
| keypoints jittered SD 0.05 / 0.1 / 0.2 (pattern width ≈ 1.3) | 0.10 / 0.18 / 0.33 (median) |
| pattern twice as tall / lateral travel cut to 40% | 0.18 / 0.26 |
| vertical pumping only | 1.02 |
| beats 2 and 3 on the wrong sides; mirrored pattern | 1.38; 1.42 |

- **Camera only:** in both app and study. The IMU adds nothing here.
- **Expected (verify):** experienced 0.15–0.35, beginners 0.3–1.0.
- **Unit tests:**
  - Template against itself: 0 (1e-12).
  - The ×0.4 and ×1.6 scale versions score identically (checked: 0.027217 both).
  - Mirroring as above.
  - Vertical pumping > 0.8.
  - Wrong-side beats > 1.0.

### 3.6 Beat-plane consistency
- **Definition:** `beatplane_ratio` = SD(h_n over beats 1–24) / median(A_n). Uses the `pos` track, with heights relative to the 0.5 Hz shoulder reference, so slow posture changes don't count.
- **Units:** dimensionless.
- **Edge cases:** need ≥ 12 valid beats.
- **Camera only.**
- **Expected (verify):** 0.1–0.25 experienced, 0.2–0.5 beginners.
- **Unit test:** h_n alternating ±δ with constant A gives δ·sqrt(m/(m−1))/A.

### 3.7 Size vs dynamics (crescendo trial only)
- **Trial structure:** 4/4 at 90, 12 bars: p = bars 1–4, crescendo = bars 5–8, f = bars 9–12.
- **Definitions:**
  - `size_ratio_fp` = median A_n (beats 33–48) ÷ median A_n (beats 1–16).
  - `cresc_growth_per_bar` = exp(meter × OLS slope of ln A_n on n over beats 17–32).
  - `bar_rms_radius` (the pattern-scale s from §3.5) is a secondary size measure.
- **Units:** dimensionless.
- **Camera only.**
- **Expected (verify):** experienced 1.5–3, beginners 1.0–1.5.
- **Unit test:** A = 0.4 BU in p and 0.8 BU in f gives exactly 2.
- **Open:** does the metronome play through the crescendo trial? labelBeats needs `metronomeBeats` (see §9c).

### 3.8 Student A's features (interface only)
- I provide per-beat windows in `beats_features.csv`: keys (`session_id, trial_id, rep, system, beat_n`) plus `t_prev_ms, t_ms, t_next_ms, valid`.
- Student A writes `beats_features_armchain.csv` with the same keys plus `wrist_flick_ratio, joint_share_shoulder, joint_share_elbow, joint_share_wrist`, and the trial medians in `trials_features_armchain.csv`.
- Python joins on the keys. If they would rather write these in JS core, the plug-in shape is `(trialData, beatTable) → Float64Array` per column.

## 4. Test–retest reliability (problem 4)

**The problem:** §13.3 runs each condition once, so there is no true retest.

| Option | Verdict |
|---|---|
| Split-half within a trial (odd vs even **bars**, not beats, because beats differ by position in the bar; Spearman–Brown 2r/(1+r)) | Keep as secondary. It measures internal consistency only: neighbouring bars are correlated, so it overstates reliability. |
| Optional no-sensor repeats (2 × 4/4 at 90) | Not enough. They are optional, camera-only, and confounded with straps on/off, which is their purpose. |
| **Add 2 repeat trials to the core block** | **Recommended.** |

**What to add to §13.3:**
- Core becomes 10 trials: the 8 conditions plus second takes of 4/4 legato 60 and 4/4 marcato 120. All 10 go in random order, so the repeat isn't always last. Cost: about +1.5 minutes.
- Write the IRB range as "up to 12 core trials".
- No ground-truth annotation is needed for the repeats.
- Option: give raters a repeat clip as well. That measures teachers' test–retest of a *performance*, not just of a clip.

**Analysis ([part 06](06-statistics.md) runs it):**
- Use ICC(A,1), two-way, absolute agreement (McGraw and Wong), between take 1 and take 2 across all 16 people, per condition. Average the two conditions.
- Log-transform ratio features first (S, steadiness, rebound, pattern, size).
- Bootstrap the CI over people.
- Using test-set people is fine here: the rule is pre-registered and blind to ratings and to the system comparison.
- *Reconciled (D32):* `run_test_set` computes it automatically at the start of the `ratings` stage, before any rating is read. It has no tunable parts, so it is not part of `study-v1.0` and needs no earlier run.

**Rule (pre-register):**
- Features with mean ICC < 0.5 are dropped from the RQ3 combined score, from RQ4 and from app tips.
- **H4 is tested regardless.** Its ICC is reported next to it.

## 5. App scoring (problem 5)

**What ships** is one static file, `src/core/features/norms/norms-v1.json`, imported at build time. No fetch, no per-person data.

```json
{ "schema": "maestro-norms/1", "source": "study-2027" | "provisional-textbook",
  "featuresVersion": "1.0.0", "system": "cam30", "minPeople": 5,
  "cells": { "4-4-legato-60": { "S_cam_med": { "n": 6, "median": 1.7, "q1": 1.5, "q3": 2.0,
                                               "meanLog": 0.53, "sdLogPooled": 0.21, "reliable": true }, … }, … } }
```

- **Built by** `analysis/features/build_norms.py`. One value per experienced person per cell: the mean over takes. A cell ships only if n ≥ 5. Values are rounded to 2 significant figures, with no min or max.
- **Spread:** SD is pooled across the 8 core conditions in log space, for ratio features. That steadies an SD that would otherwise rest on 6 people.
- **What the app is compared with:** cam30 features, i.e. the study camera data run through the app's own pipeline at 30 fps. A beginner at home is then compared with numbers from the same kind of system.
- **Leave one out:** when a study participant is scored for a research figure, compute that person's norms without them.
- **Consent:** add one line to the form: "aggregated statistics may appear in a public app".
- **Tempo mismatch:** the June lesson is 4/4 at 80 BPM, which isn't a study condition. My default is to interpolate means between 4/4 legato 60 and 120 in log-tempo (weight 0.415 toward 120). Simpler: move the lesson to 4/4 legato 60 or 120 (§9c).

**Before the study:** a `provisional-textbook` file carries the value thresholds below, and the UI labels it "provisional guide". The ranges are guesses from tapping and conducting norms. Two pilots in March check them, but pilot data never becomes norms.

**Tip inputs for [part 07](07-app.md).** `scoreTrial(features, norms, exerciseKey)` returns, for each category: `{value, z, band: 'good'|'close'|'workOn', valid, reliable}`.
- z is oriented so that negative means worse.
- With study norms: z = (ln v − meanLog) / sdLogPooled. For tempo error, use −|z|.
- Bands: good z ≥ −0.67, close −1.5 ≤ z < −0.67, work-on z < −1.5.

| Priority | Category | Feature (cam30) | Provisional good / close / work-on |
|---|---|---|---|
| 1 | tempo | \|tempo_err_pct_silent\|, then steadiness_all | ≤ 3 / ≤ 6 / > 6 %; ≤ 5 / ≤ 8 / > 8 % |
| 2 | beat clarity | S_cam_med | ≥ 1.6 / ≥ 1.25 / < 1.25 |
| 3 | pattern | pattern_dist_med | ≤ 0.25 / ≤ 0.45 / > 0.45 |
| 4 | rebound | rebound_med | ≥ 0.8 / ≥ 0.6 / < 0.6 |
| 5 | size | size_ratio_fp (dynamics exercises only) | ≥ 1.5 / ≥ 1.2 / < 1.2 |

**Hysteresis (proposal; [part 07](07-app.md) owns the final logic):**
- The decision value is the mean of the last 2 valid trials of the same exercise.
- A category enters work-on below −1.5 (or below the provisional "close" limit). It leaves when it rises above −0.67 in one trial, or above −1.0 in two trials in a row.
- The tip shown is the highest-priority category in work-on. If there is none, it is the highest in close. If there is none of those, the app praises the best category.
- A category can't be replaced while it is still in work-on, except by tempo after two work-on trials.
- No tip ever comes from an invalid or unreliable feature.

## 6. Output tables (problem 6)

`tools/replay` writes these to the output folder, outside the repo. Missing values are empty cells. The core outputs carry no group or split; Python joins those from `participants.csv`.

**`beats_features.csv`** (one row per labelled beat n = 1..nBeats, per trial, per system):
`session_id, participant_id, trial_id, rep, trial_order, meter, bpm_target, style, beat_hand, system, features_version, beat_n, bar, beat_in_bar, beat_in_bar_fusion, half, detected, t_prev_ms, t_ms, t_next_ms, ibi_ms, T_local_ms, h_ictus_bu, A_bu, A_m, R_bu, rebound_ratio, a_peak_cam_bu_s2, S_cam, a_peak_imu_ms2, dt_apeak_imu_ms, S_imu, imu_sat, vis_min, fill_frac, hand_src, edge, cam_valid, imu_valid`

**`trials_features.csv`** (one row per trial per system):
`session_id, participant_id, trial_id, rep, trial_order, meter, bpm_target, style, beat_hand, system, features_version, templates_version, options_hash, n_expected, n_detected, n_extra, label_ok, label_offset_suspect, fps_median, frames_dropped, sw_px, shoulder_width_m, scale_k_fit_ratio, hand_point_hand_frac, fc_cam_hz, steadiness_all, steadiness_on, steadiness_silent, n_ibi, bpm_on, bpm_silent, tempo_err_pct_on, tempo_err_pct_silent, silent_change_pct, drift_bpm_per_min, drift_pct_per_bar, S_imu_med, S_imu_iqr, n_S_imu, S_cam_med, S_cam_iqr, n_S_cam, rebound_med, rebound_b1..b4, n_rebound, beatplane_ratio, A_med_bu, A_med_m, pattern_dist_med, pattern_dist_iqr, n_bars, size_ratio_fp, cresc_growth_per_bar, bar_rms_radius_med`

**For [part 06](06-statistics.md), RQ3 (clips = 4/4 legato 60, 4/4 marcato 120, 3/4 legato 120, crescendo; `system='fused60'`, rep 1):**
> *Reconciled (D33):* only H4 is confirmatory. Tempo control is secondary (reported with a CI, as PLAN.md §3 says for the other pairs). The pattern pair, the combined score, rebound, beat plane, size and the `cam30`/`S_cam` versions are pre-registered as **exploratory, "if completed"**: F4's `heights.js` part and F6 can slip past the test-set run without a deviation. `labelBeats` (F3) gives the study's beat numbers (count from the first beat after the count-in); the beat-in-bar HMM is app-only.

- H4: `S_imu_med` against ictus clarity.
- Tempo control: `steadiness_all`.
- Pattern: `pattern_dist_med`.
- Combined score: the z-mean of steadiness (−), |tempo_err_pct_silent| (−), S_imu (+), pattern (−), rebound (+) and beat-plane (−), minus any feature failing the ICC rule. Size is left out because it exists only for one clip.
- Secondary: the same with `cam30` and `S_cam_med`.

## 7. Steps, calendar, hours, "Done when" (problem 7)

> **Schedule.** The months in this section are the council draft. **The schedule that counts is [README §6](README.md#6-milestones)**, which moves S1, S4, S4b, S6 and S5 after the pilot and sets the freeze tags (D17, D30). The hours and "Done when" criteria still apply.

PLAN §12 has no features milestone. I propose **S4b: features v1 in replay**, from late February to mid-March, ending in the freeze.

| # | When (PLAN §16) | Work | Done when | h |
|---|---|---|---|---|
| F1 | Jan, with S1 | `dsp.js`: butter2, filtfilt, resample, diff2, median/quantile/OLS (NaN-safe, explicit numeric sort comparator) | Matches a committed scipy fixture (`analysis/tools/make_dsp_fixture.py`) to 1e-10; gain 0.500 ± 0.005 at fc | 3 |
| F2 | Feb, with S2/S4 | `trialBuffer.js`, `handTrack.js`, shared `quantiseFrame` agreed with 03 | A pixel circle stays a circle at 1280×720 (1e-9); ×0.5 image scale gives identical BU tracks; a mirrored left hand gives identical X | 4 |
| F3 | Feb | `labelBeats.js` | 6 crafted cases pass: clean, 1 missing, double detection, late start, count-in motion, cutoff motion | 3 |
| F4 | Feb–early Mar | `tempo.js`, `heights.js` (A, rebound, beat plane, size) | §3.1, 3.2, 3.4, 3.6 and 3.7 analytic tests pass | 4 |
| F5 | early Mar (needs 04's `aUp`) | `sharpness.js` (S_imu, S_cam) | §3.3 tests pass; the table in §3.3 reproduces within 0.02 | 4 |
| F6 | Feb (digitising, with Student A) and early Mar (code) | `pattern.js` and 4 template JSONs, teacher-checked | §3.5 tests pass; the template plots are signed off | 7 |
| F7 | early Mar, with S5 | `index.js` `computeTrialFeatures` + `FEATURE_COLUMNS`; replay `--features` writes both CSVs; app logs `trial.summary` | Two replays give byte-identical CSVs; a 60 s trial takes < 50 ms in Node; live = replay within 1e-9 on a self-recorded session; Python loads both CSVs | 3 |
| F8 | mid-Mar, pilot | Run on 2–3 pilot sessions; choose `hand_point`; check value ranges; check 10 A values by hand against video (± 1 cm) | ≥ 90% of core trials have non-NaN main features; **tag `features-v1.0`**; the pre-registration appendix lists every `DEFAULT_FEATURE_OPTIONS` value and the template hashes | 3 |
| F9 | with S5 (see README §6) | ICC and split-half ([part 06](06-statistics.md)'s code, my spec), run by `run_test_set` at the start of the ratings stage (D32) | Reliability table produced; features unchanged since `features-v1.0` | 2 |
| F10 | late May–Jun, S7 | `build_norms.py`, `score.js`, provisional JSON (earlier if 07 needs it) | The app shows bands for a beginner trial; the norms JSON has no cell with n < 5 | 5 |

**Total:** about 38 h, about 31 of them before the freeze.

**Calendar risk:** February–March already holds S3–S6 for one student. If it slips:
- Student A digitises the templates.
- Drift slope, beat-plane and `cresc_growth` stay in v1.0 but get no further polishing.
- Nothing slips past the freeze: the definitions must be tagged before any test-set session.
- After April, the only allowed changes are bug fixes, with a version bump and a deviation note.
- **No feature parameter is ever chosen by looking at teacher ratings.** The ratings arrive in May, after the freeze.

## 8. Pitfalls
- MediaPipe y points down: height = −y. And x and y are normalised to different lengths (§2.1).
- Default `Array.sort()` is lexicographic. Always sort with `(a, b) => a − b`.
- An empty median must return NaN, never 0. The current `TempoEstimator` returns 0, which looks like real data.
- Never filter across a frame gap. Segment first.
- Off-by-one: I_n belongs to beat n. The prep-to-1 interval is excluded.
- `smoothLandmarks` (MediaPipe's own filter) adds lag and lowers S_cam. Log the setting in `session.json` and use the same setting in app and study ([part 01](01-camera.md)).
- The camera needs to be level. Camera roll leaks lateral motion into "height".
- Compare S_cam only within an exercise. S depends on tempo and articulation by design.

## 9. Interfaces

**(a) Needed from other parts**
- **01 camera:** FrameRecord with capture-time `t`, `w`, `h`, pose with visibility and both hands; anatomical hand labels confirmed (right hand 0 on pose 16); `smoothLandmarks` logged; `fps_median` and dropped-frame counts; the cam30 rule (drop every other frame).
- **02 core:** `ALGORITHM_VERSIONS.features` and `.templates` in `core/version.js`; the typedefs in `core/types.js`; deterministic detectors; the pipeline emitting `trial.start`/`trial.end`.
- **03 logger/replay:** `trial.start` events with every `TrialMeta` field (including `tClick1`, `metronomeBeats`, `rep`); click events; the shared `quantiseFrame`; a replay `--features` flag and output folder; a slot for the logged `trialFeatures` event.
- **04 fusion/IMU:** `createTiltFilter().push(sample) → {aUp}` (g, up positive, gravity removed), run over the whole session with host-ms `t`; saturation flags; fused `BeatEvent`s with bias already removed, plus `beatInBar`.
- **06 statistics:** reads both CSVs; runs the ICC and split-half (§4); the H4 sensitivity runs (k-scale; condition-centred ranks).
- **07 app:** a lesson definition (meter, bpm, style, nBeats, metronomeBeats); click times on the session clock; the trial controller filling `TrialBuffer`; tip selection consuming `scoreTrial`; "provisional" copy.
- **Student A:** `beats_features_armchain.csv` keyed as in §3.8; tape-measured `shoulderWidthM` in `session.json`.

**(b) Provided**
- `core/features/dsp.js`: `butter2`, `filtfilt`, `lowpass`, `resampleUniform`, `diff2`, `median`, `quantile`, `ols`.
- `core/features/trialBuffer.js`: `toFeatureFrame`, `createTrialBuffer`. `handTrack.js`: `buildHandTrack`. `labelBeats.js`: `labelBeats`.
- `core/features/{tempo,heights,sharpness,pattern}.js`, and `templates/{3-4,4-4}-{legato,marcato}.json`.
- `core/features/index.js`: `computeTrialFeatures(trialData, opts) → {perBeat[], trial, diagnostics}`, plus `DEFAULT_FEATURE_OPTIONS` (frozen), `FEATURES_VERSION` and `FEATURE_COLUMNS`.
- `core/features/score.js`: `scoreTrial`; `norms/provisional-v0.json`, later `norms/study-v1.json`.
- The CSV schemas in §6 and the per-beat windows for Student A.

**(c) Open questions and disagreements with PLAN.md**
1. **§11 says "all features are in body units, using tape-measured lengths".** In fact only S_imu needs metres; every other feature is a ratio. The app needs no tape measure.
2. **§11 drift "BPM per minute"** is too noisy over a 6–12 s silent half. The main measure becomes `silent_change_pct`, with the slope kept as secondary.
3. **§13.3 needs 2 repeat core trials** for the ICC rule in §11. Without them the rule can only use split-half, which overstates reliability. *Adopted as a protocol change ([decision log](README.md#5-decision-log), D13); it adds about 1.5 minutes per session.*
4. **H4 pools 4 clip types.** S differs by design between legato and marcato, and teachers may also rate marcato as clearer. A pooled ρ is partly a condition effect. I propose pre-registering a second, sensitivity analysis: Spearman on ranks centred within condition, or the mean of the within-condition ρ values. *[Part 06](06-statistics.md) §5.1 goes further and makes the within-type (stratified) ρ the primary H4 statistic; that is flagged for the students to accept or reject.*
5. **The June lesson is "4/4 at 80 BPM"**, which isn't a study tempo. Either move it to 4/4 legato 60 or 120, or accept interpolated norms (my default, labelled). *Decision ([decision log](README.md#5-decision-log), D15): keep 80 BPM, the friendliest beginner tempo, and use norms pooled over the 4/4 study trials, labelled as such in the app.*
6. **Crescendo trial:** does the metronome sound throughout, and does it have a prep beat and cutoff like the core trials? labelBeats needs `metronomeBeats` and `nBeats = 48`.
7. **Metre scale:** the perspective (about +15–25%) and the MediaPipe-shoulder-versus-acromion ratio are unmeasured (verify on the pilot with a metre stick). They shift S_imu's absolute value but hardly its ranks. The k-fit diagnostic reports the size of the effect.
8. **All "expected ranges" and provisional thresholds are guesses.** Check them on the pilot.
