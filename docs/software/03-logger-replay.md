# 03 · Logger, session format, replay, Python loader

*Part 03 of the [software plan](README.md). Covers S2 (logger), S4 (replay) and the loader part of S5. Facts I checked myself are marked **[tested]**, with the experiment in `work-03-logger-replay/` (council experiment, not in the repo). Anything I could not confirm is marked **(verify)**.*

## 0. Decisions in one screen

1. **Write to OPFS from a worker, then export.** Crash-safe writing uses OPFS (the browser's private file storage) through `FileSystemSyncAccessHandle` in a dedicated worker, with `flush()` every second. At session end, an **Export** button copies the files to the encrypted SSD with `showDirectoryPicker`. Why not write straight to a folder the user picks: a `FileSystemWritableFileStream` writes into a hidden `.crswap` file and only replaces the real file on `close()`, so a crash loses the whole file. **[tested]** in Chrome 158: after 20 KB of writes and a `SIGKILL`, the `createWritable` file was 0 bytes (the data sat in `writable.jsonl.crswap`), and the sync-handle file kept all 20,540 bytes after relaunch.
2. **Quantise once, at the edge.** Every record is rounded to fixed decimals by `src/core/schema/quantize.js` *before* it goes to the pipeline or the logger. Live and replay then see bit-identical inputs. **[tested]**: `Number(x.toFixed(dp))` gave 0 mismatches over 16 million values.
3. **One global counter `k` for everything.** Each frame, IMU sample and event gets a unique, increasing `k` at the moment it is pushed. Replay merges the three files by `k`, so it reproduces the live arrival order exactly, real dropouts included (PLAN §13.6). Output events carry `kIn`, the `k` of the input that produced them.
4. **The live-vs-replay check expects an exact match**, not "close". Any difference is a bug: an input that wasn't logged, or a non-deterministic step. *Reconciled (D26):* study sessions are recorded with the `prereg-v1.0` build, before the `src/core` port, so their live beats can't be compared with `study-v1.0` code. The exact check runs on ≥ 2 dev sessions recorded with a `study-v1.0` build. Every study session gets the logger round-trip and QC checks (§4.3, `qc.csv`).
   - **What runs live in the `prereg-v1.0` build:** recording only. Camera frames with `captureTime`, the video, the hub stream and raw bytes, metronome clicks with the clock map, LED trains and trial events are logged, and the operator sees recording health (fps, IMU loss, "Saved up to"). The old tracker may run for the operator's framing check, but **no beat feedback is shown to the participant during study trials**: a flash from an old or late detector would change how they conduct.
5. **Logger code exists only in the research build.** It is gated by the literal `process.env.REACT_APP_FLAVOUR === "research"` at each `import()` site, and a post-build scan fails the public build if any recording API name appears in it. **[tested]**: with the literal, CRA 5 leaves the chunk out. Through an exported constant (`IS_RESEARCH`), the chunk **is still emitted** into the public build.
6. **`src/core` is ESM with `src/core/package.json` = `{"type":"module"}` and explicit `.js` extensions.** **[tested]** with Node 22, the CRA 5 build and CRA Jest, so the replay CLI imports the same files the app ships.
7. **Data rate:** about 11–17 MB/min without video and about 75 MB/min with 8 Mbit/s video (D18). A 60-minute session is about **4.4 GB**, so the logger asks for an 8 GB quota.
8. **The Python loader returns wide frames** (one row per frame, `pose_16_y`-style columns, landmarks as float32). **[tested]**: 10 minutes of full frames (127 MB) loads in 2.0 s into a 36,000 × 401 table of 59 MB.

---

## 1. Session folder format v1

```
<SSD>/maestro-data/sessions/P07-S1/      ← never inside the repo
  session.json        metadata (rewritten atomically; status field)
  frames.jsonl        one FrameRecord per line
  imu.csv             one IMU sample per row
  events.jsonl        trials, stimuli, sync, detected beats, UI, health
  video.webm          front webcam (only if consent.video = true)
  hub.bin             every byte read from the serial port ([part 04](04-fusion.md) §1.8)
  hub_chunks.csv      byteOffset,length,tRecvMs per serial read
  sync.csv            clock-fit pairs
  frames.full.jsonl, frames.d30e.jsonl, frames.d30o.jsonl   offline reprocessing ([part 01](01-camera.md) §7.4)
  SHA256SUMS          written by tools/session/checksum.mjs after export
  phone/              240 fps clips, copied by hand (not written by the app)
  replay-<tag>/       replay outputs (§4)
```
Session ID = `<participant code>-S<n>`. Codes: `P01…` for the study, `PILOT01…` for pilots, `DEV01…` for self-tests, and `SYN01` for synthetic fixtures. Fixtures never use the `P\d\d` pattern, so the repo guard in §7 can reject real data.

**Trial IDs.** `trial` = `T01`, `T02`… in the order the trials were run in this session (unique within the session). `cond` = a stable condition code shared across participants, e.g. `core-44-120-mar`, `fast-44-144-mar`, `cresc-44-90`, `occl-44-90-a`, `still-30s`. `attempt` counts repeats of a cond, so an aborted and re-run trial gets a new `trial` with the same `cond` and `attempt: 2`. Every frame row and IMU row carries `trial` (`null` or empty between trials). This costs about 1% of file size and makes slicing trivial.

**Trial order.** `src/core/protocol/trialPlan.js` exports `makeTrialPlan(protocol, participantCode)`:
- `seed = fnv1a32("maestro-protocol-v1|" + code)`;
- a mulberry32 PRNG;
- Fisher–Yates shuffle of the core trials only: the 8 core conditions plus the 2 repeats (D13). The other blocks keep a fixed order. This is the one seed formula; [part 07](07-app.md) §7 uses it too.
- **Repeats:** a repeat has the same `cond` and `rep: 2`. Whichever take of a cond comes first in the shuffled order is `rep: 1`, and only `rep: 1` takes are annotated for H1 and cut as rating clips.

Because the order follows from the code alone, anyone can check it, and no `Math.random` is used.

### 1.1 `session.json`

The file is written at start (`status: "recording"`) and rewritten atomically (`createWritable` → `close`) after each calibration step and at the end. Every rewrite is also logged as a `session.patch` event, so a crashed session can be rebuilt from `events.jsonl`.

| Path | Type | Notes |
|---|---|---|
| `schema`, `schemaVersion` | `"maestro.session"`, `"1.0"` | §5 |
| `sessionId`, `status` | string, `"recording"\|"complete"\|"aborted"\|"recovered"` | |
| `participant.code`, `.group`, `.split` | `"P07"`, `"experienced"\|"beginner"\|"pilot"\|"dev"`, `"tuning"\|"test"\|null` | the app writes `null`. The split is **not** decided here: it comes from `study/allocation.json`, committed at `prereg-v1.0`, which lists the tuning positions and, as sessions happen, their P-codes ([part 06](06-statistics.md) §8.1 item 4). `tools/replay` reads that file and refuses any `P\d\d` not listed as tuning before `study-v1.0` exists, unless given `--qc-only` (D24, D36) |
| `participant.beatHand`, `.handedness` | `"right"\|"left"`, `"right"\|"left"\|"mixed"` | beat hand drives the pipeline config |
| `participant.ageYears`, `.heightCm`, `.musicTrainingYears`, `.yearsConducting`, `.baton` | int, number(1 dp), int, number, bool | PLAN §13.2; no names, no birth dates |
| `participant.segmentsCm` | `{upperArm, forearm, hand, shoulderWidth, shoulderHeight}` numbers (1 dp) | tape measure, PLAN §11 |
| `consent` | `{video, teacherViewing, presentations, publicMotionData}` bools | `video:false` ⇒ recorder never starts |
| `protocol` | `{id:"protocol-v1.0", seed, trialOrder:["T01",…]}` | |
| `trials[]` | `{trial, cond, attempt, block, meter:"4/4", bpm, articulation, beats:24, metronomeBeats:12, occlusion:bool}` | the plan; actual timing lives in events |
| `camera` | `{label, constraints, settings, capabilities}` | `track.getSettings()` / `getCapabilities()` with `deviceId`, `groupId` removed |
| `mediapipe` | `{package:"@mediapipe/holistic", version:"0.5.1675471629", assetBase, options:{…}}` | pinned version (S0) |
| `video` | `{recorded, mimeType, videoBitsPerSecond, timesliceMs, keyFrameIntervalMs}` | start time is in events (`recorder.start`) |
| `audio` | `{sampleRate, baseLatency, outputLatency}` | `outputLatency` support **(verify)** |
| `devices.hub` | `{fw, chip, mac}` | from the hub reader's hello packet |
| `devices.nodes[]` | `{dev:"hand"\|"forearm"\|"upper", board, fw, whoAmI, accelRangeG, gyroRangeDps, odrHz, dlpfHz}` | |
| `devices.serial` | `{usbVendorId, usbProductId, baudRate}` | `port.getInfo()` |
| `calibration` | `{gyroBiasDps:{hand:[x,y,z],…}, staticPoses:{…}, strapSlipDeg:{…}, accelCubeFile}` | Student A's format; stored as given |
| `sync` | the schema of [part 04](04-fusion.md) §2.5: `{clockFit:{method, bucketS, windowS, node1, node2, hubToHost}, cameraOffsetMs:{applied, led, ledCi95, nFlashes, xcorr, xcorrCi95, nTrials, liveValue}, shakeTest}` | live fits are in `clock.fit` events; the pairs are in `sync.csv` (D29) |
| `software` | `{flavour:"research", gitSha, gitDescribe, gitDirty, studyBuild, algorithmVersions, pipelineConfig, pipelineConfigHash}` | §2.6 |
| `environment` | `{userAgent, userAgentData, hardwareConcurrency, deviceMemory, screen:{w,h,dpr}, crossOriginIsolated}` | |
| `clock` | `{originPerfMs, timeOriginMs, startedAt}` | `t = performance.now() − originPerfMs`; `startedAt` is ISO wall time, metadata only |
| `logger` | `{sink:"opfs", flushMs:1000, quota:{usage, quota, persisted}, counts:{frames, imu, events, videoChunks}, bytes:{…}, errors}` | filled in at finish |
| `retention` | `{deleteVideoBy:"2027-12-31"}` | PLAN §15 |
| `notes` | string | **no names**; validator warns on `@` or long digit runs |

Example (shortened):
```json
{"schema":"maestro.session","schemaVersion":"1.0","sessionId":"P07-S1","status":"complete",
 "participant":{"code":"P07","group":"beginner","split":null,"beatHand":"right","handedness":"right",
  "ageYears":34,"heightCm":171.5,"segmentsCm":{"upperArm":31.0,"forearm":26.5,"hand":18.5,"shoulderWidth":38.0,"shoulderHeight":142.0},
  "musicTrainingYears":8,"yearsConducting":0,"baton":false},
 "consent":{"video":true,"teacherViewing":true,"presentations":false,"publicMotionData":true},
 "protocol":{"id":"protocol-v1.0","seed":2840961123,"trialOrder":["T01","T02","T03"]},
 "trials":[{"trial":"T03","cond":"core-44-120-mar","attempt":1,"block":"core","meter":"4/4","bpm":120,
  "articulation":"marcato","beats":24,"metronomeBeats":12,"occlusion":false}],
 "camera":{"label":"HD Webcam","constraints":{"width":{"ideal":1280},"height":{"ideal":720},"frameRate":{"ideal":60}},
  "settings":{"width":1280,"height":720,"frameRate":60,"resizeMode":"none"}},
 "software":{"flavour":"research","gitSha":"3f2a…","gitDescribe":"prereg-v1.0","gitDirty":false,"studyBuild":true,
  "algorithmVersions":{"cameraBeat":"2.0.0","imuBeat":"1.0.0","fusionA":"1.0.0"},"pipelineConfigHash":"fnv1a32:9c41d2e0"},
 "clock":{"originPerfMs":5123.4,"timeOriginMs":1775217600123.5,"startedAt":"2027-04-03T14:00:00.123Z"}}
```

### 1.2 Number formatting (all files)

The rule: `fmt(x, dp) = x.toFixed(dp)` with trailing zeros and a trailing `.` stripped, and `-0` written as `0`. `null`, `undefined` and NaN become `null` in JSON and empty in CSV. Infinity is an error. `toFixed` is exactly specified by ECMAScript, so the output is the same in every engine.

| Field | Decimals | Resolution |
|---|---|---|
| all times in ms (`t`, `tArr`, `tSched`, `latencyMs`, `inferMs`) | 3 | 1 µs (Chrome `performance.now()` is 0.1 ms here **[tested]**) |
| `mediaTime` (s) | 6 | 1 µs |
| pose/hand `x,y,z` (normalised), `poseWorld` (m) | 5 | 0.013 px at 1280 px; 10 µm |
| visibility, confidence | 3 | |
| accel (g) | 5 | better than 1 LSB at ±16 g (0.00049 g) |
| gyro (°/s) | 3 | better than 1 LSB at ±2000 °/s (0.061 °/s) |
| features | per column, declared in `FEATURE_COLUMNS` | |

```js
// src/core/schema/format.js
export function fmt(x, dp) {
  if (x === null || x === undefined || Number.isNaN(x)) return "null";
  if (!Number.isFinite(x)) throw new Error("non-finite number");
  let s = x.toFixed(dp);
  if (dp > 0) s = s.replace(/\.?0+$/, "");
  return s === "-0" ? "0" : s;
}
// src/core/schema/quantize.js — applied BEFORE pipeline and logger
export function q(x, dp) {                 // NaN stays NaN (written as null); -0 becomes 0
  if (x === null || x === undefined) return null;
  const v = Number(x.toFixed(dp));
  return v === 0 ? 0 : v;
}
```

### 1.3 `frames.jsonl`

There is one line per frame that went through MediaPipe. Keys are always in this order (the order is declared in the schema, not left to object insertion):

`k, trial, i, t, tSource, tArr, mediaTime, presentedFrames, w, h, inferMs, pose, poseWorld, rightHand, leftHand`

```json
{"k":48213,"trial":"T03","i":20117,"t":335283.417,"tSource":"captureTime","tArr":335311.9,"mediaTime":335.274,"presentedFrames":20131,"w":1280,"h":720,"inferMs":24.3,"pose":[[0.51234,0.30121,-0.41,0.999],…33],"poseWorld":null,"rightHand":[[0.61,0.55012,-0.0213],…21],"leftHand":null}
```
- **Changes to the shared contract:** I add `k` (global order), `trial`, and `tArr` (host ms when the result was pushed, i.e. after inference). The pipeline ignores `trial`.
- *Reconciled ([contract](README.md#4-contract-v1)):* `led` (mean luma of the LED region, 1 dp, or `null`) goes after `inferMs` when the LED region is set. Reprocessed files (`frames.full.jsonl`, `frames.d30e.jsonl`, `frames.d30o.jsonl`, [part 01](01-camera.md) §7.4) use the same key order with `vi` (frame index in `video.webm`) in place of `i` and `tSource:"pts"`. They have no `k`, `trial` or `tArr`: replay adds `trial` from the trial events and a simulated `tArr` (§4, D6).
- `poseWorld`: legacy Holistic has no documented world landmarks. The minified result key `za` maps to the `world_landmarks` stream (found in `holistic.js` 0.5.1675471629). It is usable only because the version is pinned **(verify in the browser)**. Log it, because RQ2(a) compares elbow angles.
- Dropped camera frames do not get a row. They show up as gaps in `presentedFrames` and `mediaTime`.
- **Size [tested]:** 3.5 KB per frame with all four landmark sets, 1.9 KB with pose and the beat hand only. At 60 fps that is **6.7–12.6 MB/min**.

### 1.4 `imu.csv`

Header row, LF line endings, rows in `k` order:

```
k,trial,dev,seq,tDevUs,tHubUs,t,tArr,ax,ay,az,gx,gy,gz,flags
48214,T03,hand,1203377,5401234567,5398877120,335284.102,335290.4,-0.98765,0.01234,0.12345,-123.456,45.678,1.234,0
```
| Column | Meaning |
|---|---|
| `seq` | per-device sample number, **unwrapped** integer |
| `tDevUs` | node clock in µs, **unwrapped** to 64-bit (the raw value is `tDevUs mod 2^32`) |
| `tHubUs` | the sample's node time mapped to hub µs by the node→hub fit ([part 04](04-fusion.md) §1.6). The LED flashes are also in hub µs, so this is the column the phone and LED sync use. Empty for the wired fallback. |
| `t` | host ms on the session clock, from the **live** clock fit (what the pipeline saw) |
| `tArr` | host ms when the browser decoded the serial chunk |
| `ax…gz` | g and °/s at factory scale, **no calibration applied** (calibration lives in `session.json`) |
| `flags` | bit values 1 accel saturated, 2 gyro saturated, 4 sensor read error, 8 gyro value repeated, 16 node low battery, 32 clock fit still warming up, 64 first sample after a sequence gap; others reserved (the layout of [part 04](04-fusion.md) §1.6 plus the gap bit) |

Size: about 110 B per row × 675 rows/s = **about 4.5 MB/min [tested on a synthetic row]**.

### 1.5 `events.jsonl`

Common keys first: `k`, `kIn` (outputs only), `t`, `kind`, `trial`, then the fields for that kind. `t` is when the thing happened on the session clock (for a beat, the beat time).

| Kind | Pipeline input? | Fields |
|---|---|---|
| `session.start` / `session.end` / `session.patch` | no | `sessionId` / `status` / `path, value` |
| `trial.start` | **yes** | `cond, attempt, block, order, seed, rep, meter, bpm, articulation, beats, metronomeBeats, occlusion, beatHand, firstBeatIsDownbeat, tClick1, tStart, tEnd` (`rep` = 1 or 2 for the repeated core trials, [part 05](05-features.md) §1). `bpm` is the `expectedBpm` that [part 02](02-core.md) reads. `tClick1` is the session-ms time of the click scheduled for beat 1, mapped through the `audio.clockMap` in force when the trial starts. `tStart`/`tEnd` are the *planned* window (count-in − 1 s … last beat + 1.5 s); `trial.end` gives the real end |
| `trial.end` | **yes** | `reason: "done"\|"abort"` |
| `trial.redo` | no | `trialId, reason` (the operator repeats a trial; the new attempt gets `attempt + 1`) |
| `metronome.click` | **yes** | `bar, beatInBar, n, isCountIn, audible, tSched, ctxTime`. `t` = `tSched` = AudioContext time mapped to session ms through the latest `audio.clockMap`; `n` is the beat number in the trial (count-in clicks have `isCountIn: true` and no `n`) |
| `sync.offset` | **yes** | `cameraOffsetMs` (whenever live sync updates it) |
| `config.set` | **yes** | `path, value` (forbidden in study sessions; the validator flags it) |
| `led.flash` | no | `n, train: "start"\|"end", tHubUs` (hub-timed rising edge), `tCmd`. One event per flash of the 3-flash train ([part 06](06-statistics.md) §2.3) |
| `audio.clockMap` | no | `method, a, b, residualSdMs` (AudioContext time → session ms, [part 07](07-app.md) §7) |
| `clock.fit` | no | `dev, a, b, n, residualMs` (about every 10 s) |
| `beat` | output | `source, algo, confidence, beatInBar, matched, latencyMs, features, meta` |
| `trial.summary` | output | `source, algo, features` |
| `feedback` | output | `tipId` (app only) |
| `ui.action`, `ui.visibility`, `ui.note` | no | `action, detail` / `state` / `text` |
| `camera.start`, `camera.error` | no | `settings` / `message` |
| `serial.open`, `serial.error`, `imu.gap`, `imu.status` | no | `…` / `message` / `dev, fromSeq, toSeq, n` / `dev, batteryV, rssi` |
| `recorder.start`, `recorder.chunk`, `recorder.stop`, `recorder.error` | no | `mimeType, videoBitsPerSecond` / `i, bytes, timecode` / `reason` / `message` |
| `logger.backpressure`, `logger.error`, `error` | no | `pendingBytes` / `message` / `where, message` |

The kinds marked **yes** form `INPUT_KINDS` in the schema. Replay feeds exactly those to the pipeline. Events are under 0.1 MB/min.

### 1.6 `video.webm` and totals

`MediaRecorder` records the camera's own `MediaStream` (no second camera open) at 8 Mbit/s, which is about 60 MB/min (D18). 

| Per minute | Per 60-min session |
|---|---|
| frames 6.7–12.6 MB | 0.40–0.76 GB |
| IMU 4.5 MB | 0.27 GB |
| events < 0.1 MB | < 6 MB |
| video 60 MB | 3.6 GB |
| **≈ 71–77 MB** | **≈ 4.3–4.6 GB** |

16 sessions come to about 75 GB, plus phone video (about 0.4 GB per recorded minute, PLAN §13.3). A 1 TB SSD is enough.

---

## 2. Browser writer (`src/logger/`)

### 2.1 Files

```
src/core/runner.js           pure: assigns k, trial label, quantises, calls pipeline (used by BOTH builds)
src/logger/sessionLogger.js  main-thread API, line buffers, flush cadence, back-pressure
src/logger/writer.worker.js  OPFS writer (dedicated worker)
src/logger/createWriterWorker.js  the single `new Worker(new URL(...))` line (mocked in Jest)
src/logger/memorySink.js     for tests
src/logger/sessionMeta.js    builds session.json (environment, camera, build info)
src/logger/exportSession.js  OPFS → SSD folder (or downloads)
src/logger/recovery.js       lists unfinished OPFS sessions
src/research/ResearchSession.jsx  UI: Start / End / Export / Recover / Wipe, status line
```
**Pitfall [tested]:** CRA's Jest fails on `import.meta.url` ("Cannot use 'import.meta' outside a module"). Keep that line alone in `createWriterWorker.js` and `jest.mock` it.

### 2.2 The runner and the bus

```js
// src/core/runner.js  — no clocks: the caller passes tArr
export function createRunner(pipeline) {
  let k = 0, trial = null;
  return {
    frame(raw, tArr)  { const rec = quantizeFrame({ ...raw, k: ++k, trial, tArr }); return { rec, out: tag(pipeline.pushFrame(rec), rec.k) }; },
    imu(raw, tArr)    { const rec = quantizeImu({ ...raw, k: ++k, trial, tArr });   return { rec, out: tag(pipeline.pushImu(rec), rec.k) }; },
    control(ev)       { const rec = quantizeEvent({ ...ev, k: ++k, trial: ev.kind === "trial.start" ? ev.trial : trial });
                        if (ev.kind === "trial.start") trial = ev.trial;
                        const out = tag(pipeline.pushControl(rec), rec.k);
                        if (ev.kind === "trial.end") trial = null;
                        return { rec, out }; },
    logOnly(ev)       { return quantizeEvent({ ...ev, k: ++k, trial }); },   // UI, health: not pipeline input
    nextK: () => ++k,  // for output events
  };
}
const tag = (events, kIn) => events.map(e => ({ ...e, kIn }));
```
The research bus wraps the runner. For each input it (1) logs the input, (2) pushes it, and (3) logs each output with its own new `k`. Inputs are written *before* the push, so a pipeline exception can't lose them (catch it and log `error`). The public app uses the same runner without a logger, so both builds compute identical beats.

### 2.3 Buffering and flush cadence

- There is one string buffer per stream. `write(line)` appends `line + "\n"`.
- **Flushes are driven by data:** on every write, if `t − lastFlush ≥ 1000 ms` or more than 1 MB is buffered, flush. This keeps working while the tab is hidden, because IMU data keeps arriving. Backups: a `setInterval(flush, 1000)`, plus an immediate flush on `visibilitychange → hidden` and on `pagehide`.
- A flush encodes each buffer with `TextEncoder` and sends one `{op:"write", id, batch:[{name, bytes}], tMax}` to the worker, transferring the buffers.
- Video chunks join the same queue. `blob.arrayBuffer()` is async, so the queue is a promise chain that keeps chunk order.
- The worker writes, calls `flush()` on every handle, and replies `{op:"ack", id, sizes}`. The UI shows **"Saved up to mm:ss.s"** from the `tMax` of the last acknowledged batch.
- **Worst-case loss on a tab or browser crash:** at most 1 s of buffered data, plus the batch in flight.

```js
// src/logger/writer.worker.js — messages handled strictly one at a time
let chain = Promise.resolve();
onmessage = (e) => { chain = chain.then(() => handle(e.data)).catch(err =>
  postMessage({ op: "error", id: e.data.id, name: err.name, message: err.message })); };
const files = new Map(); let dir;
async function handle(m) {
  if (m.op === "open") {
    const root = await navigator.storage.getDirectory();
    dir = await (await root.getDirectoryHandle("sessions", { create: true })).getDirectoryHandle(m.sessionId, { create: true });
    for (const name of m.files) { const h = await (await dir.getFileHandle(name, { create: true })).createSyncAccessHandle();
                                  files.set(name, { h, at: h.getSize() }); }           // append: resume-safe
  } else if (m.op === "write") {
    for (const { name, bytes } of m.batch) { const f = files.get(name); f.at += f.h.write(bytes, { at: f.at }); }
    for (const f of files.values()) f.h.flush();
  } else if (m.op === "json") {            // session.json: atomic replace
    const w = await (await dir.getFileHandle(m.name, { create: true })).createWritable(); await w.write(m.text); await w.close();
  } else if (m.op === "close") { for (const f of files.values()) { f.h.flush(); f.h.close(); } files.clear(); }
  postMessage({ op: "ack", id: m.id, sizes: Object.fromEntries([...files].map(([n, f]) => [n, f.at])) });
}
```
Without the `chain`, an async `onmessage` lets a `write` run while `open` is still awaiting. Sync-handle methods are synchronous in all current browsers (MDN).

### 2.4 Back-pressure, quota, failures

- `pending` = bytes sent to the worker but not yet acknowledged. Normal load is about 0.8 MB/s.
  - Above 8 MB: log `logger.backpressure` and show an amber banner.
  - Above 64 MB: stop the video recorder (log `recorder.stop {reason:"backpressure"}`) and show a red banner, "Stop this trial".
  - Frames, IMU and events are never dropped.
- **Before start:** call `navigator.storage.persist()`, then `navigator.storage.estimate()`. Require at least **8 GB** free in the quota (D18). Chromium allows an origin up to 60% of disk, and persisted origins are not evicted under storage pressure (MDN). Record the numbers in `session.json`.
- A worker `error` (e.g. `QuotaExceededError`) puts the logger into `failed` and shows a blocking dialog: "Recording stopped. Data up to mm:ss is safe."
- **OPFS is per origin.** `localhost:3000`, `localhost:5000` and `127.0.0.1:3000` are three separate stores. Always run research sessions at one fixed URL (proposal: `http://localhost:4100`, served by [part 08](08-deploy.md)'s local static server). Otherwise Recover won't find the data. `localhost` counts as a secure context; `file://` does not.

### 2.5 Hidden tab, sleep, video

| What | When the tab is hidden |
|---|---|
| `requestVideoFrameCallback` | Runs in "update the rendering" for fully active documents (spec), so it is expected to **stop** when hidden **(verify; Playwright forces visibility, so I couldn't test it here)** |
| `setInterval` | Aligned to 1 s. Intensive (1/min) throttling needs ≥5 min hidden, silence and no live media track. A live camera track counts as "WebRTC in use", so we stay at 1 s (Chrome docs) **(verify)** |
| Web Serial reads | Promise-driven, not timers, so they should continue **(verify)** |
| MediaRecorder | Continues |

**Policy:**
- The research view holds a screen wake lock (`navigator.wakeLock.request("screen")`, re-acquired when the tab is visible again).
- It logs `ui.visibility`.
- On return it shows "The tab was hidden for N s".
- Replay's `qc.csv` reports `hiddenMs` per trial. Propose to stats: exclude any trial with `hiddenMs > 0`.
- **S2 manual test:** switch tabs for 10 s mid-trial. Expect a frame gap of about 10 s, no IMU gap, and two `ui.visibility` events.

**Video.**
- *Reconciled (D18):* the recorder is [part 01](01-camera.md) §7.2's `src/capture/recorder.js` (H.264 first, then VP8; 8 Mbit/s). The logger only receives its chunks; there is no second `videoRecorder.js`. All three codecs are supported in Chrome 158 on Linux **[tested]**; Windows laptops may hardware-encode H.264 **(verify)**.
- Record one continuous file per session. `pause()`/`resume()` would break the single-offset alignment of [part 01](01-camera.md) §7.3. Reprocessing runs MediaPipe only inside trial windows ±1 s, to save time.
- Settings: `videoBitsPerSecond: 8e6`, `videoKeyFrameIntervalDuration: 1000` so clips can be cut on keyframes (support **(verify)**), `start(1000)`.
- **Encoding competes with MediaPipe for CPU.** In S2, record 2 minutes per codec and keep the one with the fewest missing `presentedFrames`. Freeze the choice in config.
- **Timing:** log `recorder.start` at `onstart`, and `recorder.chunk {i, bytes, timecode}` per chunk. **[tested]** The first chunk's `timecode` is 0, so video time 0 ≈ `recorder.start.t` (good to about one frame, enough for cutting teacher clips). Exact alignment uses the LED flash in the video (sync member).
- **[tested]** Concatenated chunks play, but the file has no duration. Run `ffmpeg -i video.webm -c copy video.remux.webm` after export; it restored the duration (3.644 s in the test).

### 2.6 Git commit and versions in the build

`scripts/build-info.mjs` runs as the `prestart`, `prebuild` and `pretest` npm hooks. It is plain Node, so it works on Windows (the repo README uses PowerShell). It writes the gitignored `src/buildInfo.generated.js`:
```js
export const BUILD_INFO = { gitSha: "3f2a…", gitDescribe: "prereg-v1.0", gitDirty: false, flavour: "research" };
```
- It uses `git rev-parse HEAD`, `git describe --tags --always --dirty` and `git status --porcelain`.
- If git is missing (some CI or hosting builds), it falls back to `process.env.GIT_SHA` or `"unknown"`.
- No build timestamp, so public builds stay reproducible.
- `ALGORITHM_VERSIONS` is imported from `src/core/version.js` at runtime. `pipelineConfigHash = "fnv1a32:" + hex(fnv1a32(stableStringify(config)))`, using a pure hash in `src/core/schema/hash.js`.
- **Study guard:** "Study session" mode refuses to start unless `gitDirty === false` and `gitDescribe` matches `^prereg-v1\.0(\.\d+)?$` (the recording build, D17; `.N` = a logged bug-fix release). It writes `studyBuild: true` and `buildTag` into `session.json`. "Pilot/Dev" mode allows anything but writes `studyBuild: false`.
- `BUILD_INFO` comes only from this generator. [part 08](08-deploy.md)'s `build.mjs` doesn't set `REACT_APP_GIT_*` variables.

---

## 3. The logger only exists in the research build

| Layer | Mechanism |
|---|---|
| Flag | `REACT_APP_FLAVOUR=public\|research` (the name [part 07](07-app.md) already uses). **Unset means public.** |
| Build | `scripts/build.mjs public\|research` sets the flag and `BUILD_PATH=build-public\|build-research` (react-scripts 5 reads `BUILD_PATH` **[checked in `config/paths.js`]**), then runs `react-scripts build`. `npm run build` = public. |
| Code splitting | Research-only code (`src/logger`, `src/research`, the serial hub reader, the recorder) is reached **only** through `if (process.env.REACT_APP_FLAVOUR === "research") { … import("…") }`, with the comparison written literally at each site. **[tested]** This removes the chunk from the public build; gating through an exported constant does not. |
| Lint | ESLint `no-restricted-imports` (in `package.json` `eslintConfig.overrides`) bans static imports of `**/logger/**`, `**/research/**`, `**/capture/hubReader*`, `**/capture/hubWorker*`, `**/capture/recorder*`, `**/capture/reprocess*` and `**/hooks/useHub*` from any file outside `src/research/`. |
| Post-build scan | `scripts/check-public-build.mjs` fails if any file in `build-public/` contains `showDirectoryPicker`, `createSyncAccessHandle`, `createWritable`, `getDirectory`, `MediaRecorder`, `requestPort`, `navigator.serial`, or the marker `MAESTRO_RESEARCH_BUILD` (exported by `src/research/marker.js`). **[tested]** None of these strings appear in `@mediapipe/holistic`, `react-dom`, `heic-to` or `idb-keyval`, so there are no false positives today. A unit test runs the scan on `build-research/` and expects hits, which proves the scan works. |
| Runtime | [part 08](08-deploy.md)'s draft headers already set `Permissions-Policy: serial=()` and `connect-src 'self' blob:`. That blocks Web Serial and third-party uploads even if code slipped through. |
| Hosting | `build-research/` is **never** deployed. It is served only on the lab laptop at `http://localhost:4100`. **Flag for [part 08](08-deploy.md):** the deploy job must build with `public`, run the scan, and refuse to upload on failure. It must only ever upload `build-public/`. |

**Open for the lead:** the current Live view has a "Download beat log" button. It is a user-clicked local download of the user's own summary, with nothing uploaded. I suggest dropping it from the public build, to keep the rule simply "no recording". *Adopted for now ([decision log](README.md#5-decision-log), D16): it is not in the public build; decide again at milestone D.*

---

## 4. Replay CLI (`tools/replay/replay.mjs`)

```
node tools/replay/replay.mjs <sessionDir>
     [--fps-decimate 2] [--fps-phase 0|1]
     [--sources camera,imu,fused]      (default: all)
     [--config overrides.json]         (deep-merged onto session.json software.pipelineConfig)
     [--trials T03,T07]                (filters OUTPUT only; all inputs still processed)
     [--clock live|refit]              (default live; refit recomputes imu t with part 04's offline estimator on sync.csv)
     [--profile study]                 (the frozen study settings, D27; required by the analysis guard)
     [--bias zero|file]                (zero = raw detector times, for learning the bias, D9)
     [--qc-only]                       (data checks only; the only mode allowed on test sessions before study-v1.0, D24)
     [--out <dir>] [--tag <name>] [--no-validate]
```
Output goes to `<sessionDir>/replay-<tag>/`. The default tag is `fps<60|30>[p<phase>]-<configHash8>`.

> **Reconciled ([decision log](README.md#5-decision-log), D6, D7).** Two options are added:
> - `--frames live|full|d30e|d30o` picks the frame file: `frames.jsonl` (default), or the offline reprocessed `frames.full.jsonl` / `frames.d30e.jsonl` / `frames.d30o.jsonl` of [part 01](01-camera.md) §7.4. Reprocessed frames have no real arrival time, so replay gives each one `tArr = t + L`, where L is the session's median live latency (`tArr − t` in `frames.jsonl`). IMU samples and events keep their logged `tArr`, and the merge orders all records by `tArr`, then by source, then by `k`.
> - `--system cam60|cam30|imu|fused60|fused30` sets `--frames` and fusion's `mode` together ([part 04](04-fusion.md) §5): `cam60`/`fused60` use `full`, `cam30`/`fused30` use `d30e`. The study run uses `--system <id> --clock refit`. Outputs go to `replay-<tag>/<system>/`.
>
> - `--profile study` loads the frozen `study/config/replay_profile.json`: `clock: "refit"`, the frames file per system, the bias file, θ, `winFracOfIbi` and the live-latency rule. `replay.json` records the resolved options and the profile's hash, and `run_test_set` refuses outputs whose profile hash isn't the frozen one. One missing flag can then no longer change H1 without anyone noticing.
> - `beats.csv` carries both `t` (bias-corrected, what fusion used) and `tRaw` (before the bias). Statistics use `t` and never subtract the bias again (D9).
>
> `--fps-decimate` stays only as a quick check on live frames. It is **not** how the pre-registered 30 fps condition is made, because it would skip re-running MediaPipe on 30 fps input.

| File | Contents |
|---|---|
| `events.jsonl` | every output event, same line format as live |
| `beats.csv` | one row per beat: `trial,cond,source,system,algo,kIn,t,tRaw,beatInBar,confidence,matched,latencyMs,` then `FEATURE_COLUMNS.beat` |
| `trials.csv` | one row per (trial, source): `trial,cond,source,algo,nBeats,` then `FEATURE_COLUMNS.trial` |
| `qc.csv` | per trial: `nFrames, expectedFrames, maxFrameGapMs, frameGaps50, imuLossPct_<dev>, imuGaps_<dev>, satAccel_<dev>, satGyro_<dev>, hiddenMs, clockResidMs` |
| `clock.json` | the clock maps replay used: `hub→host` (and each `node→hub`) as `{mode: "live"|"refit", anchors: [[x, y], …]}`. Statistics map `led.flash.tHubUs` through the same `hub→host` map, so the reference and the IMU share one clock ([part 06](06-statistics.md) §2.3, D29) |
| `replay.json` | options, `algorithmVersions`, full config + hash, input file sizes + SHA-256, counts. **No dates, hostnames or absolute paths.** |
| `replay.env.json` | Node version and platform. **Excluded** from determinism checks. |

### 4.1 Algorithm

```js
const meta = JSON.parse(await readFile(join(dir, "session.json"), "utf8"));
const config = deepMerge(meta.software.pipelineConfig, overrides);
const pipeline = createPipeline({ config });
let lastK = -1;
for await (const it of mergeByK(readFrames(dir), readImu(dir, opts.clock, meta), readInputEvents(dir))) {
  if (it.k <= lastK) throw new Error(`k not increasing at ${it.k}`);   // file corruption or bug
  lastK = it.k;
  if (it.type === "frame" && !keepFrame(it.rec)) continue;
  const out = it.type === "frame" ? pipeline.pushFrame(it.rec)
            : it.type === "imu"   ? pipeline.pushImu(it.rec) : pipeline.pushControl(it.rec);
  collector.add(out, it.k);
}
collector.add(pipeline.flush(), lastK);
await collector.write(outDir);

async function* mergeByK(...streams) {                 // k-way merge of k-sorted async streams (--frames live)
  const its = streams.map(s => s[Symbol.asyncIterator]());
  const heads = await Promise.all(its.map(i => i.next()));
  for (;;) {
    let b = -1;
    for (let j = 0; j < heads.length; j++)
      if (!heads[j].done && (b < 0 || heads[j].value.k < heads[b].value.k)) b = j;
    if (b < 0) return;
    yield heads[b].value;
    heads[b] = await its[b].next();
  }
}
```
- **Streaming:** `readline.createInterface({ input: createReadStream(p), crlfDelay: Infinity })`, piped through `zlib.createGunzip()` when the file ends in `.gz`. Memory stays flat. **[tested]** Parsing ran at 168 MB/s, so a 60-minute session takes about 10–20 s per configuration.
- A **truncated last line** (from a crash) is skipped with a warning. A bad line anywhere else is a fatal error that reports the line number.
- **Merging reprocessed frames (`--frames full|d30e|d30o`), `mergeInputs()`.** *Reconciled (D6, D27).* IMU rows and input events keep their logged `k` order. Every logged input carries `tArr`: `runner.js` stamps it on control events too. Each reprocessed frame gets `tArr = t + L`, where L is the session's median live latency (`tArr − t` over `frames.jsonl`). L is stored in `replay.json`. The frame is inserted just before the first logged input whose `tArr` is greater than its own; ties go to the logged input. This is deterministic, and a golden test on the synthetic fixture checks it.
- **Decimation (`--fps-decimate d`):** `slot = Math.round((rec.mediaTime − m0) × nominalFps)`, where `nominalFps` = `camera.settings.frameRate` and `m0` is the first frame's `mediaTime`. Keep a frame when `slot % d === phase`. A frame dropped live stays dropped. IMU and events are untouched, and `k` order is kept. `presentedFrames` is the fallback if `mediaTime` is missing.
- **`--sources`** only filters what is written. The camera and IMU detectors are independent (only fusion sees both), so one pipeline produces all three sources. **Contract requirement:** no camera-side output may depend on IMU input.

### 4.2 Determinism

Two runs must give byte-identical files. The guarantees:
1. The input order is total: `k` is unique and strictly increasing, and the merge checks it.
2. Core is pure: no `Date`, `performance`, `Math.random` or timers, and seeded PRNGs only. Any timeout logic uses record times (`t` / `tArr`), never the wall clock.
3. Serialisation is fixed:
   - known keys in schema order, then unknown keys sorted;
   - nested `meta` and `features` keys sorted;
   - fixed decimals per field;
   - LF line endings, UTF-8, a final newline;
   - CSV string values limited to `[A-Za-z0-9._:@/-]` (so no quoting is ever needed).
4. Row order is fixed: `beats.csv` sorts by `(trial, sourceOrder, t, kIn)`; `trials.csv` by `(trial, sourceOrder)`. `Array.prototype.sort` is stable, and the comparators are total.
5. There is nothing environmental in the compared files (`replay.env.json` is separate). Node is pinned in `.nvmrc` (22).
6. Use `+ − × ÷ sqrt` freely, since IEEE-754 rounds those correctly everywhere. `Math.exp/log/sin/pow/atan2` are implementation-approximated in the spec: identical within one V8 version, but they may differ between Chrome and Node versions. That is why the live check below allows 1 µs.

**Tests (`node --test tools/replay/*.test.mjs`; the CRA Jest suite covers `src/` only):**
- `determinism.test.mjs` runs replay twice on the fixture into temp folders and compares SHA-256s.
- `golden.test.mjs` compares against the committed `tests/fixtures/session-synthetic-01/expected-replay/`. If output changes while `ALGORITHM_VERSIONS` didn't, the test fails with "bump ALGORITHM_VERSIONS and run `npm run golden:update`". This enforces the version rule.

### 4.3 Live vs replay check (`tools/replay/compare-live.mjs <sessionDir>`)

**Preconditions:**
- replay run with `--frames live --clock live`, no decimation and no overrides;
- `algorithmVersions` in `session.json` equal to the current code's. In practice this means dev sessions recorded with a `study-v1.0` build (D26), not the study sessions.

If either fails, the tool exits 2 with "not comparable".

**Matching:** key = `source | kIn | ordinal within kIn`, applied to `beat` and `trial.summary` events from live `events.jsonl` and from `replay-…/events.jsonl`.

**Pass, for every source:**
- equal counts;
- 100% of keys matched;
- `max |Δt| ≤ 0.001 ms`;
- identical `beatInBar`, `matched` and `algo`.

Anything else fails, and the tool prints the first mismatch with its `kIn`, so the student can find the input that caused it. Run it on every dev session recorded with a `study-v1.0` build (at least 2) before the test-set run. Study sessions recorded with `prereg-v1.0` are not comparable (D26). For them the QC gate is the logger round-trip (`validate`, counts, SHA256SUMS) and `qc.csv`.

---

## 5. Schema and validation (`src/core/schema/`)

| File | Contents |
|---|---|
| `v1.js` | `SCHEMA_V1`: version `"1.0"`; key orders and types for frame, IMU columns and the common event keys; `INPUT_KINDS`; per-kind required fields; decimals per field; required `session.json` paths |
| `format.js`, `quantize.js`, `parse.js` | §1.2; `parseFrameLine`, `parseImuRow(header, line)`, `parseEventLine` |
| `validate.js` | `validateFrame/Imu/Event/Session(x) → string[]`; `createStreamChecks()` for cross-record rules: `k` strictly increasing per file and globally unique; `i` increasing; frame `t` non-decreasing; per-device `seq` increasing (gaps counted, not errors); every `trial` value has a `trial.start` before it and a `trial.end` after it; `config.set` inside a study session is an error |
| `hash.js`, `stable.js` | `fnv1a32`, `stableStringify` |
| `schema_v1.json` | generated by `node tools/schema/export.mjs` and committed; read by Python. A JS test fails if it is out of date. (A JS spec avoids JSON import attributes, which CRA's Babel may not parse **(verify)**.) |

Where it runs:
- **Logger:** every record in development; the first 300 records of each stream and then 1 in 100 in the research build. Errors go to `logger.error`.
- **Replay:** everything, unless `--no-validate`.
- **Python:** `maestro.schema.validate(session)` mirrors the same rules in vectorised pandas.

**Versioning rules:**
- **MINOR (1.0 → 1.1):** new optional fields or new event kinds. Readers must ignore unknown keys and pass through unknown kinds.
- **MAJOR (1.x → 2.0):** rename, unit change, removal, or a meaning change. Readers keep `upgrade_v1_to_v2()` in JS and Python, and upgrade in memory. **Raw session files are never rewritten.**
- **No MAJOR change between the `prereg-v1.0` tag and the end of data collection.**
- `schemaVersion` (file format) and `ALGORITHM_VERSIONS` (behaviour) are independent.

---

## 6. Python loader (`analysis/maestro/io.py`)

**Decision: wide frames.** One row per frame, columns `pose_00_x … pose_32_v`, `pw_…` (poseWorld), `rh_00_x … rh_20_z`, `lh_…`, with landmarks as float32 and times as float64. Long format would be about 108 rows per frame (23 M rows per hour) and slow for time-series work. **[tested]** A prototype loaded 10 minutes (127 MB) in 2.0 s into 36,000 × 401 columns (59 MB). A 60-minute session takes about 12 s and about 350 MB; less with `parts=`. Column names stay exactly as in the files (camelCase), with no renaming layer.

```python
@dataclass(frozen=True)
class Session:
    path: Path
    meta: dict                 # session.json
    frames: pd.DataFrame       # k,trial,i,t,tSource,tArr,mediaTime,presentedFrames,w,h,inferMs, landmark columns
    imu: pd.DataFrame          # k,trial,dev(category),seq,tDevUs(int64),tHubUs(Int64),t,tArr,ax..gz,flags(uint8)
    events: pd.DataFrame       # k,kIn,t,kind,trial + common fields; the rest in a dict column 'data'
    def trials(self) -> pd.DataFrame: ...           # one row per trial: plan + tStart/tEnd/kStart/kEnd from events
    def trial(self, trial_id: str, pad_ms: float = 0) -> "Session": ...   # rows with trial==id (+ t-padding)
    def window(self, t0: float, t1: float) -> "Session": ...
    def beats(self, source=None, origin="live", tag=None) -> pd.DataFrame: ...  # live events or replay-<tag>/beats.csv

def load_session(path, parts=("pose", "rightHand", "leftHand", "poseWorld"),
                 landmarks=None, validate=True, cache=False) -> Session: ...
```
- **Frames:** read the lines, `json.loads` each into preallocated numpy arrays, then build the DataFrame from one dict (no column-by-column inserts). `landmarks={"pose":[11,12,13,14,15,16]}` limits the columns.
- **IMU:** `pd.read_csv` with explicit dtypes.
- **Events:** list of dicts into a DataFrame; unknown keys go into `data`.
- **Errors:** a truncated last line gives a warning and is dropped; any other bad line raises `SchemaError(path, line_no, msg)`.
- **Cache:** `cache=True` pickles the DataFrames to `analysis/.cache/<sessionId>-<size>-<mtime>.pkl` (gitignored). That avoids a pyarrow dependency, which isn't installed here.
- `analysis/maestro/replay.py: run_replay(session_path, **opts) -> Path` calls the Node CLI with `subprocess` and returns the output folder, for S5's one-command rebuild.

**Fixture `tests/fixtures/session-synthetic-01/`** is made by `tools/fixtures/make-synthetic-session.mjs`:
- seeded, and uses the real `format.js`;
- 2 trials × 2.5 s of 4/4 at 120 BPM, plus 1 s gaps;
- 360 frames (pose + right hand only), with one frame deliberately dropped;
- 3 × 225 Hz IMU with sinusoidal strokes, 2 sequence gaps and 1 saturated sample;
- metronome clicks, 2 LED flashes and live `beat` events produced by the current core;
- no video (`consent.video:false`).

It is about 1.1 MB, with `truth.json` (true beat times), `counts.json` and `expected-replay/`. Participant code `SYN01`, so no real person is involved.

**`analysis/tests/test_io.py` (pytest):**
- counts equal `counts.json`;
- detected frame gaps = 1, IMU gaps = 2 (hand), saturations = 1;
- `trial("T02")` row counts are exact;
- a copy with its last line chopped loads with one warning;
- a copy with a duplicated `k` fails validation with the expected message;
- `schema_v1.json` keys equal the loader's constants.

---

## 7. Data hygiene

- **Storage:** real sessions live only on the encrypted SSD (`<SSD>/maestro-data/sessions/`): BitLocker To Go on Windows, or an encrypted APFS volume on macOS **(verify which laptops)**.
  - Never in OneDrive, iCloud or Dropbox folders. Windows "Documents" is often OneDrive-synced, so don't use `startIn: "documents"`.
  - Pick a subfolder, not the drive root (Chrome blocks some locations **(verify)**).
  - The lab laptop also has full-disk encryption on, because OPFS copies sit in the Chrome profile.
- **Chrome profile:** use a dedicated "Maestro Lab" profile. After Export verifies file sizes, **Wipe browser copy** deletes the OPFS session. The Recover list on startup shows anything left behind.
- **Export:** it refuses to write into an existing non-empty folder. After export, `node tools/session/checksum.mjs <dir>` writes `SHA256SUMS`. Copy to a second encrypted drive and re-verify.
- **Participant codes** come from a pre-made list. The code ↔ name key and the consent forms are kept apart from the data SSD (PLAN §15). `session.json` has no names, schools, emails or birth dates.
- **Never commit data.** *Reconciled (D28): the one merged `.gitignore` block is in [part 08](08-deploy.md) §1.4; this earlier version is kept for the reasoning.* `.gitignore` additions **[tested]** with `git status`: fixtures are kept, data is dropped.
```
/data/
/sessions/
*.webm
*.mp4
*.mov
*.MOV
frames.jsonl
frames.jsonl.gz
imu.csv
imu.csv.gz
events.jsonl
session.json
replay-*/
SHA256SUMS
!/tests/fixtures/**/frames.jsonl
!/tests/fixtures/**/imu.csv
!/tests/fixtures/**/events.jsonl
!/tests/fixtures/**/session.json
/src/buildInfo.generated.js
/build-public/
/build-research/
/analysis/.cache/
```
  `.gitignore` alone isn't enough: a renamed file like `P02-S1-frames.jsonl` slipped through in my test. So `scripts/check-no-participant-data.mjs` runs in `npm test` (and in CI later). It reads `git ls-files` and fails on:
  - any tracked file over 5 MB;
  - any video extension;
  - any path matching `/(^|\/)(P|PILOT|DEV)\d{2,}([-_\/.]|$)/` (this catches `annotations/P07/T05.csv` and the students' own `DEV01` sessions);
  - any staged file whose content contains `"participant":{"code":"P` outside `tests/fixtures/`;
  - any `session.json` outside `tests/fixtures/`.
- **Video** is recorded only when `consent.video` is true. `retention.deleteVideoBy` is in `session.json`. Teacher clips are cut and blurred from `video.remux.webm` on the SSD ([part 06](06-statistics.md)/07 tooling), never in the repo.

---

## 8. Steps, milestones and "Done when"

> **Schedule.** The months in this section are the council draft. **The schedule that counts is [README §6](README.md#6-milestones)**, which moves S1, S4, S4b, S6 and S5 after the pilot and sets the freeze tags (D17, D30). The hours and "Done when" criteria still apply.

| # | Step | MS | Month | h |
|---|---|---|---|---|
| 1 | `src/core/schema`: v1 spec, format, quantize, parse, hash; round-trip tests | S2 | Jan | 5 |
| 2 | `validate.js` + stream checks + tests | S2 | Jan | 3 |
| 3 | Writer worker, OPFS sink, memory sink, buffers, data-driven flush, back-pressure | S2 | Jan | 6 |
| 4 | `core/runner.js` + research bus; hook into the camera loop's `onFrame` | S2 | Jan | 3 |
| 5 | `session.json` builder, `build-info.mjs`, `trialPlan.js` | S2 | Jan | 4 |
| 6 | Research session UI: start/end, "Saved up to", pending MB, export, recover, wipe, wake lock | S2 | Jan–Feb | 5 |
| 7 | Minimal `load_session` (frames, imu, events) | S2 | Jan | 3 |
| 8 | 10-min soak, crash test, hidden-tab test | S2 | Feb wk 1 | 3 |
| 9 | Video recorder + codec/CPU comparison | S2 | Feb | 4 |
| 10 | `build.mjs`, `check-public-build.mjs`, ESLint rule, `check-no-participant-data.mjs` | S2/S7 | Feb | 2 |
| 11 | Synthetic fixture generator + fixture + truth | S4 | Feb | 4 |
| 12 | Replay core (merge, push, collector, manifest), gz, truncated lines | S4 | Feb | 6 |
| 13 | Options: decimate/phase, sources, config, trials, clock | S4 | Feb | 3 |
| 14 | `beats.csv`, `trials.csv`, `qc.csv` writers | S4 | Feb | 3 |
| 15 | Determinism + golden tests; `compare-live.mjs` | S4 | Feb | 4 |
| 16 | Full loader: slicing, mirrored validator, cache, `run_replay`, pytest | S5 | Mar | 7 |
| | **Total** | | | **≈ 65 h** |

**Done when:**
- **Step 1:** 2 M random values per field type (16 M in total) round-trip with 0 mismatches (my test already passes this).
- **S2:**
  - A 10-minute session at 60 fps with all three IMUs gives: rows in `frames.jsonl` = the in-app processed-frame counter, exactly; `imu.csv` rows = the hub reader's decoded-sample counter, exactly; 0 validator errors; `pending` never above 2 MB; `load_session` succeeds in under 5 s.
  - Crash test: kill the Chrome process (Task Manager) at about minute 5. After Recover, the last saved `t` is at or after the last "Saved up to" value shown before the kill, and no more than 1.5 s before the kill.
  - Hidden-tab test as in §2.5.
  - Public build scan: 0 hits on `build-public/`, and more than 0 on `build-research/`.
- **S4:**
  - Two replays of the fixture and of one real 10-minute session have identical SHA-256 on every compared file.
  - The golden test passes.
  - `compare-live` passes on that session (counts equal, 100% matched, max |Δt| ≤ 0.001 ms).
  - `--fps-decimate 2` keeps 50% ± 1 of fixture frames.
  - Replay of a 60-minute session takes under 60 s.
- **S5:** `pytest analysis/tests` passes. `load_session` + `trial()` work on all pilot sessions.

**Calendar:** steps 1–7 (29 h) fill Student B's January alongside S0–S1, which won't all fit in about 36 h. Realistically S2 finishes by **about 10 February**, and S4 runs from mid-February to early March. The 30 January demo needs only S0, S1 and steps 1–4. The video recorder (step 9) must work before the March pilot.

---

## (a) Interfaces this part needs from other parts

| From | What |
|---|---|
| **Core (02)** | `createPipeline({config})` → `{pushFrame(rec), pushImu(rec), pushControl(ev), flush()}`, each returning output events. These are explicit methods instead of the contract's overloaded `push`. Pure, with no wall-clock "timeouts". `DEFAULT_CONFIG`, `ALGORITHM_VERSIONS`. Camera-side outputs must not depend on IMU inputs. `src/core/package.json` `{"type":"module"}` + `.js` extensions (their draft already does this). |
| **Camera (01)** | Raw FrameRecord fields `i, t, tSource, mediaTime, presentedFrames, w, h, inferMs, pose, poseWorld (from results.za), rightHand, leftHand`. An `onFrame(raw, tArr)` sink so research and public builds differ only in the sink. The `MediaStream` for the recorder. `getSettings/getCapabilities/constraints`. **Request:** `smoothLandmarks:false` while recording, with smoothing done in core. Otherwise MediaPipe's 60 fps smoothing leaks into the decimated "30 fps" system. |
| **Hub reader / sync (S3 owner)** | ImuSample with **unwrapped** `seq` and `tDevUs`, `tHubUs`, live-mapped `t`, `flags` bits per §1.4, uncalibrated values; device info for `session.json`; `imu.gap`, `clock.fit`, `led.flash`, `sync.offset` events; final fits for `--clock refit`. Note: if PSRAM resends are added later, late samples arrive out of `seq` order, and replay keeps arrival order. |
| **Fusion (04) / Features** | `beat` events with `source, algo, confidence, beatInBar, matched, latencyMs, features{}`; `trial.summary` at `trial.end`; `FEATURE_COLUMNS = {beat:[{name,dp}], trial:[{name,dp}]}`. |
| **Stats (06)** | Decisions: `--clock live` (my default, honest per §13.6) vs `refit` as a sensitivity check (*decided: `refit` is primary for the study systems, because their camera frames are reprocessed offline anyway; `live` is the replay check and the sensitivity analysis, [decision log](README.md#5-decision-log), D7*); decimation phase 0 only or both phases; QC exclusion thresholds using `qc.csv` (`hiddenMs`, `maxFrameGapMs`, `imuLossPct`). |
| **App (07)** | The research route hosts `ResearchSession.jsx`; the trial runner emits `trial.start/end` and metronome clicks via the bus; `REACT_APP_FLAVOUR`. |
| **Deploy (08)** | Deploy only `build-public/`, after `check-public-build.mjs` passes; `GIT_SHA` env if git is absent; a local static server for `build-research` at a fixed `http://localhost:4100`. |

## (b) Interfaces this part provides

- Session folder v1 (§1), `SCHEMA_V1`, `schema_v1.json`, `fmt/q/stableStringify/fnv1a32`, `parse*`, `validate*`.
- `src/core/runner.js` (`k`, `trial`, quantisation) for both builds.
- `src/logger`: `createSessionLogger`, `createVideoRecorder`, `exportSession`, `listRecoverable`; `BUILD_INFO`.
- `tools/replay/replay.mjs`, `compare-live.mjs`, determinism and golden tests; outputs `events.jsonl`, `beats.csv`, `trials.csv`, `qc.csv`, `replay.json`.
- `tools/fixtures/make-synthetic-session.mjs` and `tests/fixtures/session-synthetic-01/` (also usable by core and fusion tests).
- `analysis/maestro/io.py` (`load_session`, `Session.trial/window/beats/trials`), `schema.py`, `replay.py`.
- `scripts/build-info.mjs`, `build.mjs`, `check-public-build.mjs`, `check-no-participant-data.mjs`, `.gitignore` block.

## (c) Open questions and disagreements

1. **Contract changes I propose:**
   - FrameRecord + `k, trial, tArr`;
   - ImuSample + `k, trial, tHubUs, tArr`, with unwrapped integers and uncalibrated values;
   - BeatEvent + `kIn, latencyMs, features`;
   - explicit `pushFrame/pushImu/pushControl`;
   - quantisation before the pipeline;
   - env flag named `REACT_APP_FLAVOUR`.
2. **PLAN §13.6** says to check live vs replay "on a few trials". I proposed every session, with an exact-match criterion. *Reconciled (D26): exact match on dev sessions recorded with a `study-v1.0` build; logger round-trip and QC on every study session.*
3. **30 fps by decimation is optimistic.** MediaPipe tracked at 60 fps, and 60 fps exposures blur less than a real 30 fps webcam. Report it as a limitation. Optionally record 2 self-test trials with the camera locked at 30 fps to measure the difference.
4. **Clock mapping for H1.** *Superseded by D7:* the study systems use `--clock refit` with [part 04](04-fusion.md) §2.3's offline estimator, through the frozen study profile (D27). `--clock live` is the sensitivity analysis.
5. **Calendar:** January can't hold S0 + S1 + all of S2. S2 slips to about 10 February. *The schedule is now README §6; S1 moves after the pilot.*
6. **Unverified browser behaviour** to test in S2:
   - rVFC, timers and Web Serial in a hidden tab;
   - `outputLatency`;
   - `videoKeyFrameIntervalDuration`;
   - H.264 hardware encoding on the lab laptop;
   - `poseWorld` via `results.za`.
7. **Public "Download beat log":** dropped for now (D16).
