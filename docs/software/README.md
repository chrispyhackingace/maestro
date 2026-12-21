# Maestro software plan (Student B)

*Written 2026-12-20 as the detailed build plan behind [PLAN.md](../../PLAN.md) §7–§16. A council of eight specialist agents each wrote one part: camera, core, logger and replay, fusion, features, statistics, app, and build/deploy. Most of them ran small experiments in a sandbox copy of this repo. The lead merged the parts and settled the conflicts (§5, D1–D25). A red-team reviewer then attacked the merged draft. Its 3 blockers and 16 major findings are fixed in this version (D26–D37, and the rewritten calendar and capacity in §6–§7). The one left to the students, keeping the council's prototype code, was declined on 21 December (D38), and the hours include that.*

**How to read it**
- This file covers the short version, the architecture, the one contract every part uses, the decisions, the calendar, what to cut, and the freeze.
- The part files say how each piece is built: files, functions, algorithms, tests with numeric "Done when" criteria, and hours.

| Part | Covers | PLAN.md milestones |
|---|---|---|
| [01 Camera pipeline](01-camera.md) | webcam, `requestVideoFrameCallback` loop, MediaPipe, body units, video recording, offline full-rate reprocessing | S0, S1, S2, S4 |
| [02 `src/core`](02-core.md) | module system, pipeline API, camera beat detector v2, beat-in-bar, synthetic strokes, tempo and dynamics | S1 |
| [03 Logger and replay](03-logger-replay.md) | session format v1, crash-safe logger, Node replay CLI, Python loader | S2, S4, S5 |
| [04 Fusion A and the IMU path](04-fusion.md) | hub packet contract, Web Serial reader, clock fit, orientation, IMU beat detector, beat fusion | S3, S6 |
| [05 Features](05-features.md) | steadiness, tempo, ictus sharpness (H4), rebound, pattern, beat plane, size; norms and tips | new S4b, S7 |
| [06 Statistics](06-statistics.md) | 240 fps ground truth, annotation helper, matching, H1/H2/H4, Holm, power, pre-registration, figures | S5, S6 |
| [07 Beginner app](07-app.md) | React structure, hand roles, the "4/4 at 80 BPM" lesson, score and tip, public-site UX | S0, S7 |
| [08 Build and deploy readiness](08-deploy.md) | S0 cleanup, self-hosted MediaPipe, public/research builds, headers, CI, domain day | S0, D |

**Conventions**
- **Where this file and a part disagree, this file wins.** The parts were edited to match, and each edit points to the decision that caused it.
- "I" in a part means that part's author.
- **[tested]** means a council experiment ran it (Node 22, Chromium 158 headless, Python 3.13). Those experiments lived in the session's scratch space and are **not in the repo**; the students chose not to keep the prototype code (D38, §13). Their results are written into the parts.
- **(verify)** means it could not be confirmed and must be checked before anything depends on it.
- Hours assume Student B, at 8–10 h a week from January.

---

## 0. The short version

**Scope.** Student B's half of [PLAN.md](../../PLAN.md) §16:
- the camera pipeline, `src/core`, the logger and replay;
- beat fusion ("Fusion A");
- features;
- statistics for RQ1 and RQ3;
- the beginner app;
- making the public app ready for a domain, without connecting one.

**What the council found that changes the build**
1. **Today's camera beats are 65–250 ms late and depend on the frame rate.** `BeatTracker` smooths per frame and times the beat after the rebound.
   - Measured on synthetic strokes: +120–140 ms at 30 fps, +63–71 ms at 60 fps, +214–246 ms at 15 fps.
   - The new detector (v2: a time-based local quadratic) has |bias| < 2 ms and an SD of 8–16 ms at 60 fps.
   - Without v2, H1 would compare the IMU with a strawman ([02](02-core.md) §6).
2. **The timestamp is taken after inference.** The current hook stamps frames in `onResults`, 20–40 ms late with jitter. The new frame loop uses `requestVideoFrameCallback` and its `captureTime` ([01](01-camera.md) §1).
3. **A laptop will not run Holistic at 60 fps live.**
   - So the session records `video.webm`.
   - The pre-registered 60 fps camera condition comes from offline reprocessing of every frame.
   - The 30 fps condition re-runs MediaPipe on every other frame ([01](01-camera.md) §7, D6).
4. **Browser receipt time is a poor clock for the IMU.** It is off by 30–46 ms at the 99.9th percentile.
   - A lower-envelope clock fit on hub timestamps gets under 0.7 ms ([04](04-fusion.md) §2).
   - A 115200-baud UART cannot carry three IMUs at 225 Hz, so the hub must use native USB.
5. **H1 may be limited by the beat definition, not the sensor.**
   - In simulation the IMU acceleration peak sits 19–35 ms (SD) from the "lowest point" on legato strokes, against 4 ms on marcato.
   - Measure this on real data in early March, before pre-registering ([04](04-fusion.md) §8c, §10 risk R3).
6. **The plan is bigger than one student.**
   - The full build is about 430 h. The study path alone is about 300 h, or 280 h if Student A takes the IMU decoder and the phone sync. That includes about 16 h for rewriting the IMU and fusion code from scratch, because the prototypes aren't kept (D38).
   - At 8–10 h a week, the time available before the test-set run (now in June, D34) is about 155–165 h. That is 1.7–1.8× too little.
   - Working 12–14 h a week from February makes January–March fit, just. April to mid-June stays about 40–70 h short. It closes only if a helper (L4) and the smaller study (L10) both happen, and even then only at the upper end.
   - §7 gives the levers, a recommended combination, and dated triggers. **Decide by 10 January.**
7. **The public app can be deployed safely, but nothing is linked.**
   - It is camera-only, MediaPipe is self-hosted, and a strict CSP is written.
   - No video or data leaves the device.
   - Host, domain and DNS are untouched. Domain day is in July, with an adult account owner ([08](08-deploy.md) §7).

**Statistics recommendations the students must accept or reject** (§12):
- H1 tests "fused better than camera", and the 40% becomes an estimate checked against a target.
- H4 uses a within-exercise (stratified) Spearman with a person-level permutation p-value.
- No bootstrap p-values at n = 12.

---

## 1. Scope

| In scope (Student B) | Interfaces only (Student A owns) | Not now |
|---|---|---|
| Camera capture, MediaPipe, body units, video, reprocessing | Firmware, hub, wearables, calibration jigs | Buying a domain, a hosting account, DNS, any deploy |
| `src/core`: camera beat v2, beat-in-bar, tempo, dynamics, features, feedback | Joint angles, wrist-height gap filling, RQ2/H3 | Web Bluetooth, the full practice ladder |
| Logger, session format, Node replay, Python loader | Shake, LED and tap timing tests; VQF cross-check | MediaPipe tasks-vision migration (optional after June, [01](01-camera.md) §3) |
| **Fusion A** = beat fusion (PLAN §10 steps 1–5); IMU ingest, clock fit and IMU beat detector because fusion needs them | Python hub decoder (must pass the shared fixture) | |
| Features, ground truth, statistics for H1, H2, H4 and the RQ3 pairs; Holm across H1–H4 | `H3.json` result for Holm (§9) | |
| The beginner app and its deploy readiness | | |

**"Fusion A"** is read as **beat fusion**: the IMU gives the beat time, the camera gives the beat number and the visibility gate. "Fusion B" in the sense of joint angles and gap filling stays with Student A. If the students meant something else, only part 04 §5 changes.

---

## 2. Architecture

```
LIVE (research build, lab laptop, http://localhost:4100)
 webcam ─getUserMedia─► frameLoop (rVFC: t = captureTime, 1 send in flight) ─► poseRunner (Holistic 0.5.1675471629)
    │                                                                              │ FrameRecord
    └─► MediaRecorder ─► video.webm                                                ▼
 hub (USB CDC) ─Web Serial worker─► packets.js ─► imuStream.js + clockFit.js ─► ImuSample ─┐
 trial runner + Web Audio metronome ─► control events (trial.start, metronome.click, …) ───┤
                                                                                            ▼
                                     core/runner.js: quantise → add k, trial ─┬─► logger worker (OPFS) ─► Export ─► SSD session folder
                                                                              ▼
           src/core/pipeline.js:  landmarks → cameraBeat v2 → beatInBar ─┐
                                  calibrate → orientation → imuBeat ─────┴─► fusion A ─► tempo, dynamics ─► state() for the UI

OFFLINE (lab laptop)
 video.webm ─► /reprocess page (mediabunny + same poseRunner) ─► frames.full.jsonl, frames.d30e.jsonl, frames.d30o.jsonl
 session folder ─► tools/replay (Node, the same src/core) ─► replay-<tag>/<system>/ beats.csv, trials.csv, features, qc.csv
 phone 240 fps clips ─► analysis/ (Python): LED clock fit, annotation, matching, H1/H2/H4, Holm, figures, tables

PUBLIC (static site, later on a domain)
 webcam ─► the same capture + src/core, camera only ─► lesson ─► score + one tip. Nothing stored except localStorage; nothing sent.
```

## 3. Repo layout once S2 lands
```
src/core/        pure ES modules (package.json {"type":"module","sideEffects":false}); runs in Chrome, Jest and Node
  version.js config.js types.js pipeline.js runner.js
  schema/ landmarks/ beats/ imu/ sync/ fusion/ tempo/ dynamics/ features/ feedback/ framing/ protocol/ testing/
src/capture/     browser-only: frameLoop, cameraSource, poseRunner, recorder, reprocess, hubWorker, hubReader
src/logger/      browser-only: writer worker, OPFS sink, export
src/research/    research-only UI (`ResearchSession.jsx`, trial runner, D35); reached only through the flavour check
src/app/         the public app (the lesson, July); the old components stay until D
tools/replay/    Node replay CLI;   tools/hubsim/  synthetic hub stream
analysis/        Python package (06 §1);   study/  frozen config, manifests, pre-registration text
scripts/         build.mjs, serve-build.mjs, copy-mediapipe.mjs, check-*.mjs
docs/software/   this plan
```
Real session data never enters the repo (§4.6, D14, D28; the ignore list is in [08](08-deploy.md) §1.4).

---

## 4. Contract v1

Every part uses these names. A change after `prereg-v1.0` needs a version bump and a deviation note.

### 4.1 Time
- Every time inside core is **milliseconds on the session clock**: `t = performance.now() − session.clock.originPerfMs`, a float, written with 3 decimals.
- IMU device µs reach this clock through the clock fit **before** they enter core ([04](04-fusion.md) §2).
- Core never reads a clock. Time comes only from records.

### 4.2 `FrameRecord` (`frames.jsonl`, one per processed frame; key order fixed)
```
{ k, trial, i, t, tSource: 'captureTime'|'presentationTime'|'now', tArr, mediaTime, presentedFrames,
  w, h, inferMs, led?, pose: [[x,y,z,vis]×33]|null, poseWorld: [[x,y,z,vis]×33]|null,
  rightHand: [[x,y,z]×21]|null, leftHand: [[x,y,z]×21]|null }
```
- `k`: the global arrival counter shared by frames, IMU rows and events (D2).
- `i`: the live frame number.
- `tArr`: when the result arrived, after inference. Part 01 first called it `doneT`.
- `led`: mean luma of the Setup-chosen LED region.
- Landmarks are MediaPipe-normalised. Hands carry no visibility. `rightHand` is the **subject's** right hand ([01](01-camera.md) §5).
- **Reprocessed files** (`frames.full.jsonl`, `frames.d30e.jsonl`, `frames.d30o.jsonl`) use the same keys, with these differences:
  - `vi` (the frame index in `video.webm`) replaces `i`;
  - `tSource: 'pts'`;
  - no `k`, `trial` or `tArr`. Replay adds `trial`, plus `tArr = t + the session's median live latency` (D6).

### 4.3 `ImuSample` (`imu.csv`, one row per sample)
```
k,trial,dev,seq,tDevUs,tHubUs,t,tArr,ax,ay,az,gx,gy,gz,flags
```
- `dev`: hand, forearm or upper.
- `seq` and `tDevUs`: unwrapped integers.
- `tHubUs`: the sample's node time mapped to hub µs. LED flashes use the same clock.
- `t`: the live clock-fit time.
- Accel is in g and gyro in °/s, at **factory scale, uncalibrated**. Calibration lives in `session.json` and is applied inside core (D11).
- `flags` bit values:

| Value | Meaning |
|---|---|
| 1 | accel saturated |
| 2 | gyro saturated |
| 4 | sensor read error |
| 8 | gyro value repeated |
| 16 | node low battery |
| 32 | clock fit warming up |
| 64 | first sample after a gap |

- Raw serial bytes are also kept, in `hub.bin` and `hub_chunks.csv`, so `imu.csv` can be rebuilt exactly (D12).

### 4.4 `BeatEvent` (an `events.jsonl` line with `kind: "beat"`)
```
{ k, kIn, t, kind:'beat', trial, source:'camera'|'imu'|'fused', system?, algo:'<name>@<x.y.z>', confidence,
  beatInBar?, matched?, latencyMs, meta? }
```
- `kIn`: the `k` of the input that triggered the beat.
- `system`: one of `cam60|cam30|imu|fused60|fused30` (replay only).
- `confidence`: 0–1.
- `beatInBar`: 1 to the meter.
- `latencyMs`: data time from the beat to its decision.

### 4.5 Event kinds
The table is in [03](03-logger-replay.md) §1.5. Reconciled names (D8):

| Group | Kinds |
|---|---|
| Trial | `trial.start`, `trial.end`, `trial.redo` |
| Stimulus | `metronome.click`, `audio.clockMap` |
| Sync | `led.flash`, `clock.fit`, `sync.offset` |
| Hub | `imu.gap`, `imu.status`, `imu.nodeReboot`, `serial.reconnect` |
| Outputs | `beat`, `trial.summary`, `feedback`, `fusion.reject` |
| Health | `ui.*`, `camera.*`, `recorder.*`, `logger.*` |

- `led.flash` is `{n, train: 'start'|'end', tHubUs, tCmd}`, one line per flash of the 3-flash trains.
- `INPUT_KINDS` (fed to the pipeline by replay): `trial.start`, `trial.end`, `metronome.click`, `sync.offset`, `config.set`.
- `trial.start` carries everything its consumers need: `cond, attempt, block, order, seed, rep, meter, bpm` (= 02's `expectedBpm`), `articulation, beats, metronomeBeats, occlusion, beatHand, firstBeatIsDownbeat, tClick1, tStart, tEnd`. `tClick1` is the session-ms time of the click for beat 1; `tStart`/`tEnd` are the planned window.
- `metronome.click` carries `bar, beatInBar, n, isCountIn, audible, tSched, ctxTime`; its `t` is the AudioContext time mapped through the latest `audio.clockMap`. The full table is in [03](03-logger-replay.md) §1.5.

### 4.6 Session folder
```
<SSD>/maestro-data/sessions/<code>-S<n>/
  session.json  frames.jsonl  imu.csv  events.jsonl  video.webm  hub.bin  hub_chunks.csv  sync.csv  SHA256SUMS
  frames.full.jsonl  frames.d30e.jsonl  frames.d30o.jsonl        (offline reprocessing)
  phone/  replay-<tag>/<system>/                                   (added later)
```
The `session.json` fields are in [03](03-logger-replay.md) §1.1, plus the `imu` and `sync` blocks from [04](04-fusion.md) §2.5. Codes:

| Code | Used for |
|---|---|
| `P01…` | study participants |
| `PILOT01…` | pilots |
| `DEV01…` | self-tests |
| `SYN01` | synthetic fixtures |

### 4.7 Pipeline API ([02](02-core.md) §2.2)
```js
createPipeline({ config }) → { pushFrame(rec), pushImu(s), pushControl(ev), flush(), state(), lookAheadMs(), versions }
```
- Each `push*` returns the events it caused.
- Camera outputs never depend on IMU input.
- Fusion decides only once both streams' data watermarks have passed. It uses no time-outs.
- **Determinism:** same input, same output. Live and replay must agree within **0.001 ms** (Chrome and Node may differ in the last bits of `Math.exp`). The rules are in [02](02-core.md) §2.3.
- `core/runner.js` quantises every record **before** the pipeline and the logger see it ([03](03-logger-replay.md) §1.2).

### 4.8 Versions, config, systems
- `ALGORITHM_VERSIONS = { landmarks, cameraBeat, beatInBar, tempo, dynamics, imuBeat, fusionA, features, templates }`; `algo = name@version`.
- `resolveConfig()` throws on unknown keys. `configHash()` goes into `session.json` and every replay manifest.
- **RQ1 systems** (D6), all modes of one `beatFusion.js` ([04](04-fusion.md) §5):

| System | Frames | Hand IMU | Fusion mode |
|---|---|---|---|
| `cam60` | `frames.full` | — | camera |
| `cam30` | `frames.d30e` (`d30o` = second phase) | — | camera |
| `imu` | — | yes | imu |
| `fused60` | `frames.full` | yes | fused |
| `fused30` | `frames.d30e` | yes | fused |
| `app` | live frames | — | camera (the public app) |

### 4.9 Body frame and hand point (D3, D4)
- **1 BU** = shoulder width in pixels (pose 11–12; x and y in pixels first, so the units are isotropic).
- **Beat-hand frame:** x points outward toward the beat-hand side; y points up. The origin is mid-shoulder.
- **Scale:** live code uses a causal 10 s median; features use the trial median.
- **Hand point** = the midpoint of hand landmarks 0 and 9: the back of the hand, where the IMU shell and the annotators' marker sit. When the hand model drops out, the pose wrist plus a learned offset stands in.
- **Metres:** `pxPerMetre` from a 1 m tape hung at the participant's spot. `shoulderWidthM` is the sensitivity check (D21).

### 4.10 Build flavours (D1)
- `REACT_APP_FLAVOUR=research` builds the research app. **Unset means public.**
- Research code is reached only through the literal check `process.env.REACT_APP_FLAVOUR === "research"` at each `import()` ([08](08-deploy.md) §4).
- `build-research/` is served only at `http://localhost:4100` on the lab laptop and is **never deployed**.
- `check-public-build.mjs` fails the public build if any research API string is in it.

---

## 5. Decision log

These settle disagreements between the parts or with PLAN.md. "Raised by" names the parts that disagreed.

| # | Decision | Why | Raised by |
|---|---|---|---|
| D1 | One flag, `REACT_APP_FLAVOUR`; unset = public | 03 and 07 already used it; the literal check lets the bundler drop research code | 03, 07, 08 |
| D2 | Explicit pipeline methods (`pushFrame/pushImu/pushControl`). One global arrival counter `k` across frames, IMU and events. The video frame index is `vi`, not `k`. | Replay must interleave inputs exactly as live did | 01, 02, 03 |
| D3 | One body frame: BU = shoulder width; beat-hand frame (x outward, y up); causal 10 s median live, trial median offline | The beat-in-bar templates and pattern features need the beat-hand frame; 05 had "+ toward the conductor's right" | 01, 02, 05, 07 |
| D4 | Hand point = midpoint of hand landmarks 0 and 9 | Matches the IMU shell and the 240 fps marker, so all three systems time the same spot | 01, 02, 05 |
| D5 | `smoothLandmarks: false` everywhere (study and app); smoothing happens in core | MediaPipe's filter adds an unmeasured, speed-dependent lag and smooths visibility; it would also make 30 fps by decimation unfair | 01, 02, 04, 06 |
| D6 | The pre-registered camera conditions come from **offline reprocessing**: cam60 = every frame of `video.webm`, cam30 = MediaPipe re-run on every other frame by time (`d30e`; `d30o` as a replica). Live frames are for the app and for QC. Reprocessed frames get a simulated `tArr = t + median live latency`; IMU keeps its logged `tArr`. | A laptop can't run Holistic at 60 fps live. Dropping logged landmark rows is not a real 30 fps camera. | 01, 03, 06 |
| D7 | Replay `--clock refit` (offline centred clock fit) is primary for the RQ1 systems. `--clock live` is the exact live-vs-replay check and a sensitivity analysis. | The study systems already use offline frames; the refit is slightly more accurate | 03, 04 |
| D8 | Event names use 03's dotted kinds. Renames: `click` → `metronome.click`, `clock_map` → `audio.clockMap`, `redo` → `trial.redo`, `trialStart`/`trialFeatures` → `trial.start`/`trial.summary`, `sync_flash`/`ledFlash` → `led.flash` (with `train`, `tHubUs`), `nodeReboot` → `imu.nodeReboot`, `hubReconnect` → `serial.reconnect` | One vocabulary for the logger, replay and Python | 03, 04, 05, 06, 07 |
| D9 | **One bias procedure and one file**, `study/config/bias_v1.json`, made by `analysis/maestro/bias.py`. Inputs: the 4 clean trials of each of the 4 tuning participants. Steps: replay with `--bias zero` and use `tRaw`; match ±150 ms, take the median b₀; re-match at ±70 ms; take each participant's median; bias = the median of the 4. Keyed by variant name (`cam60`, `cam30`, `imu`). Replay writes the corrected `t` next to `tRaw`, and statistics never subtract the bias again. | 04 and 06 had different procedures and file locations. Equal weight per tuning participant; occlusion can't shift the camera bias. | 04, 06 |
| D10 | One IMU smoothing filter: 04's 20 Hz Gaussian FIR, for both the IMU beat time and a_peak in sharpness. Camera tracks keep 05's zero-phase Butterworth. | A Butterworth overshoots next to marcato spikes and inflates a_peak. The beat time and a_peak should come from the same curve. | 04, 05 |
| D11 | `imu.csv` and `ImuSample` are uncalibrated (factory scale). `core/imu/calibrate.js` applies Student A's 6-position calibration from `session.json`. | The same numbers go into live and replay, and a corrected calibration needs no re-recording | 03, 04 |
| D12 | Log the raw serial bytes (`hub.bin`, `hub_chunks.csv`, `sync.csv`). `imu.csv` stays the file replay reads. | Bugs in decoding can be fixed after the fact; PLAN decision 5 | 04 |
| D13 | Add **2 repeat core trials** per session (about 1.5 min) | §11's ICC rule needs repeats; split-half alone overstates reliability | 05 |
| D14 | **Never commit a photo or video of a real person.** Test clips are generated, or made from a CC0 photo of an adult with its licence recorded. | Both students and most participants are minors; the repo is public | 07 (fixed) |
| D15 | Keep the June lesson at 4/4, 80 BPM, with norms pooled over the 4/4 study trials, labelled as such | 80 BPM is the friendliest beginner tempo; no study trial is at 80 | 05, 07 |
| D16 | The public build has no "Download beat log" and no HEIC upload. Revisit at D. | Keeps the public rule simple: nothing is recorded | 03, 08 |
| D17 | Freeze tags: `prereg-v1.0` (late March), `study-v1.0` (after tuning, before any test participant is scored), `features-v1.0` (D32), `annotations-v1.0`. The research build used for data collection is `prereg-v1.0`. | 04, 07 and 08 used `study-v1.0` for the March tag; 06's two-stage scheme is clearer | 04, 06, 07, 08 |
| D18 | Video: H.264, then VP8, at 8 Mbps with 1 s chunks; ask for at least 8 GB of OPFS quota and check `navigator.storage.persist()` | Tested decode with mediabunny; about 60 MB/min | 01, 03 |
| D19 | Jest (CRA) for `src/`; `node --test` for `tools/`. CI in S0. Vite and Node 24 move to milestone D (June). | A toolchain change in the IRB and demo month is a risk for no study gain | 02, 03, 08 |
| D20 | Score = timing only (tolerance max(60 ms, 3√2·σ_cam)). The one tip comes from 05's feature bands with 07's hysteresis. | Timing is the one thing the camera measures well at 30 fps; six experienced conductors can't make a full norm | 05, 07 |
| D21 | Metres via `pxPerMetre` (a hung tape at the participant's spot); `shoulderWidthM` × BU as the sensitivity check; choose after the pilot | A direct measurement at body depth beats anatomy plus a landmark that isn't the acromion | 01, 05 |
| D22 | Fusion rule 4 is made stricter: the camera must cover the window, be tracking real motion and show no downstroke. θ is chosen on the tuning set from {0.5, …, 0.9, off}. | MediaPipe can be confident but wrong under occlusion; "off" lets the data disable the rule | 04 (confirm, §12) |
| D23 | Clock-sync split: Student A owns firmware timestamps and the shake, LED and tap tests; Student B owns `clockFit.js` and the camera↔IMU offset | PLAN §16 gives "clock sync" to A, but the fit runs in the browser | 04 (confirm with A) |
| D24 | **Until `study-v1.0`, run beat detectors, fusion and features only on pilot, dev, synthetic and tuning sessions.** Test sessions get data checks only (validation, frame and IMU counts). `tools/replay` refuses a test-split session before the tag exists unless given `--qc-only`. | This is what lets the analysis code be finished in April and May without weakening the pre-registration | lead (§7) |
| D25 | The live beat flash uses the raw detector (IMU, or camera without a hub). Fused beats drive the after-trial feedback, the log and the analysis. | Fused output lags about 300 ms by design | 04, 07 |
| D26 | The exact live = replay check runs on ≥ 2 dev sessions recorded with the `study-v1.0` build. Study sessions, recorded with `prereg-v1.0`, get the logger round-trip and QC checks only. The prereg build records and shows recording health; **no beat feedback is shown to participants during study trials.** | The core port and fusion are written after the prereg freeze, so study sessions' live beats can't match `study-v1.0` code; a flash from an old or late detector would change how people conduct | 03, 04 (red team M4) |
| D27 | Study replays use `--profile study`: a frozen `study/config/replay_profile.json` with `clock: "refit"`, the frames file per system, the bias file, θ, `winFracOfIbi` and the live-latency constant. Every logged input carries `tArr`; reprocessed frames are merged with `mergeInputs()` ([03](03-logger-replay.md) §4.1). | One missing flag would silently change H1; reprocessed frames have no `k` | 03, 06 (M2, M8) |
| D28 | One ignore list ([08](08-deploy.md) §1.4); the path guard `/(^|\/)(P|PILOT|DEV)\d{2,}([-_\/.]|$)/`; a content scan for `"participant":{"code":"P` | Two lists had different gaps; the old regex missed `annotations/P07/…` and every `DEV01` path | 03, 08 (M13) |
| D29 | The `session.json.sync` schema is 04's. Phone frames are fitted to `led.flash.tHubUs`, then mapped with the same refit hub → host map as the IMU, which replay writes to `clock.json` | Fitting to the live-mapped `t` put a live-vs-refit difference into the reference | 03, 04, 06 (M14) |
| D30 | §6 here is the schedule; the month columns in the parts are the council's drafts. `ALGORITHM_VERSIONS` is bumped at `study-v1.0`, not at prereg. | The parts kept contradicting calendars | all (M7) |
| D31 | Pre-registered tuning order, all on the 4 tuning participants: (1) `winFracOfIbi` maximises F1 on `cam60`, and `cam30` uses the same value; (2) the `cam60`, `cam30` and `imu` bias from a `--bias zero` replay, using `tRaw` (D9); (3) θ from the D22 grid maximises `fused60` F1, and ties go to "off"; (4) the residual fused bias is measured and reported, not applied. All of it goes into `replay_profile.json`. | The parameters depend on each other; with no order and no objective they could be tuned to taste | 02, 04 (M9) |
| D32 | The features freeze separately as `features-v1.0`: after `study-v1.0` is allowed, but before `--stage ratings`. Until then feature code runs only on pilot, dev, synthetic and tuning sessions. The reliability rule (ICC(A,1) on the D13 repeats ≥ 0.5; split-half reported; H4's S exempt) is computed by `run_test_set` on all participants at the start of the ratings stage, blind to ratings. | Ratings stay sealed until that stage, so freezing the features before it protects H4; the rule has no tunable parts, so it needs no earlier run | 05, 06 (M10, B3) |
| D33 | **Confirmatory:** H1 (`cam60` vs `fused60`), H2, H4 (S), and Student A's H3. **Secondary** (reported with CIs, as PLAN §3 says): the steadiness pair, F1 on clean trials, fused vs hand IMU. **Exploratory, "if completed":** `cam30`/`fused30`, the pattern pair, rebound, beat plane, size and the combined score. In the study, beat numbers come from [05](05-features.md)'s `labelBeats` (counting from the first beat after the count-in); the beat-in-bar HMM is for the app. | Cutting a promised analysis later would be a pre-registration deviation, and the April–May block can't hold everything | lead (B3, M16) |
| D34 | Lever L9 is taken now: the test-set run moves to June and the lesson (S7) to July | May can't hold the analysis code, the tuning and the run | lead (B3) |
| D35 | One research component, `src/research/ResearchSession.jsx`, owned by 03 (5 + 6 h). 07 supplies the trial-runner panel and the IMU setup card inside it. | 07's "research view" and 03's step 6 were one thing under two names, counted twice | 03, 07 (M15) |
| D36 | The tuning positions are drawn before `prereg-v1.0` and printed in the OSF text. `study/allocation.json` maps positions to P-codes as sessions happen. Replay refuses non-tuning P-codes before `study-v1.0` unless `--qc-only`. | D24 needs a split that is machine-readable and fixed before anyone is enrolled | 03, 06 (M11) |
| D38 | The council's prototype code is **not** kept in the repo (the students' decision, 21 December). Lever L2 is declined: 04 is counted at about 80 h instead of 64; 02, 05 and 06 lose their starting code too, which isn't measured. S6.2 in March uses quick first versions of both detectors, written for it. | The students' call | students |
| D37 | After `prereg-v1.0`, CI freezes only the recording path (`src/logger/`, `src/research/`, `src/core/schema/`, `core/runner.js`, `useHub` and the live parts of `src/capture/`). `study-v1.0` and `features-v1.0` are enforced by `frozen.sha256` in `run_test_set`. The study laptop builds from the tag in a git worktree ([08](08-deploy.md) §6). | Freezing all of `src/core` would block the April–May work, and the override label would stop meaning anything | 07, 08 (M5) |

---

## 6. Milestones

PLAN.md's S0–S7 stay. Two are added (S4b, D). The order inside the spring changes so the **recording path** is finished first (§7), and the test-set run moves to June, with the lesson in July (D34). **This table is the schedule** (D30): the month columns in the parts are the council's drafts. It assumes levers L1, L2, L5 and L9, and L3 from February; §7.1 shows the hours per month against capacity.

| # | Work (parts) | When | Done when |
|---|---|---|---|
| **S0** | Cleanup, lockfile, pins, self-hosted MediaPipe, beat-hand fix, camera-check view, CI ([08](08-deploy.md) §1, [01](01-camera.md) C0, [07](07-app.md) R0); the `src/core` scaffold and purity checks ([02](02-core.md) step 1), which the logger's schema code needs | Jan wk 1–2 | `rm -rf node_modules && npm ci && npm test && npm run build` passes; the app tracks with jsdelivr blocked; raising the right hand lights "Beat hand (right) visible"; the camera-check view shows measured fps and `inferMs` on the study laptop |
| **S2** (before S1) | rVFC frame loop, camera source, pose runner, recorder ([01](01-camera.md) C1.2, C2.1–C2.4, C2.7); logger, session format, minimal loader ([03](03-logger-replay.md) steps 1–10); `ResearchSession.jsx` with the trial runner and metronome ([03](03-logger-replay.md) step 6, [07](07-app.md) R7, D35) | Jan wk 2 – Feb wk 4 | A 10-minute real session: every camera frame is processed or counted, and present in `video.webm`; killing the tab loses ≤ 1 s; Python loads it; the trial order is reproducible from the code |
| **S3** | Hub protocol v1, `useHub`, Web Serial worker, raw-byte logging ([04](04-fusion.md) J1, S3.4–S3.6); the decoder, `imuStream` and hub simulator go to Student A under L1 (S3.1–S3.3) | Jan wk 2 (protocol); Feb – Mar wk 1 | 10-minute hardware run: < 0.1% sample gaps per sensor, 0 CRC errors, `usbDropped` = 0, replug recovers in < 3 s, `hub.bin` rebuilds `imu.csv` bit-exactly |
| **Pilot + pre-registration** | Reprocess page ([01](01-camera.md) C4.1); annotation helper ([06](06-statistics.md) ST8); **beat-point check on `frames.full` with quick first versions of both detectors ([04](04-fusion.md) S6.2, D38), numbers by 22 March**; power appendix (ST4); pilot end to end (ST9); tuning positions drawn (D36); OSF text (ST10). With L3's spare hours: the `analysis/` package on synthetic data (ST1–ST3). Student A (L1): phone check and LED clock fit (ST5–ST6). | Mar | Pilot on 2–3 people recorded end to end; annotation within-1-frame agreement ≥ 90%; S6.2 numbers in hand; **`prereg-v1.0` tagged and OSF submitted before session 1** |
| **Sessions** | 16 participants, about 4 a week, both students; the tuning participants are annotated first (ST12) | Apr | Every session passes the QC checks (`qc.csv`, logger round-trip); the 4 tuning participants are annotated by 30 April |
| **S1** | `src/core` port: synth, camera beat v2, pipeline, body frame ([02](02-core.md) steps 2–6, 9–11; [01](01-camera.md) C1.1) | late Apr – May wk 1 | [02](02-core.md) Tier 1 and Tier 2 tests pass; old-vs-v2 table reproduced within ±1 ms; two runs bit-identical |
| **S4** | Replay CLI, `--profile study`, `mergeInputs`, outputs ([03](03-logger-replay.md) steps 11–15, D27); `alignRecording` and the checks ([01](01-camera.md) C4.2–C4.3) | May wk 1–2 | Two replays byte-identical; reprocessed frame count = `ffprobe` count; live = `--clock live` replay within 0.001 ms on ≥ 2 dev sessions recorded with the candidate `study-v1.0` build (D26) |
| **S6** | Orientation, IMU beat detector, beat fusion, systems ([04](04-fusion.md) S6.1, S6.3, S6.5); camera offset (S6.4); tuning in the pre-registered order (S6.7, D31) | May wk 2–4 | [04](04-fusion.md) §6 rows pass; `replay_profile.json`, `bias_v1.json` and θ committed |
| **S5** | `analysis/` package (if not done in March), matching, metrics, stats, clips and rater sheets, guard ([06](06-statistics.md) ST1–ST3, ST11, ST13) | May | ST1–ST3 "Done when" pass; clips out to raters by 15 May; **`study-v1.0` tagged and Addendum A on OSF by 31 May, before any test participant is scored** |
| **S4b** | Features for H4 and steadiness in replay ([05](05-features.md) F1–F3, F5, F7, F8 and the tempo part of F4); the exploratory features (D33) only if time allows | late May – Jun wk 1 | Two replays give byte-identical feature CSVs; ≥ 90% of pilot core trials have non-NaN S and steadiness; **`features-v1.0` tagged and Addendum A2 posted before `--stage ratings`** (D32) |
| **Test-set run** | `annotations-v1.0`; then `--stage timing` (H1, H2), `ratings` (the reliability rule first, then H4), `holm` ([06](06-statistics.md) §8.3, ST14) | Jun wk 1–3 | T3 filled; every figure rebuilt by one command |
| Write-up | Final report and presentation (PLAN §16) | late Jun | — |
| **S7** | The "4/4 at 80 BPM" lesson, score, one tip, norms ([07](07-app.md) §5–§6, [05](05-features.md) F10) | Jul (D34) | 4 of 5 beginners who aren't the developers reach the results screen within 5 minutes and can say the tip back |
| **D** | Deploy readiness: privacy page, credits, icons, CSP job; optionally Vite ([08](08-deploy.md) §3, §7) | Jul | `check:public` green; 0 CSP violations in CI; `docs/DEPLOY.md` written. **Domain day is a separate step, with the adult owner.** |

**30 January demo.** It uses the S0 app (right hand fixed) plus the camera-check view and, if ready, a first recorded session. The old-vs-v2 timing table needs camera beat v2 ([02](02-core.md) steps 2–5), so it is in the demo only if that is pulled forward into January.

**What the THINK final presentation shows.** The study results and the S0 app. The lesson is not ready until July; that is the cost of L9.

---

## 7. Hours, capacity, and what to cut

### 7.1 The numbers

| Part | Full plan (h) | Study path (h) | Notes |
|---|---|---|---|
| 01 Camera | 47 | 38 | The overlay store and e2e harness (9 h) wait for July |
| 02 Core | 27.5 | 19.5 | Tempo port, dynamics v2 and the beat-in-bar HMM are app-only and move to July |
| 03 Logger and replay | 71 | 62 | Includes `ResearchSession.jsx` at 5 + 6 h (D35) |
| 04 Fusion and IMU path | 80 | 78 (66 with L1) | Written from scratch (D38); 64 h if the prototypes had been kept |
| 05 Features | 38 | 22 | S, steadiness and their plumbing. The pattern pair, rebound, beat plane and size are exploratory (D33) |
| 06 Statistics | 70 | 66 (57 with L1) | Includes 8 h of annotation |
| 07 App | 74.5 | 9 before July, 30 in July | The research panel is counted under 03 (D35); the refactor of the old monolith is cut (L5) |
| 08 Deploy | 27 | 10 before July, 7 in July | Vite and domain day come after D |
| **Total** | **≈ 430** after overlaps | **≈ 300 by the test-set run (≈ 280 with L1), +42 in July** | 02, 05 and 06 also lose their prototype starting code; that isn't counted here |

**Hours per month, study path with L1, against capacity**

| Month | Study-path work | Needs (h) | At 8–10 h/week | With L3 (12–14 h/week from Feb) |
|---|---|---|---|---|
| Jan (minus IRB and the demo) | S0, hub protocol, camera source / frame loop / pose runner, schema | 35 | 35 | 35 |
| Feb | Logger, `ResearchSession.jsx`, metronome, recorder, hub reader | 49 | 36 | 48–52 |
| Mar (minus pilot sessions) | Hardware run, reprocess page, annotation helper, S6.2 with quick detectors, power, pilot, OSF | 45 | 35 | 48–52 |
| **Jan–Mar** | **the recording path and the pre-registration** | **129** | **106** | **131–139** |
| Apr (about 30–40 h of B's time goes to sessions) | Tuning annotation, start of the core port | 8 | 5–10 | 18–27 |
| May (minus exams) | Core port, replay, IMU path and fusion from scratch, tuning, analysis package, clips, `study-v1.0` | 111 | 30–35 | 43–52 |
| Jun 1–15 | Features and `features-v1.0`, the rest of the annotation, the test-set run | 32 | 12–16 | 18–24 |
| **Total by the run** | | **≈ 280** | **≈ 153–167** | **≈ 210–242** |

What this means:
- **At 8–10 h a week, the study path is about 1.7–1.8× the time available, and the full plan about 2.6×.** No reordering fixes that.
- **Jan–Mar** (129 h) is about 23 h over at 8–10 h a week. With L3 from February it fits, with 2–10 h to spare; those go to the `analysis/` package on synthetic data (ST1–ST3), which takes part of it out of May.
- **April to mid-June** is then about 140–150 h against 79–103 h with L3: **about 40–70 h short**, almost all of it in May.
- It closes only if **L4** (a helper for the analysis package, clips and rater sheets, up to 30 h) **and L10** (the smaller study, −28 h) both happen, plus L6 or L7 if their conditions hold, and even then only at the upper end of capacity.
- **Without L3, the plan is about 115–125 h short**, and no combination of the other levers closes that. Then the study has to shrink further, or the test-set run moves past the THINK final report.

### 7.2 Levers

| Lever | Saves or adds (h) | Cost |
|---|---|---|
| **L1** Student A takes the packet decoder, `imuStream` and hub simulator ([04](04-fusion.md) S3.1–S3.3), plus the phone check and LED clock fit ([06](06-statistics.md) ST5–ST6) | −21 | Uses Student A's hours; these sit next to A's firmware and "clock sync" work anyway |
| **L2** Keep the council prototypes in the repo (§13) | would have saved about 16 h on 04, and more on 02, 05 and 06 | **Declined (D38).** The totals above already include the extra hours. |
| **L3** Student B works 12–14 h a week from February to mid-June | +57 to +75 | School load |
| **L4** Ask Prof. Zhang for a helper (a grad student or a lab member) for the analysis package, clips and rater sheets | up to −30 | Needs a person; add it to PLAN §6's questions |
| **L5** Cut the refactor of the old 264-line monolith ([07](07-app.md) R1–R6). Build the lesson fresh in `src/app/` and the research page in `src/research/`. Leave the old views as they are until D. | −22 (already assumed in the study-path column) | The old code stays messy until D. [07](07-app.md)'s plan to refactor before the freeze is replaced. |
| **L6** "Lite logger": per-trial files with `createWritable`, closed at each trial end, instead of the OPFS worker | −8 | A crash loses the current trial (re-run it). Use only if the OPFS writer fails its crash test by 7 Feb. |
| **L7** Skip the reprocess page if the study laptop processes ≥ 58 fps live (C0.3 measures this in January) | −12 | Only if the laptop is fast enough. Then cam30 comes from live decimation with a re-run caveat. |
| **L8** Drop the colour-tracker proposals ([06](06-statistics.md) ST7) | −4 (ST7 is already outside the study-path total) | Annotation gets slower without proposals. The pattern pair is no longer part of L8: it is exploratory under D33. |
| **L9** Move the lesson (S7) to July and the test-set run to June | **Taken (D34)**; adds June's first half to the study path | The lesson isn't ready for the THINK final presentation |
| **L10** The smaller study: H4 also becomes exploratory, so RQ3 is reported with CIs only | −28 (S4b 22, clips and rater logistics 6) | RQ3 has no confirmatory test. Decide by 15 March, before the OSF text, so it is not a deviation. |

**Recommended:** L1, L5 and L9 now. L3 from February. Ask about L4 in January. With L2 declined, plan for L10 unless L4 comes through; keep L6 and L7 as dated fallbacks (§7.3).

### 7.3 Triggers (check each date at the weekly meeting)

| Date | If this isn't true | Then |
|---|---|---|
| 10 Jan | The students have chosen levers; Student A has agreed to L1; L3 is agreed; L4 has been asked | Default: B keeps the decoder, and the plan assumes L10 |
| 31 Jan | The camera-check view has measured fps on the study laptop | Decide L7 (≥ 58 fps live means no reprocess page) |
| 7 Feb | The logger passes the 10-minute soak and the kill test | Switch to L6 |
| 28 Feb | A 10-minute session with hub, camera and metronome records cleanly | Pilot moves one week; prereg moves with it. The first study session must still come after `prereg-v1.0`. |
| 15 Mar | S2 and S3 have passed; C4.1 and ST8 work; L3 or L4 is in place | Pre-register the smaller study (L10) |
| 22 Mar | S6.2 has SD(IMU − reference) and SD(camera − reference) on 2 real trials | Pre-register H1 as superiority only, with no effect-size wording |
| 15 May | S1 and S4 pass their "Done when" on pilot data | Drop the exploratory items from the June run (no deviation under D33); hand ST13 to the L4 helper or Student A |
| 31 May | `study-v1.0` is tagged | Run H1 and H2 first in June; H4 waits for `features-v1.0` and the ratings; anything late is a reported deviation |

### 7.4 Must exist before the first study session (late March)
1. The research build at `prereg-v1.0`, built from the tag ([08](08-deploy.md) §6), which records:
   - camera frames with `captureTime`;
   - `video.webm`;
   - the hub stream and raw bytes;
   - metronome clicks with the audio clock map;
   - LED trains;
   - trial events.

   It shows the operator recording health only. **No beat feedback is shown to participants during study trials** (D26).
2. A tested Export to the encrypted SSD, and the repo guard against participant data (D28).
3. Python can load a session.
4. The pre-registration on OSF, with every method and parameter grid defined: the tuning order (D31), the reliability rule (D32), the confirmatory/exploratory split (D33) and the tuning positions (D36). The code that implements them can be finished later, under D24.
5. The power appendix, the phone check, and annotation agreement from the pilot.

Everything else (core port, replay, fusion, analysis code) must exist before **`study-v1.0`** (by 31 May), which comes before any test participant is scored. The H4 features must exist before **`features-v1.0`**, which comes before the ratings stage.

---

## 8. Freeze checklist

| Tag | When | Contents | Check |
|---|---|---|---|
| `prereg-v1.0` | Late March, before session 1 | Research build; `protocol-v1.0` with the trial plan and seeds; `study/allocation.json` with the tuning positions (D36); firmware v1.0 (Student A); method definitions from parts 02, 04, 05 and 06 (detector parameter tables, fusion rules and θ grid, bias procedure D9, tuning order D31, feature formulas and filters, reliability rule D32, matching, statistics, the D33 split); power appendix; rubric | OSF timestamp before session 1. The study laptop builds from the tag in a git worktree ([08](08-deploy.md) §6). CI's `study-freeze` job fails any unlabelled PR that touches the **recording path** (D37). Recording-code bug fixes get a `prereg-v1.0.N` tag and a deviation note. |
| — | April–May | Only pilot, dev, synthetic and tuning sessions go through detectors and features (D24) | `tools/replay` refuses any P-code that `allocation.json` doesn't list as tuning, unless `--qc-only` |
| `study-v1.0` | After the tuning participants are annotated, before any test participant is scored (target 31 May) | `src/core` with `ALGORITHM_VERSIONS` bumped here (D30), `tools/replay`, `analysis/`; `study/config/study.json`; `replay_profile.json` (D27); `bias_v1.json`; θ; `winFracOfIbi`; `frozen.sha256` | OSF Addendum A posted before scoring ([06](06-statistics.md) §8.1). `run_test_set` checks `frozen.sha256`. |
| `features-v1.0` | After `study-v1.0` is allowed; before `--stage ratings` | `src/core/features/`, `docs/features.md`; their hashes join `frozen.sha256` | OSF Addendum A2. `run_test_set --stage ratings` refuses without it (D32). |
| `annotations-v1.0` | After all annotation, before `--stage timing` | `study/annotations_manifest.sha256` | OSF Addendum B |
| guarded runs | June | `run_test_set --stage timing`, then `ratings` (the reliability rule runs first, blind to ratings), then `holm` | A second run without `--rerun "<reason>"` exits non-zero; reruns are reported |

---

## 9. Interfaces with Student A

| What | Direction | When | Where |
|---|---|---|---|
| Hub protocol v1 (COBS + CRC-16; IMU_DATA, HUB_STATUS, LED_EVENT, NODE_STATUS, HELLO; host LED and HELLO commands) and the firmware rules (never block on USB, ≤ 2 samples per packet, timestamps exactly where specified, frames < 256 B) | agree together | Jan wk 2 | [04](04-fusion.md) §1; commit as `docs/hub-protocol.md` |
| Fixture `hub-v1.bin` → `hub-v1.expected.jsonl`; A's Python decoder must match it | B → A | Feb | [04](04-fusion.md) §1.4 |
| Measured per-sensor rate (225 vs 220 Hz) and a 100 kB/s USB test | A → B | Feb | [04](04-fusion.md) §1.3–1.4 |
| LED: 3-flash trains (0, 300, 700 ms; 50 ms on) at each trial start and end, on host command; LED_EVENT with hub µs | A builds, B logs as `led.flash` | Feb | [06](06-statistics.md) §2.3, [04](04-fusion.md) §2.5 |
| 6-position calibration JSON per board and sensor; gyro bias from the calibration hold | A → B | Mar | [04](04-fusion.md) §3, D11 |
| Shake, LED bench and trial-tap tests with pass criteria | A runs, B reads `imu.csv` | Mar | [04](04-fusion.md) §2.6 |
| VQF tilt cross-check on 2 recordings (< 2° RMS) | A → B | Mar | [04](04-fusion.md) §3 |
| `poseWorld` and the 2D wrist track for elbow angles and gap filling; segment lengths in `session.json` | B → A | from S2 | [03](03-logger-replay.md) §1.1, §1.3 |
| `results/test/H3.json` `{test, p_one_sided, statistic, estimate, ci, n, method, commit}`, produced under the same guard | A → B | before `--stage holm` (mid-June) | [06](06-statistics.md) §6 |
| If L1 is accepted: the decoder, `imuStream`, hub simulator, phone check and LED clock fit | A builds | Feb–Mar | [04](04-fusion.md) S3.1–S3.3, [06](06-statistics.md) ST5–ST6 |
| Optional: digitising the 4 pattern templates | A helps | Feb | [05](05-features.md) F6 |

---

## 10. Software risks

| # | Risk | Effect | What the plan does |
|---|---|---|---|
| R1 | Hours (§7) | Late pre-registration, or analysis code unfinished at `study-v1.0` | Levers and triggers; recording path first; D24 |
| R2 | The study webcam doesn't give `captureTime` or won't lock at 60 fps | Timestamps fall back to `presentationTime`; fewer frames | Fallback order is tested ([01](01-camera.md) §1.2); measure ≥ 58 fps before every session; reprocess from `video.webm` |
| R3 | The IMU's acceleration peak isn't the annotators' "lowest point" on legato | H1's 40% target could fail for definitional reasons | S6.2 in early March. Pre-register a split by articulation. Option to test then: a second IMU estimator of the lowest point (for example the zero crossing of high-passed, integrated `aUp`) **(untested)**. |
| R4 | MediaPipe is confident but wrong under occlusion | Fusion rejects true IMU beats; H2 shrinks | Stricter gate with "off" in the θ grid (D22); check on pilot occlusion trials |
| R5 | Reprocessing is slow or not repeatable on the GPU | No cam60/cam30 files | Run it once per session and freeze the output; ≤ 3× real time is the target ([01](01-camera.md) §7.4) |
| R6 | Legacy Holistic internals (`results.za`) change | `poseWorld` breaks | The version is pinned exactly and self-hosted; tasks-vision B′ only after June with an acceptance test. Timing doesn't depend on MediaPipe: the exported `send()` drops a second argument, MediaPipe stamps with `performance.now()` internally, and the plan uses only `captureTime` ([01](01-camera.md) §1) |
| R7 | Data loss in the browser | Lost trials | OPFS worker with 1 s flushes; kill test; Export with SHA256SUMS; L6 fallback |
| R8 | USB CDC throughput or the Arduino-ESP32 large-write bug | IMU gaps | Frames < 256 B; never block; `usbDropped` counter; S3 hardware test |
| R9 | Participant data or faces reach the public repo | Privacy breach | `.gitignore`, `check-no-participant-data.mjs` in `npm test` and CI, D14 |
| R10 | Teacher ratings arrive late | H4 missing at the test-set run | Rater commitments in March; clips out by 15 May; stages run separately |
| R11 | Web Serial in a worker isn't supported on the study laptop | Buffer overruns while MediaPipe blocks | A 10-line test in February; main-thread fallback with `bufferSize` 64 KiB |
| R12 | Annotators anchor on the tracker's proposals | Reference scatter is underestimated | 15% blind double-marking; agreement reported as measured |

---

## 11. Changes this plan proposes to PLAN.md

None of these are applied to PLAN.md yet. The students should decide each one before the pre-registration.

1. §3: "hundreds of beats, about ±6 ms" → "about 96 clean beats per person, so each person's scatter is known to about ±2–3.5 ms" ([06](06-statistics.md) §7).
2. §3, §10: the bias doesn't change an SD. Say "scatter around each person's own average", and report RMSE separately ([06](06-statistics.md) §0).
3. §3, §13.6: the H1 test, the H4 statistic and the bootstrap (§12 below).
4. §3: "camera at 60 fps" means all frames processed offline from the recorded video (D6). Add the 30 fps re-run as a secondary result.
5. §8: "~225 Hz" (possibly 220 Hz for the gyro); the hub needs native USB, not a 115200-baud UART ([04](04-fusion.md) §1.3–1.4).
6. §9:
   - Use 3-flash LED trains at trial start and end instead of a single flash.
   - The phone must not see the laptop screen.
   - "Lock at 60 fps" becomes "lock exposure where supported, and measure ≥ 58 fps before each session" ([06](06-statistics.md) §2, [01](01-camera.md) §2).
7. §10:
   - The camera beat point is the back-of-hand point (D4).
   - Rule 4 gets the coverage and tracking conditions (D22).
   - The beat-point gap on legato is a known risk (R3).
   - Rule 3 ("the camera says which beat it is"): in the study, beat numbers come from counting ([05](05-features.md)'s `labelBeats`); the beat-in-bar HMM is for the app. Say so in the pre-registration (D33).
8. §11:
   - Drift becomes `silent_change_pct`.
   - Add 2 repeat core trials (D13).
   - The ICC rule uses the repeats (split-half reported only), computed on all participants at the start of the ratings stage, blind to ratings; the H4 feature is exempt (D32; [05](05-features.md) §4, [06](06-statistics.md) §5.3).
9. §12:
   - S2's "Done when" becomes "every camera frame processed or counted, and present in `video.webm`".
   - Self-hosted model files and GitHub Actions move into S0.
   - Add S4b (features) and D (deploy readiness).
   - Live vs replay is checked with an exact match on ≥ 2 dev sessions recorded with the `study-v1.0` build; study sessions get the logger round-trip and QC checks (D26, [03](03-logger-replay.md) §4.3).
10. §13: the tuning set is drawn at random among the first enrolled participants; raters rate all 16 people plus 8 repeats (about 2.5 h each); aim for 18 test participants for H4's power ([06](06-statistics.md) §7–§8).
11. §14: the lesson score is timing only, and the tip comes from the features (D20).
12. §16:
   - The clock-sync split (D23).
   - The spring order: recording path first (§6).
   - The test-set run moves to June and the lesson to July (D34); `study-v1.0` by 31 May; H3 due before the `holm` stage.
   - Domain day in July.
13. §6 (questions for Prof. Zhang): add "Can a grad student or lab member help with the analysis package, the clips and the rater sheets?" (L4).
14. §3: name the confirmatory, secondary and exploratory analyses as in D33, and add the reliability rule's timing (D32).

---

## 12. For the students to decide

| Question | Recommendation | Where |
|---|---|---|
| H1: test "fused < camera" (superiority), with 40% as an estimate whose 95% CI is checked against 0.60? | Yes. A test against 0.60 itself had 17% power at a true 50% cut. | [06](06-statistics.md) §4.1 |
| H4: the mean of the four within-clip-type Spearman ρ's, with a person-level permutation p? Pooled ρ reported as description. | Yes. The pooled 48-clip p-value had a type I error of 0.11–0.15 in simulation. | [06](06-statistics.md) §5.1, [05](05-features.md) §8 |
| Bootstrap p-values at n = 12? | No. Exact sign-flip and permutation tests for p-values; the bootstrap only for H4's CI. | [06](06-statistics.md) §0 |
| Missing H3 enters Holm as p = 1, with the family fixed at 4? | Yes. Write it into the OSF text. | [06](06-statistics.md) §6 |
| Fusion rule 4 refinement (D22)? | Yes | [04](04-fusion.md) §5 |
| Clock-sync split (D23)? | Yes, if Student A agrees | [04](04-fusion.md) §8c |
| Confirmatory, secondary and exploratory analyses as in D33? | Yes. Decide before the OSF text, so a later cut isn't a deviation. | §5, [06](06-statistics.md) §8.1 |
| L3: 12–14 h a week from February to mid-June? | Yes, as far as school allows. Without it the plan is about 100 h short. | §7.1 |
| The smaller study (L10: H4 exploratory) if the 15 March trigger fails? | Yes, decided by 15 March | §7.3 |
| Keep the council prototypes (L2)? | **Decided: no** (D38) | §13 |
| Levers (§7.2)? | L1, L5 and L9 now; L3 from February; ask about L4 | §7 |

---

## 13. Deployment stance, and what this change does

- This change adds **documents only** (`docs/software/` and a pointer in PLAN.md §12). No code, dependency, host, domain or DNS was touched, and nothing was deployed.
- [08](08-deploy.md) has the exact text of `public/_headers`, the CSP, the host comparison (Cloudflare Pages is recommended, not connected), the CI workflow and the domain-day checklist. They go into the repo during S0 and D, and stay inert until a host reads them.
- **The council's prototypes are not in the repo.** They are tested working code for:
  - the S0 cleanup patch;
  - about 750 lines of `src/core` with camera beat v2 and the synthetic generator;
  - the whole IMU path and fusion (decoder, clock fit, tilt filter, IMU beat detector, fusion, simulators);
  - the feature DSP;
  - the statistics simulations and the matching test.

  They lived in session scratch space that will be cleared.
- **The students decided not to keep them (21 December, D38).** The hours in §7 now count 04 at about 80 h. Parts 02, 04, 05 and 06 still describe the prototypes' algorithms, test results and file names (`work-…`); read those as the design to build, not as code to copy.
