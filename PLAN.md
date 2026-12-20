# Maestro: Research and Build Plan (MIT THINK 2027)

*Written 2026-12-20. Six specialist reviewers each read the repo and the THINK materials (hardware, sensor fusion, experiment design, conducting teaching, software, and a THINK proposal reviewer). This file combines their reports, and a seventh reviewer checked the result. Appendix B lists where the reviewers disagreed and how that was decided. Anything marked **(verify)** could not be confirmed and must be checked before it goes into the proposal.*

---

## 0. Read this first

**The THINK application is due Thursday 1 January 2027, 11:59 pm ET.** That is 12 days from when this plan was written. Aim to submit on 31 December. Source: the guidelines PDF on think.mit.edu, checked 2026-12-20; re-check the date yourself.

**The project in one sentence.** Does adding wearable motion sensors to a webcam make an automatic conducting coach measure beginners more accurately than the webcam alone?

**Eight decisions this plan makes:**

1. **Lead with the research question, not the app.** The app is how the results reach beginners. The research is the comparison of camera-only, sensor-only and camera-plus-sensor.
2. **Use three 9-axis IMUs, all on the conducting (beat) arm:** back of the hand, lower forearm, upper arm. This follows Prof. Zhang's advice and the hardware you already bought.
   - The abstract currently says "two"; change it.
   - The other hand is tracked by camera only.
3. **Wireless layout: two boards on the arm, one plugged into the laptop.**
   - The forearm XIAO reads the hand and forearm IMUs.
   - The upper-arm XIAO reads the upper-arm IMU.
   - Both send over ESP-NOW to the third XIAO, which is plugged into the laptop by USB.
   - No STM32 and no Arduino Nano are needed.
4. **Use 6-axis motion data (accelerometer + gyroscope) for the main analysis.**
   - The magnetometer is optional; indoor metal distorts it.
   - The barometer is not used; it cannot measure arm height.
5. **Record everything raw once, then compare all configurations offline on the same recordings.** Nobody has to perform five times, and every comparison is paired.
6. **The independent reference for beat timing is 240 fps slow-motion phone video, marked by hand.** It is not the metronome and not one of the sensors being tested.
7. **Fix the hand mapping first.** The app currently beats time with the *left* wrist and cues with the *right* finger. Standard conducting is the reverse (§3).
8. **Commit to the simple fusion and label the ambitious fusion as a stretch goal** (§5.3).

**What to do in the next 12 days:** see §9.1.

---

## 1. Plain-language summary

Maestro is a computer program that helps beginners practise conducting. A webcam watches the conductor, and Google's MediaPipe finds the body and hand positions in each video frame. A webcam only takes about 30 pictures a second. A fast downbeat can happen between two pictures, and the hand can blur or be hidden behind the body.

Small motion sensors (IMUs) strapped to the arm measure acceleration and rotation more than 200 times a second, and they work even when the camera can't see the hand. They can't tell where the hand is in space, though, and their angle readings slowly drift. The camera and the sensors are good at different things.

We will build three small wireless sensors and line their data up in time with the camera. Then we will test whether combining them finds beats more accurately and judges technique more like a real conducting teacher. We'll check our results against slow-motion video and against ratings from teachers who don't know which system produced what.

**Glossary**
- **IMU:** inertial measurement unit, a small chip that measures acceleration and rotation.
- **9-axis:** 3 accelerometer axes, 3 gyroscope axes and 3 magnetometer axes.
- **Ictus:** the exact moment of each beat, the "click" at the bottom of the stroke.
- **IBI:** inter-beat interval, the time between two beats.
- **F1:** a single score combining missed beats and false beats.
- **LOSO:** leave-one-subject-out. The model is always tested on a person it never trained on.
- **ICC:** intraclass correlation, a standard measure of how well raters (or a system and raters) agree.
- **ESP-NOW:** a fast, low-latency wireless protocol built into ESP32 chips.

---

## 2. Research questions

These follow the question your partner wrote in Chinese: *can AI judge whether conducting gestures are correct, and does adding sensor data make it more accurate than a camera alone?* They also follow the advisor's three-IMU design. **RQ1–RQ3 are the core** and should headline the THINK proposal. RQ4–RQ5 are secondary, and RQ6 is a stretch goal.

**Configuration names used below:**
- **V:** camera only
- **I1:** hand IMU only
- **I3:** all three IMUs
- **V+I1:** camera plus hand IMU
- **V+I3:** camera plus all three IMUs

### RQ1: Beat timing (core; the headline question)
> **Does adding a wearable IMU to a webcam make beat (ictus) detection more accurate than the webcam alone, and how does each setup hold up at fast tempos, in legato, at a side camera angle, under occlusion and in dim light?**

- **Measure:**
  - Beat F1 within ±70 ms of the hand-marked 240 fps reference video (the standard beat-tracking window).
  - Median absolute timing error in ms.
  - Timing jitter (SD).
- **Hypotheses:**
  - V+I1 has higher F1 than V.
  - V+I1 cuts timing SD by at least 40% relative to V.
  - The gains are largest at 120–144 BPM and under occlusion.
  - V+I1 is no worse than I1, within −0.03 F1.
- **The physics argument for the proposal:**
  - At 30 fps one frame lasts 33 ms, so camera beat timing can be off by about ±17 ms before any blur or processing delay.
  - The IMU samples every ~4.4 ms (225 Hz).
  - At 120 BPM a whole beat lasts 500 ms.
  - In the current code, the *processing* delay is larger than the frame spacing (§3).

### RQ2: What three IMUs add over one (core; justifies the advisor's 3-IMU design)
> **When the camera loses the hand, how accurately can a three-IMU arm chain reconstruct the wrist path and the arm angles, compared with a single hand IMU or the camera alone?**

- **Measure:**
  - Delete camera data for 0.1–2 s gaps on purpose in clean recordings. Compare the reconstructed wrist position with the real track, giving error in cm against gap length.
  - Measure elbow angle and forearm rotation error in degrees on a bench jig and in poses checked with a goniometer.
- **Why it should work:**
  - One IMU must double-integrate acceleration to get position, and that error grows with the square of time.
  - Three IMUs give each segment's direction. Wrist position = shoulder + upper-arm length × upper-arm direction + forearm length × forearm direction.
  - That error stays bounded: about 2° of angle error × 0.6 m ≈ 2 cm, and it doesn't grow with time.
- **Expected result:** three IMUs probably won't beat one IMU on beat *timing*, because the hand IMU is already precise. They should clearly win at filling gaps and at measuring angles. Saying this in advance is a strength.

### RQ3: Does the system judge technique like a teacher? (core)
> **For conductors the model has never seen, how closely do technique scores computed from camera and IMU features agree with blinded ratings from conducting teachers, compared with how closely the teachers agree with each other?**

- **Measure:**
  - Spearman ρ and ICC between the system's leave-one-subject-out predictions and the teachers' mean rubric score.
  - The ceiling is teacher-vs-teacher agreement.
  - Agreement *within the beginner group* matters most for a beginner tool.
- **Features:** a short pre-registered list, e.g.:
  - beat-interval steadiness
  - ictus sharpness
  - rebound ratio
  - pattern accuracy
  - matching gesture size to dynamics
  - which joint drives the stroke
  - (definitions in §5.5)
- **Hypothesis:** ictus sharpness and rebound predict teacher ratings of beat clarity with ρ > 0.5, and V+I3 agrees with teachers better than V.

### RQ4: How do experienced conductors and beginners move differently? (secondary)
> **Which measurable features differ between experienced and beginner conductors, and by how much?**

- Report effect sizes with confidence intervals, not just yes/no tests, because the groups are small.
- **Hypotheses only the three-IMU chain can test:**
  - Experts scale which joint drives the stroke with the dynamic: wrist and forearm for *p*, more of the arm for *f*.
  - Beginners swing from the shoulder at every dynamic.
- Experienced-vs-beginner classification accuracy is reported as a sanity check. Part of it is trivial, since experts simply look like experts.

### RQ5: The physics of the beat point (secondary; good for the hardware student)
> **Is the lowest point of the hand's path (what the camera sees) at the same moment as the hand's acceleration peak (what the IMU measures)? Does the gap depend on articulation (legato vs staccato vs marcato)?**

- **Background:**
  - Musicians appear to synchronise mainly to the conductor's *acceleration* (Luck & Toiviainen 2006, verified; check the exact claims).
  - For a symmetric bounce, the acceleration peak and the lowest point coincide. For a sharp stop followed by a slow lift, they don't.
- **Result to report:** the distribution of t_IMU − t_camera for each articulation, plus a dimensionless "sharpness index" (§5.5).

### RQ6: Does Maestro's feedback help beginners improve? (stretch; separate session)
> **Does 10 minutes of practice with Maestro's after-trial feedback reduce beginners' beat-interval variability more than 10 minutes with a metronome alone?**

- With 8–10 people per group, this can only detect very large effects.
- Present it as a feasibility pilot, and include it in the ethics application from the start.

### Which to put in the THINK proposal

Headline **RQ1 and RQ3**, present **RQ2** as the reason for the three-IMU design, and mention **RQ4–RQ6** in one sentence as extensions. THINK judges look for "results that can be clearly and reliably evaluated" and completion in one semester. Too many questions will look infeasible.

---

## 3. Where Maestro is today (repo audit)

| Area | What exists | Problem for the research |
|---|---|---|
| App | React (Create React App) with Virtual, Live, Setup and Research views in one ~21 KB component, `src/components/ConductingCoach.jsx` | Hard to extend; tempo-following playback and stems work |
| Camera | Legacy MediaPipe Holistic from a CDN (`src/hooks/useMediaPipeConducting.js`); beats from a vertical velocity reversal (`src/motion/BeatTracker.js`) | Frame time is taken **after** inference (`useMediaPipeConducting.js:381`). Smoothing is per frame, not per second. In a simulated test (software reviewer) the beat was detected **113 ms late at 30 fps, 178 ms at 15 fps and 54 ms at 60 fps**. Units are normalised image coordinates, so small beats vanish when you stand farther away (a 0.03-amplitude beat detected 0 of 20). |
| Hands | `BeatTracker({dominantHand:"left"})` (`useMediaPipeConducting.js:347`); the cue pointer is the right index fingertip | **Reverse of standard conducting**: the right hand (baton) beats time, the left cues and shapes. Data collected now would penalise experts. |
| IMU | One **wired** USB sensor; firmware targets an **LSM6DSOX**, not the ICM-20948 you own (`firmware/maestro_wrist/maestro_wrist.ino`); ASCII at ~100 Hz with `millis()`; ±500 dps (likely clips) | Beat time is browser receipt time, not device time (`src/hooks/useWristSensor.js:70`). There is no sequence number or device ID. The detector uses one gyro axis chosen by hand. |
| Fusion | **None.** Camera and sensor are either/or options in a dropdown | The thing the abstract promises doesn't exist yet |
| Logging | Research view exports **detected beats only** (`ConductingCoach.jsx:121-129`) | No raw streams are saved, so nothing can be re-analysed; there is no metadata; the two views log on different time bases |
| Reference | "Mark reference beat" is a mouse click | Not a usable ground truth |
| Config | `src/config/conductingConfig.js` is **never imported**; its values disagree with the defaults actually used | Confusing; any reported thresholds would be wrong |
| Dead weight | `public/mediapipe/hands/*` (~24 MB, unused), `server/` (unused Express API), `pdf-practice/` (only a package.json), many unused npm packages | Bloat; `npm ci` currently **fails** (the lockfile is missing `yaml@2`); `npm install` works |
| Tests | 5 UI tests pass; `npm run build` succeeds | No tests for any motion code |

**Good news.** The motion classes are already separate from React. The tempo estimator is reasonable. The UI, stems playback and podium calibration work. `@mediapipe/tasks-vision` is already installed, and it has `HolisticLandmarker`/`PoseLandmarker`, which accept explicit timestamps (software reviewer checked this).

---

## 4. What Prof. Zhang proposed, and how it changes the project

**What the advisor said:**
> This isn't hard; you need three 9-DOF IMUs. The Nano is limited, so use a newer board, an STM32, or another Bluetooth option. Use an ESP32 to receive and send the sensor data, use an interface on the laptop to run MediaPipe, then pair the sensed pose to MediaPipe.

**What stays the same:**
- The goal: help beginners.
- The React app, MediaPipe in the browser, the tempo and dynamics code, the views.

**What changes:**

| | Before | Now |
|---|---|---|
| Sensors | 1 wired 6-axis (LSM6DSOX); partner's plan was an Arduino Nano 33 BLE Sense | **3 wireless 9-axis ICM-20948s on XIAO ESP32S3 boards** (already bought) |
| Placement | Left wrist | Hand, forearm and upper arm of the **beat** arm |
| Camera + sensor | Either/or | Synchronised and **paired**, then fused |
| Research | "Is it accurate?" | Formal comparison of V, I1, I3, V+I1 and V+I3 on the same recordings |

You do **not** need the Nano, an STM32 or BNO085 sensors. The ESP32-S3 (240 MHz, two I²C buses, Wi-Fi + BLE) is more than enough to read and stream sensors. The heavy maths runs on the laptop.

**"Laptop interface for MediaPipe."** The existing browser app *is* that interface. Keep MediaPipe in the browser for live use. Python is for offline analysis only (§5.7).

**What "pair the sensing pose to MediaPipe" can mean, from easiest to hardest.** Ask Prof. Zhang which is intended (§15).

| Level | What it means | Status |
|---|---|---|
| L0: pairing | Put every IMU sample and video frame on one clock. Build a table of MediaPipe landmarks plus IMU readings per frame and per beat. Combine beat detections (§5.3). | **Commit** |
| L0+: joint angles | Elbow bend, forearm rotation and wrist bend from pairs of IMUs; compare with MediaPipe's elbow angle | **Commit** |
| L1: camera alignment | Rotate each IMU's frame into the camera's frame so IMU segment directions can be compared with MediaPipe segments (§5.3) | Commit if pilot data are clean; otherwise first stretch goal |
| L2: fused pose | The camera corrects IMU drift. During occlusion, the wrist position is rebuilt from the three segment angles. | **Stretch** (2–3 months) |
| L3 | Full visual-inertial pose optimisation | Out of scope |

---

## 5. System design

### 5.1 Hardware

**Placement** (all on the beat arm, normally the right):

| IMU | Where | Why |
|---|---|---|
| Hand | Back of the hand over the 3rd knuckle bone, in a thin shell on an elastic strap or fingerless glove (**< 10 g**). Not on the baton, which would change its balance. | Ictus sharpness, wrist flicks, articulation |
| Forearm | Back of the forearm, 3–5 cm above the wrist | Forearm rotation; the wrist joint sits between this IMU and the hand IMU |
| Upper arm | Outside of the upper arm, lower third, strapped tight | Elbow and shoulder use; "conducting from the shoulder" |

**Layout:**

```
 [hand ICM]--12 cm cable--+
                          |           ESP-NOW (225 Hz, timestamped)
 [forearm ICM]--[XIAO #1, forearm, LiPo] --------+
                                                  \
 [upper-arm ICM]--[XIAO #2, upper arm, LiPo] ------>  [XIAO #3 hub] --USB--> laptop (browser, Web Serial)
                                                          |  also blinks an LED = sync flash for the cameras
```

**Wiring:**
- Inside XIAO #1, give each ICM its own I²C controller (the ESP32-S3 has two). This avoids address clashes: the ICM is 0x68/0x69, and the module's BMP388 is 0x76/0x77.
- A glitch on the hand cable then can't take down the forearm sensor.
- **Fallback if the two-node timing test fails:** wire all three IMUs to XIAO #1 (the fusion reviewer's preference, giving one clock). Last resort: a USB tether.

**Sensor settings:**
- Raw accelerometer and gyroscope at **~225 Hz** (ICM divider 4).
- **±2000 °/s** gyro range. Accelerometer range **±16 g on the hand**, ±8 g on the forearm and upper arm.
- On-chip low-pass filter at about 50–120 Hz.
- Magnetometer logged at 50–100 Hz for the optional 6-axis vs 9-axis comparison.
- Timestamp each data-ready interrupt with `esp_timer_get_time()` in µs and add a sequence number.
- **Don't use the ICM's DMP.** SparkFun's library defaults it to ~55 Hz and ±4 g, which clips beat transients (per the library source). It is also a closed algorithm that is hard to describe in a methods section.
- Pilot the first recordings at maximum range and check that the 99.9th-percentile reading stays under 50% of full scale.

**Magnetometer and barometer:**
- Music stands, laptops and building steel distort indoor magnetic fields by 15–30° of heading. Get heading from the camera instead; that is part of the fusion.
- The barometer is useless here. A 50 cm arm raise changes pressure by only ~6 Pa, and moving the hand at 2 m/s creates ~2.4 Pa of dynamic pressure by itself. Leave it asleep, and don't call the device "10DOF" in the paper.

**Power and mass:**
- 300–400 mAh protected LiPo gives about 3–4 h.
- The XIAO has no battery-voltage pin, so add a 2×200 kΩ divider to an ADC pin.
- Add an inline switch. Never charge a battery while it is being worn.
- Mass targets: hand < 10 g, forearm node < 35 g, upper-arm node < 45 g.

**Packet format** (little-endian; summary):
- Per node: header `{ver, node, seq, n, flags(mag|clip|lowbatt|i2cErr), batt_mV}`, then samples of 26 B each: `{imu, t_us, acc[3], gyr[3], mag[3], temp}`.
- The hub wraps each packet as `type | hub_rx_us | payload | CRC16`, COBS-framed to USB.
- The hub also sends a status frame (drops, RSSI). Each node sends a boot header (firmware version, ODR, ranges, WHO_AM_I=0xEA, calibration ID).
- **Lossless backup:** each node's 8 MB PSRAM holds about 11 minutes of data, enough to dump a trial after recording.

**Calibration** (once per sensor, then ~90 s per session):
1. **Gyro bias:** hold still for 5–10 s after 2–3 minutes of warm-up on the body.
2. **Accelerometer:** 6-position cube jig, once per sensor (pass if the residual is < 0.5%).
3. **Magnetometer:** rotate the assembled node through a full sphere for 60 s and fit an ellipsoid (only if using 9-axis).
4. **Sensor to body segment, every session** (straps slip):
   - Two static poses: arm hanging, then arm forward with palm down.
   - Five each of elbow bends, forearm twists and wrist bends.
   - Repeat the static pose at the end; the change is the strap-slip check.
5. **IMU to camera timing:** three sharp taps or claps at the start and end of each trial, plus the hub LED flash seen by both cameras.

### 5.2 Getting everything onto one clock (the hardest technical problem)

- **IMU nodes → hub.** The hub stamps each packet as it arrives. A "lower-envelope" line fit (as NTP does) maps device µs to hub µs, correcting for crystal drift. Drift is 10–40 ppm, which is 0.6–2.4 ms per minute. Target < 1 ms between nodes.
  - **Tap test:** strap all units to one board, shake it, and check that the spikes line up.
- **Hub → browser:** the same line fit maps hub µs to `performance.now()`.
- **Camera:**
  - Drive MediaPipe from `video.requestVideoFrameCallback`. Save the frame's `captureTime`, falling back to `mediaTime` (**verify** that Chrome fills `captureTime` for webcams).
  - Use `detectForVideo(frame, timestampMs)` from Tasks Vision, and log dropped frames.
  - Lock the camera at 30 or 60 fps; auto-exposure can drop it to 15 fps.
- **Camera ↔ IMU:** use sync taps and the LED flash for the offset, refined by cross-correlating camera wrist acceleration with IMU acceleration.
- **Error budget (estimate):**
  - clock fit < 1 ms
  - camera timestamp jitter 2–5 ms (versus 20–50 ms today)
  - offset 3–8 ms
  - Total ≲ 10 ms, below musicians' own tapping variability of 10–30 ms.
  - **Measure the real sync error and report it in the paper.**

### 5.3 Fusion: what to commit to

**A. Combining beat detections (commit). This is the "adaptive sensor fusion" in the abstract, made concrete.**
1. Find beat candidates separately from the IMU and the camera, on the shared clock.
2. Match candidates that fall within ±80 ms of each other.
3. Fused time = an average weighted by precision: σ_IMU ≈ 3 ms, σ_camera = σ₀ ÷ MediaPipe visibility. **When the camera is unsure, it automatically counts for less.**
4. Accept an IMU-only beat if its acceleration peak is strong (this covers occlusion). Accept a camera-only beat if the IMU has none.
5. Reject IMU peaks with no matching camera movement (for example, page turns).
6. The camera tells *where* in the pattern the beat is (beat 1, 2, 3 or 4); the IMU tells *when*.

**B. Joint angles from IMU pairs (commit).** Elbow bend, forearm rotation and wrist bend come from relative rotations between neighbouring sensors. They need only the per-session sensor-to-segment calibration. Validate them against a goniometer, a hinged bench jig, and MediaPipe's elbow angle (Bland–Altman plot).

**C. Aligning IMUs to the camera (commit if clean, else stretch).**
- Point the camera level, so gravity is "down" in both. Each IMU then needs only one unknown yaw angle to line up with the camera.
- Find that angle with a 1-D search that matches each IMU's predicted segment direction to MediaPipe's segment (shoulder 12 → elbow 14 → wrist 16) during 10–15 s of slow, large strokes. The general version is the Wahba/Kabsch problem.

**D. Camera-corrected arm pose and gap filling (stretch).**
- A per-segment complementary filter. The gyro predicts orientation, and the camera's segment direction corrects drift (like a magnetometer that never gets distorted). The correction is weighted by visibility and foreshortening.
- During occlusion, rebuild the wrist from shoulder + segment lengths × segment directions (forward kinematics). Validate it with the deliberate-gap test from RQ2.

**Out of scope:** tightly coupled visual-inertial odometry, learned fusion networks, magnetometer heading fusion.

### 5.4 Defining the beat point (ictus)

| Source | Definition |
|---|---|
| Camera | The lowest point of the wrist path, taken from a smoothed track (Savitzky–Golay) in body units, refined between frames with parabolic interpolation |
| Hand IMU | The peak of gravity-removed acceleration within ±100 ms of the stroke reversal, interpolated |
| Reference video (annotators) | "The first 240 fps frame where the hand marker reaches the end of the beat stroke and starts to rebound; if there is no rebound, the frame where it moves slowest." |

Measure each detector's average offset from the reference (bias) and its scatter (SD) separately. Bias is a constant that can be corrected, learned only on the tuning participants. Scatter is the real quality measure.

### 5.5 Features: a short list to pre-register

All features are in body-normalised units (shoulder widths or measured segment lengths). Modality key: C = camera, I = IMU, F = camera + IMU.

| Feature | How it is computed | What it means musically | Needs |
|---|---|---|---|
| Beat steadiness | SD of inter-beat intervals after removing a linear trend, divided by the mean interval | Steady pulse | any |
| Tempo error and drift | Median BPM − target; BPM-per-minute slope | Rushing or dragging | any |
| **Ictus sharpness** | S = a_peak·T² / (2π²·A), where A = stroke height and T = beat interval. S = 1 for a smooth sinusoid; S > 1 means crisp. | Clear beat point | F |
| Ictus width | Width of the acceleration peak at half its height (ms) | Crispness | I |
| Rebound ratio | Rebound height ÷ drop height | Lively vs "dead" beat | C |
| Pattern accuracy | DTW distance to the expert template for that meter (mirrored for left-handers) | Readable pattern | C |
| Beat-plane consistency | SD of ictus heights ÷ stroke height | Beats land in one place | C |
| Size vs dynamics | Stroke-height ratio between *f* and *p* passages; slope during a crescendo | Expressive range | C |
| Wrist-flick ratio | ∫‖ω_hand − ω_forearm‖ ÷ ∫‖ω_hand‖ | Stiff arm vs flicky wrist | I (2) |
| **Joint contribution** | Each joint's share of wrist speed per stroke | Which joint does the work | I (3) + lengths |
| Preparation accuracy | Prep-beat duration ÷ the next beats' intervals − 1 | Does the prep set the tempo? | F |
| Hand independence | Correlation of the left hand's motion with the mirrored right hand's | Mirroring, a classic beginner fault | C (vision only) |

**Rules:**
- Keep the model to at most ~10 features.
- Swap features in rather than adding them.
- Drop any feature whose test–retest reliability (ICC) is below 0.5.

### 5.6 The "expert-informed model," made concrete

1. **Expert norms (these drive the feedback):**
   - For each exercise, take the experienced conductors' median and spread for each feature.
   - Report a beginner's value as "rebound 2.1 SD below the expert range."
   - Exclude a held-out expert from the norms when scoring that person.
2. **Predicting teacher ratings:** ridge or ordinal regression from features to the teachers' rubric scores, scored by LOSO.
3. **Experienced vs beginner:** L2-regularised logistic regression (with a shallow random forest as a check), reporting balanced accuracy and AUC with bootstrap confidence intervals and a label-permutation test.

**No data leakage.** Scaling, feature selection, thresholds, bias corrections, templates and norms are all fitted inside the training folds only.

### 5.7 Software architecture

**Decision: JavaScript vs Python.**
- Anything that must run live (beat detection, fusion A, features shown in the app) lives once in a pure JavaScript `src/core`. A headless Node replay runs that same code on recorded sessions, so the system you evaluate is exactly the one you ship.
- Python (`analysis/`) handles synchronisation checks, orientation-filter comparisons (`ahrs`, `vqf`), calibration and the camera-alignment maths, gap reconstruction, statistics and figures.
- If a Python prototype proves useful live, port it with a JS↔Python parity test on recorded sessions.

**Target layout:**
```
src/core/{schema,sensors,vision,sync,motion,fusion,logging}   # no React, no DOM, no performance.now()
src/app/...                                                    # one component per view
firmware/{maestro_imu,maestro_hub}
analysis/            # pyproject package maestro_analysis: io, sync, beats, features, evaluate, stats
protocols/           # session script, rubric, consent templates (no personal data)
test-data/           # synthetic + 2–3 tiny anonymised sessions (no video)
docs/adr/            # short decision records
```

**Session log format** (one folder per session, kept outside the repo):

| File | Contents |
|---|---|
| `session.json` | Participant code, condition, exercise, handedness, camera settings, device IDs and firmware, calibration, app git SHA, algorithm versions and parameters |
| `frames.jsonl` | Frame index, capture time, landmarks with visibility |
| `imu.csv` | Device, seq, device µs, host ms, accel, gyro, mag, flags |
| `events.jsonl` | Beats with source and algorithm version, sync markers, trial start and end |
| `video.webm` | Raw video, optional and with consent |
| `derived/<version>/` | Replay outputs |

**Software milestones** (each is small and testable):

| # | Work | Done when |
|---|---|---|
| S0 | Remove dead code (unused 24 MB Hands assets, `server/`, `pdf-practice/`, unused packages, unused config); fix the lockfile; move CRA → **Vite + Vitest** (about a day); add GitHub Actions CI | `npm ci && npm test && npm run build` passes in CI |
| S1 | Extract `src/core`; time-based smoothing (α = 1 − e^(−dt/τ) or a One-Euro filter); body-normalised units; one config source; **handedness setting (default: right hand beats)**; synthetic-trajectory tests | Beat times match within one frame at 15/30/60 fps; a half-size gesture gives the same beats |
| S2 | Raw logger; `requestVideoFrameCallback` loop | A 10-min session logs contiguous frames; Python `load_session()` validates it |
| S3 | Move to Tasks Vision `HolisticLandmarker` (fall back to `PoseLandmarker` if under 30 fps); self-host model files; verify left/right labels | Works offline; timestamps monotonic; handedness check documented |
| S4 | Binary packet decoder and clock sync (Web Serial hub; Web Bluetooth optional behind the same interface) | < 0.1% gaps over 10 min; decoder tests pass |
| S5 | Replay harness (headless Node) with golden-file tests in CI | Two runs give identical output |
| S6 | Python analysis package | One command rebuilds every figure |
| S7 | Fusion A + joint angles (B) | Evaluated against V and I1 |
| S8 | Beginner app: lessons, scoring, history (§7) | A beginner finishes "4/4 at 80 BPM" and sees a score and one tip |

**Firmware milestones** (hardware student):

| # | Work | Time |
|---|---|---|
| F0 | ICM-20948: I²C scan, WHO_AM_I, raw read; CSV mode compatible with `scripts/capture.py` | 1 wk |
| F1 | 225 Hz interrupt timestamps, binary over USB, Python decoder, gap and ODR check | 1–2 wk |
| F2 | Two ICMs on two I²C buses; error counters while flexing the wrist cable | 1 wk |
| F3 | ESP-NOW → hub → Web Serial; loss, latency and RSSI with the body blocking | 1–2 wk |
| F4 | Clock fit and tap test | 1 wk |
| F5 | Batteries, switch, voltage divider, enclosures; runtime test | 1–2 wk |
| F6 | Calibration modes; parameters stored in NVS | 1 wk |
| F7 | **Freeze and tag firmware v1.0 before any study data** | — |

Pin the Arduino-ESP32 core version (the 3.x core changed the ESP-NOW callback).

**Dev hygiene:**
- Protect `main`, use short branches with pull requests reviewed by your partner, and keep issues on a GitHub Project board.
- Never commit raw data or video: add `data/` to `.gitignore`, plus a pre-commit hook that blocks large and media files.
- Raw data is never edited; derived data goes in versioned folders.
- Tag freezes (e.g. `pilot-v0.1`, `study-v1.0`).

---

## 6. Evaluation study

### 6.1 Design
- **One session of about 45 minutes per person.** Record webcam video and landmarks, all three IMUs, a 45° side webcam and the 240 fps phone at the same time.
- **Compute V, I1, I3, V+I1 and V+I3 offline** from the same trials.
- **Rules for a fair offline comparison:**
  - Replay causally: feed data in recorded arrival order, with the real drops.
  - Give every configuration the same tuning budget.
  - Choose the I1 sensor (the hand) in advance.
  - Freeze all five pipelines with a git tag before touching test data.
  - On about 10 trials, check that live and replayed beat times match within about 1 ms.

### 6.2 Participants
- **Target 24:** 10 experienced and 14 beginners. **Minimum 16:** 6 and 10.
  - Recruiting experienced conductors is the riskiest number, so start in January.
  - Fallback: add 4–6 "intermediate" student conductors or drum majors.
- **Experienced:** at least 2 years conducting a rehearsing ensemble, or a college conducting course plus at least 20 rehearsals led.
  - Sources: school and district band, orchestra and choir directors; music-education students at Prof. Zhang's university; community ensembles; church music directors.
- **Beginner:** under 5 hours of conducting ever and no formal lessons, but plays or sings in an ensemble.
  - Make at least a third of the beginners **adults**, so that age is not confounded with expertise.
- **Record:** age, height, arm span and segment lengths, years of musical training, handedness, baton or not, choral vs instrumental background.
- About 25% of participants form a **tuning set**; the rest are a **held-out test set** that is analysed once. This is what makes "previously unseen participants" true.

### 6.3 Session protocol (pilot it on 3–4 people and trim if it runs long)

**Room setup:**
- Tape the floor positions.
- Main webcam 2.5 m in front, lens at about 1.3 m. Second webcam at 45°. Phone at 240 fps about 15° off the front axis.
- At least 300 lux, measured. Plain background.
- Coloured dots on both hands and on the beat arm's shoulder, elbow and wrist.

| Block | Content | Min |
|---|---|---|
| Setup and calibration | Consent and assent check; strap on the IMUs; still hold; calibration poses and movements; goniometer poses (elbow 90° and 180°); sync taps | 10 |
| Teaching | The same 3-minute video for everyone on 2/4, 3/4 and 4/4, the prep beat and the cutoff; 2 practice trials | 5 |
| Anchor | 4/4 at 90 BPM, marcato (repeated at the end to check for learning or fatigue) | 0.5 |
| Core grid (12 trials) | Meter {2, 3, 4} × tempo {60, 120} × {legato, marcato}. Each trial: count-in, prep beat, 24 beats, cutoff. The metronome sounds for the first 12 beats and is silent for the last 12, to test leading rather than following. Order randomised. | 10 |
| Expressive | Crescendo then diminuendo (size vs dynamics); fermata, release and restart; ritardando 120 → 80; left-hand cue while the right keeps time (hand independence) | 4 |
| Stress | Real occlusion (a board hides the beat hand from the main webcam for part of each bar); hands crossing; 144 BPM; dim light (~50 lux) | 5 |
| Orientation sweeps | Slow and fast elbow bends and forearm twists; a 3-minute continuous 4/4 to measure drift | 4 |
| False positives | 30 s standing still; 30 s of non-conducting movement (page turns, talking with hands) | 1 |
| No-sensor check and debrief | Repeat the anchor; remove the IMUs; 2 trials of 4/4 at 90 BPM; ask "Did the sensors change how you conducted?" (1–5) | 5 |

### 6.4 Ground truth (independent of every system being tested)

**Beat timing:**
- A simple colour-dot tracker (not MediaPipe) proposes beat points in the 240 fps video.
- A person checks every beat with audio off and no system output visible.
- A second annotator marks 15% of trials fully by hand. Report their agreement: mean and SD of differences, and the percentage within 1 frame (4.2 ms).
- **Commit the annotation files to git before running any comparison.** Budget about 10–12 hours of annotation.
- **Why the alternatives don't work:**
  - Metronome: conductors lead the sound, by an amount that depends on skill.
  - The IMU: circular, since it is one of the systems being compared.
  - Mouse clicks: off by tens of ms.

**Gap filling (RQ2):**
- Delete camera data for 0.1, 0.25, 0.5, 1 and 2 s at pre-generated random positions in clean trials. The un-deleted marker track is the reference.
- Report real occlusion trials separately.

**Arm angles (RQ2):**
- A hinged wooden bench jig with a protractor at known angles (no participants needed).
- Goniometer poses in every session.
- Optionally, two-webcam marker triangulation on 6–8 tuning participants, or a validation session in a university motion-capture lab (ask Prof. Zhang).

**Check the phone:** some phones' slow-motion video uses a variable frame rate or invented frames. Confirm it with `ffprobe` and the LED flash test before relying on it.

### 6.5 Teacher ratings (for RQ3)

- **Raters:** 3 conducting teachers (minimum 2) who are not participants.
- **Clips:** 5 clips per participant from the front video, faces blurred, sound off, shuffled, with 10% repeated to check consistency.
- **Blinding:** raters don't know the group, the person or any system output.
- **Training:** a 1-hour session on practice clips first; after that, no discussion between raters.
- **Rubric:** 1–5 for each dimension, with written descriptions at 1, 3 and 5:
  1. Tempo control
  2. Ictus clarity
  3. Pattern accuracy and beat plane
  4. Rebound and articulation
  5. Size matched to dynamics
  6. Preparation and release
  7. Hand independence and expressive-hand use
  8. Arm coordination, posture and economy
  - **Global:** "How easy would this be for an ensemble to follow?"
- **Reliability:** report ICC for each dimension and don't model any dimension with ICC < 0.5.
- Precedent to cite: the Choral Conducting Scale (Gustems 2025) and the Univ. of Houston *Gesture Response Instrument* (1987) **(verify)**.

### 6.6 Metrics and analysis
- **Beat detection:**
  - F1 at **±70 ms** (primary), plus ±50 and ±100 ms and an F1-vs-window curve.
  - Signed mean error (latency), SD, median absolute error, 95th percentile.
  - False beats per minute.
  - Results broken down by tempo, articulation, camera angle and stress condition.
- **Pre-registration:** on OSF (free) before data collection: questions, primary metrics, window, models and exclusion rules.
- **Main analysis:** each participant's metric for each configuration, then paired differences with a bootstrap over participants. A mixed model is secondary.
- **Confirmatory tests** (5, with Holm correction; everything else is exploratory, reported with confidence intervals):

| # | Claim | Contrast | Metric |
|---|---|---|---|
| T1 | A hand IMU improves the camera | V+I1 vs V | Beat F1 |
| T2 | Adding the camera doesn't hurt IMU timing | V+I1 vs I1 | F1, non-inferiority margin −0.03 |
| O1 | The IMU bridges camera gaps | V+I1 vs V | F1 inside 1-s gaps |
| O2 | Three IMUs bridge gaps better than one | V+I3 vs V+I1 | Wrist-position error in 1-s gaps |
| S1 | Three IMUs measure arm angles better than one camera | I3 vs V | Elbow-angle error (needs a dynamic reference; otherwise exploratory) |

**What the sample size can show:**
- RQ1 (within-person, ~650 beats each): about ±5 ms precision. **Strong.**
- Experienced-vs-beginner AUC with 10 + 14 people: about ±0.15. **Weak.** Report effect sizes.
- RQ3 correlation r = 0.6 with 24 people: 95% CI about [0.26, 0.81]. **Moderate.**

### 6.7 Threats to validity

| Threat | How it's handled |
|---|---|
| Beginners improve or tire during the session | Random trial order; anchor trial at start and end; trial number as a covariate |
| Straps change how people conduct | Light units; warm-up; the no-sensor block; debrief rating |
| Expertise confounded with age or body size | Adult beginners; normalise by segment length; teacher rating as the main target |
| Annotator bias (the annotators are you) | Blind tool; written definition; annotations committed before comparing; double annotation |
| Overfitting with a small sample | Tuning/test split; LOSO; ≤10 features; simple models; permutation tests |
| Offline replay looks better than live use | Causal replay; live-vs-replay check; measure latency live |
| Following a metronome isn't leading | Silent second half of every trial |

---

## 7. The beginner app

### 7.1 Fix the hands
- Add a setting `beatHand: "right" | "left"`, defaulting to `"right"`.
- Label everything by role ("beat-hand IMU", "expressive hand"), not by left or right.
- Store pattern templates in body terms (inward and outward), mirrored for left-handed conductors.
- **Keep finger-pointing only as a "select a section" control** in Virtual mode. Real conductors cue with eye contact and a prepared gesture, so don't score pointing as technique.
- Raise only your right hand and check that "Right hand visible" lights up. Re-check after moving to Tasks Vision.

### 7.2 Feedback that helps people learn (motor-learning research)
- **During a trial, show very little:**
  - a beat flash and a tempo needle with a ±4% band;
  - fade it out at higher levels.
  - Feedback on every movement improves performance in the moment but can hurt long-term learning: the guidance hypothesis (Salmoni, Schmidt & Walter 1984).
- **After a trial:**
  - A replay with the hand's path drawn and the **ictus dots coloured by timing error**.
  - A ghost template of the correct pattern.
  - **One** priority tip, chosen in the order tempo → ictus → pattern → rebound/articulation → size → arm coordination → expressive hand.
  - Rubric-style 1–5 scores.
- **Use images of an external result, not muscle instructions:** "let the baton tip bounce off a table", not "flex your wrist" (Wulf 2013).
  - The three-IMU joint data tempts "bend your elbow more" advice. Show it only in an optional "arm view" during replay.
- **The current `src/feedback/feedback.js` emits three messages about 10 times a second** with no hysteresis. Replace it with per-trial summaries.

### 7.3 Practice ladder
Advance after scoring ≥ 3.5 on 2 of 3 trials:

| Level | Skill |
|---|---|
| L0 | Calibration and posture |
| L1 | 2/4 |
| L2 | 4/4 |
| L3 | 3/4 |
| L4 | Legato vs staccato |
| L5 | Prep beat and cutoff |
| L6 | Dynamics |
| L7 | Fermata and tempo change |
| L8 | Expressive-hand cues |
| L9 | **Conduct the virtual orchestra** (the existing Virtual mode becomes the reward) |

- Each session starts with a no-feedback "retention" trial, so the history graph shows real learning.
- Lesson music: public-domain excerpts (*Ode to Joy*, a waltz, *Radetzky March*). Research trials stay music-free.
- **Product vs lab:** three straps is too much for a consumer app. The study tells you how much accuracy is lost going from three IMUs to one (RQ2). The app can ship with one wrist sensor, or with camera only.

---

## 8. Ethics (human subjects)

THINK's documents don't mention human-subjects rules **(verify by emailing think@mit.edu)**. You will still record identifiable video of other people, some of them minors. Any science fair (Regeneron ISEF rules) requires IRB approval **before** data collection.

- **Best option:** Prof. Zhang's university IRB, with the professor as PI and both students as CITI-trained personnel.
  - Expect expedited (minimal-risk) review because of minors plus video; allow 3–8 weeks.
- **Backup:** a school IRB set up under ISEF rules: a science teacher, an administrator, and someone qualified to judge risk (e.g. a nurse or psychologist).
- **Consent:**
  - Adults sign consent. Minors need parental permission plus their own assent.
  - Separate opt-ins for: raters seeing the video; clips in presentations; public release of de-identified IMU and landmark data.
  - Recruit by flyer or through a third party, not by a student's own teacher pressuring them, and state that it doesn't affect grades.
- **Data:**
  - Participant codes, with the code key stored separately.
  - Raw video on an encrypted drive.
  - Raters get blurred clips.
  - Delete raw video by a stated date; publish only skeleton and IMU data.
- **Safety:** protected LiPo cells inside enclosures, never charged while worn.
- **Submit in early January.** Bench tests, jig tests and tests on yourselves can run while you wait. Ask the IRB whether self-testing during development counts as research.

---

## 9. Timeline

### 9.1 Before the deadline (20–31 December)

| When | Task |
|---|---|
| Dec 20–21 | Read §13. **Confirm eligibility** (THINK requires full-time high-school students with permanent US residence; check both of you). Send Prof. Zhang the questions in §15. |
| Dec 21–24 | Write the proposal following THINK's section order (§13). Gather about 12 references (§14). Make the budget table with supplier links (§11). Draw the system diagram (§5.1) and the timing calculation (RQ1). |
| Dec 22–26 (optional) | **Pilot figure, only if it doesn't threaten the deadline.** One of you conducts 4/4 at 60, 90 and 120 BPM while the webcam, one IMU over USB (the existing `scripts/capture.py` path) and a 240 fps phone record at once. Hand-mark about 10 beats per tempo and plot camera vs IMU timing error. One honest figure beats a page of promises. Ask think@mit.edu whether figures count toward the 10 pages. |
| Dec 27–29 | Revise the short answers (§13.3). Prof. Zhang and your partner read the whole thing. |
| Dec 30 | Format check: 12-pt Times New Roman or Arial, **double spaced (1.5 is not allowed)**, 1-inch margins, **≤ 10 pages**, APA references. |
| **Dec 31** | **Submit.** |

### 9.2 After submission (THINK finalists: one semester, ending June)

| Month | Hardware (Student A) | Software (Student B) | Together |
|---|---|---|---|
| Jan | F0–F2 (ICM firmware, 225 Hz, two buses) | S0–S2 (cleanup, Vite, core extraction, handedness, logger) | **IRB submission (~Jan 9).** Start recruiting. Prepare a 2-minute demo for the **30 Jan semifinalist interview**. |
| Feb | F3–F5 (ESP-NOW hub, clock sync, batteries, enclosures); bench jig | S3–S4 (Tasks Vision, self-hosted models, decoder and clock sync) | Finalist trip to MIT (if selected); weekly THINK reports start; draft the rubric |
| Mar | F6–F7 (calibration, **firmware freeze**); tap and shake sync tests | S5–S7 (replay, analysis package, fusion A+B) | Pilot with 3–4 people (after IRB approval); **pre-register on OSF**; freeze the protocol |
| Apr | Run sessions (about 6 a week) | Annotation tool; run sessions | Data collection; annotation alongside; send clips to raters |
| May | Orientation and gap analyses (RQ2) | Beat and teacher-agreement analyses (RQ1, RQ3) | Held-out test run once; stretch fusion (C/D) only if on schedule |
| Jun | — | S8 (beginner app with validated feedback) | Final report and presentation |

If you are not selected, the same plan works for science fairs, which THINK's own resources page suggests. The IRB still has to come before data collection.

---

## 10. Who does what

| Person | Owns |
|---|---|
| **Student A (hardware)** | Firmware F0–F7, the three wearables and their mounts, calibration, clock sync, the orientation filter and joint angles (RQ2, RQ5), safety |
| **Student B (software)** | Camera pipeline, `src/core`, logger, replay, fusion A, features, statistics (RQ1, RQ3), the beginner app |
| **Both** | Experiment design, rubric, IRB, recruiting, running sessions, annotation (each annotates the other's double-check subset), writing |
| **Prof. Zhang** | Technical advice; IRB PI (if possible); motion-capture lab access; contacts for conductors |
| **How you work together** | A shared Git repo with pull requests; a weekly 30-minute meeting; THINK's weekly progress reports |

---

## 11. Budget (THINK cap $1,000, paid as reimbursement)

Prices are rough estimates. Replace them with real supplier links and prices before submitting.

| Item | Est. | Note |
|---|---|---|
| 3× XIAO ESP32S3, 3× ICM-20948/BMP388 modules | **$0** | Already owned; list them at $0 |
| Phone with 240 fps slow-motion, laptop | **$0** | Already owned |
| 2 spare XIAO ESP32S3 + 2 spare IMU modules | ~$45 | Breakage insurance |
| 4× 300–400 mAh protected LiPo, switches, resistors | ~$45 | |
| Silicone wire, JST connectors, heat-shrink | ~$20 | |
| Straps, armband, fingerless glove | ~$30 | |
| PETG/TPU filament (or the school's printer) | ~$40 | Enclosures, jig, calibration cube |
| 24 MHz logic analyzer | ~$15 | I²C and latency debugging |
| 720p60 webcam (main camera) | ~$70 | 60 fps also halves camera timing error |
| Second webcam (45° view) | ~$30 | |
| 3 tripods + bubble level | ~$45 | |
| Goniometer, colour markers, hinge parts for the jig | ~$35 | |
| Encrypted SSD | ~$60 | Participant video |
| Participant thank-you gift cards (24 × $10) | ~$240 | |
| Teacher-rater honoraria (3 × $75) | ~$225 | Some raters may volunteer |
| Printing (consent forms, flyers) | ~$10 | |
| Contingency | ~$50 | |
| **Total requested** | **≈ $960** | |

---

## 12. Risks and mitigations (THINK requires at least three)

| Risk | Mitigation |
|---|---|
| **Sync error between the camera and three sensors too large** | Device µs timestamps; hub line fit; LED flash and taps every trial; tap and shake tests; report the measured sync error. Fallback: wire all IMUs to one board. |
| **Wireless data loss** in busy school Wi-Fi or when the body blocks the signal | ESP-NOW on a fixed channel with retries; sequence numbers; 11 minutes of PSRAM backup per node; a USB tether as last resort |
| **Can't recruit enough experienced conductors** | Start in January from several sources; minimum 6; intermediate group as backup |
| **IRB delay** | Submit in early January; bench and self-tests meanwhile; scale the sample down rather than slip the schedule |
| **Hardware takes over the schedule** | Fusion A + B is the committed scope; firmware freezes in March; the stretch goals are labelled |
| **Magnetic interference** | 6-axis core with heading from the camera; 9-axis only as an optional comparison |
| **Teacher ratings unreliable** | A calibration session, written anchors, ≥3 raters; drop dimensions with ICC < 0.5 |
| **Fusion doesn't help (a null result)** | Pre-registered, so a null is still a valid, publishable measurement result. Present it as "when do sensors help and when don't they." |

---

## 13. Notes for the THINK proposal

### 13.1 Verified rules
Source: the THINK guidelines PDF and site, read 2026-12-20. Re-check them yourself.

- **Dates:** due 1 Jan 2027; semifinalist interviews 30 Jan; finalists and the MIT trip in February; projects finished by June.
- **Eligibility:** full-time high-school students with **permanent US residence** (citizenship not required). One proposal per year, solo or with one partner, submitted by one member, who names the other.
- **Format:**
  - Title page, with an optional mentor field.
  - Abstract of at most 250 words.
  - Idea: the problem, current work and why it falls short, the proposed solution.
  - Plan:
    - approach, with diagrams and calculations;
    - resources, including any local mentor;
    - milestones and how you will test;
    - **how the partners divide the work**;
    - **at least 3 risks with mitigations**;
    - timeline;
    - current progress;
    - **budget table with supplier links, at most $1,000**.
  - At most 10 pages, double spaced; references don't count.
  - Format violations "may result in disqualification."
- **Judging criteria:** Impact, Innovation, Clarity ("can the results be clearly and reliably evaluated?"), Feasibility (one semester), and Benefit.
- **Warning in the guidelines:** "Proposals which do not explain what the applicant(s) will gain from the program will not be selected." THINK says it caters to students who "lack the resources to complete the project themselves."
- **Last cycle:** 1,042 applications, 29 semifinalists, 5 finalists. Finalist abstracts gave numeric targets.

### 13.2 Abstract: suggested rewrite (245 words by `wc -w`; uses three IMUs; honest about what exists)

> Beginner conductors rarely get feedback between rehearsals, and a webcam alone misses a lot: at 30 frames per second a fast downbeat can fall between frames, and the hand blurs or disappears behind the body. Small wearable motion sensors measure acceleration and rotation more than 200 times per second, but they cannot tell where the hand is in space. We want to know whether combining the two measures conducting more accurately than a camera alone.
>
> We have already built Maestro, a browser program that uses MediaPipe body tracking to detect beats from a webcam, and a first wired wrist-sensor prototype. For this project we will build three wireless 9-axis sensors (ICM-20948 on XIAO ESP32S3 boards) worn on the hand, forearm, and upper arm of the conducting arm, and synchronize them with the camera to within a few milliseconds.
>
> We will ask three questions. (1) Does adding the sensors reduce beat-timing error compared with the camera alone, measured against hand-marked 240 fps slow-motion video at tempos from 60 to 144 BPM? (2) When the camera loses the hand, can the three-sensor arm model fill the gap more accurately than a single sensor? (3) Do scores built from simple features (beat-interval steadiness, how sharp each beat point is, rebound, and pattern size) agree with blinded ratings from conducting teachers, for people the model has never seen? We will compare camera-only, sensor-only, and combined versions on the same recordings, then add the most accurate version's feedback to Maestro.

A plainer title option: *"Maestro: Do Wearable Motion Sensors Make a Webcam Conducting Coach More Accurate?"* Your current title is fine too; just drop "two" anywhere it appears.

### 13.3 Short answers: what to fix
**Word counts now** (all within limits): Why THINK 208, Resources 143, Interest 198, Qualifications 155.

- **Too formal and too vague**, as your partner said:
  - Repeated words: "primarily" ×5, "particularly" ×4, "meaningful" ×3, "scientifically" ×3, "I believe" ×2.
  - Phrases with no content: "technically rigorous methodology," "meaningful improvement."
  - Write it the way you'd explain it to a teacher, and use numbers.
- **Honesty fix:**
  - "THINK's funding would allow us to acquire wireless inertial sensors" is wrong; you already own them. Say what the money is actually for (§11).
  - Change "two" IMUs to three everywhere.
- **The Benefit criterion is your weakest point**, because you already have a professor, a prototype and the hardware.
  - Give Prof. Zhang's affiliation and field, and say what that guidance does *not* cover.
  - Ask THINK for specific things. Suggested Resources rewrite (≈160 words):

    > We already have a working webcam prototype, three ICM-20948 sensor boards, and guidance from Professor Zhou Zhang, who advises us on [actual area]. What we don't have is experience testing a motion tracker properly. We don't yet know how to build a timing reference that doesn't depend on our own beat detector, how to keep a camera and three wireless sensors in sync to within a few milliseconds, or how many conductors we need to record before a difference means something. Weekly mentorship from THINK students who have worked on signal processing or experiments with human participants would help us answer these questions before we collect data we can't use. The trip to MIT would let us ask people who work with motion capture how they check low-cost trackers. THINK funding would cover what we haven't bought: batteries, enclosures and straps for three wearable units, a 60 fps camera, spare boards, and thank-you gifts for the teachers who rate the recordings.

- **Why THINK:**
  - Cut both "I believe" sentences.
  - Add: "THINK fits where Maestro is now: the prototype works, but we haven't tested whether it measures what it claims to."
  - Replace "I enjoy combining knowledge from different disciplines" with one real moment, e.g. [the first time the tracker missed fast downbeats and what you figured out].
- **Interest:**
  - "Since May 2026, my partner and I have been building Maestro with advice from Professor Zhou Zhang ([affiliation])."
  - Drop "AI-assisted" unless a trained model actually does the judging.
  - Move the role split to Qualifications.
- **Qualifications:**
  - Replace "familiarity with soldering / gained experience with computer vision" with specifics, if true, e.g. "I wrote the firmware that streams gyro data and the script that finds the downstroke axis from 24 strokes at 90 BPM." (`firmware/maestro_wrist/`, `scripts/calibrate.py`)
  - Name your partner's role concretely.
- **Novelty:** don't claim "first conducting coach." Claim a **controlled comparison of camera-only, sensor-only and combined versions on the same recordings, with an independent timing reference and blinded teacher ratings, on about $100 of hardware, in a browser.**
- **Current progress is an asset.** Present the prototype as the engineering and the validation as the research still to do, so it doesn't read as the professor's project.

---

## 14. Literature to cite

✓ = found or verified by a reviewer this session. ~ = from memory; check before citing.

| Work | What it did | Its limitation (your gap) |
|---|---|---|
| ✓ Marrin Nakra 2000, *Inside the Conductor's Jacket* (MIT Media Lab PhD) | EMG, respiration and other sensors on 6 conductors | Intrusive, small n, not a validated assessment. **The MIT anchor; cite it first.** |
| ~ Mathews, Radio Baton (CMJ 1991) | RF baton controls tempo and dynamics of a stored score | Performance control, custom hardware |
| ✓ Borchers et al. 2004, "Personal Orchestra" (*Multimedia Systems* 9:458–465); ✓ Lee, Nakra & Borchers 2004 "You're the Conductor" (NIME); ✓ Nakra et al. 2009 "UBS Virtual Maestro" (NIME) | Baton or Wii controls a recorded orchestra | Entertainment; deliberately tolerant; no assessment |
| ✓ Lee, Wolf & Borchers 2005 (CHI) | Conductors and non-conductors place beats differently | Supports separate expert and novice models |
| ✓ Kolesnik & Wanderley 2004 (ICMC) | HMM recognition of beat patterns | Recognition, not quality |
| ✓ Luck & Toiviainen 2006 (*Music Perception* 24(2)) | Musicians synchronise to the conductor's acceleration | **Theoretical case for the IMU** (RQ5) |
| ✓ Sarasúa & Guaus 2014 (MOCO) | Kinect beat tracking, 25 people; public PHENICX-conduct dataset | Possible external benchmark |
| ✓ Schramm, Jung & Miranda 2015 (*IEEE Trans. Multimedia* 17(2)) | Depth camera, DTW-based evaluation of pattern and timing | **Closest prior work**; no IMU; expert validation unclear |
| ✓ Coates & Wu 2024 (arXiv 2401.15600) | Low-cost baton tracking compared with expert trajectories | Check its validation |
| ✓ Liu et al. 2022, ConductorMotion100 (*JCST* 37(3)) | 100 h of 2D keypoints from concert video | For motion generation; no quality labels |
| ✓ Mermerci & Kjellström 2024 (CVPRW) + arXiv 2604.27957 (2026) | Camera skeleton + LSTM; 12 conductors | Controls a virtual orchestra; no assessment |
| ✓ Jeremic & Van Troyer 2026, e-baton (NIME) | IMU baton + kNN; accelerometer alone failed on slow gestures | Supports gyro + jerk; n = 5 |
| ~ Sympathetic Orchestra (UIST 2024) | Webcam feedback for beginners | Found but not read; **read it, it may be close** |
| Methods: ✓ Madgwick 2010; Valenti 2015; Balasubramanian 2012/2015 (SPARC); Davies et al. 2009 (beat F-measure); Koo & Li 2016 (ICC); Salmoni et al. 1984; Wulf 2013; Seel et al. 2014 (IMU joint axes) | | ~ Check each citation's details |
| Teaching texts: Rudolf, *The Grammar of Conducting*; Green, *The Modern Conductor*; Hunsberger & Ernst, *The Art of Conducting*; Labuta, *Basic Conducting Techniques* | Source of the rubric and exercises | |

**Unverified; don't cite until found:** "Platte et al.", "Bergen".

---

## 15. Questions for Prof. Zhang

1. Should all three IMUs go on the beat arm (hand, forearm, upper arm), or one on the other hand?
2. By "pair the sensing pose to MediaPipe," do you mean matching readings frame by frame (L0), or mathematically fusing them into one better pose (L1/L2, §4)?
3. Our plan is that the ESP32s only stream raw data and the laptop does all the processing. Is that OK?
4. Can your university's IRB review the study with you as PI?
5. Is there a motion-capture lab we could use for one validation session?
6. May we list you as mentor on the THINK title page? What affiliation should we give?
7. Do you know conducting teachers or music-education faculty who could be participants or raters?

**A simple message in Chinese your partner can send:**

> 张老师好！我们按照您的建议，已经买了这些硬件：
> - 3 个 XIAO ESP32S3 板子（有 WiFi 和蓝牙）
> - 3 个 ICM-20948 九轴传感器（加速度计 + 陀螺仪 + 磁力计）
>
> 我们的想法是：3 个传感器都戴在打拍子的右手臂上，分别在手背、前臂和上臂。前臂上的 ESP32 读手背和前臂的传感器，上臂上的 ESP32 读上臂的传感器。两个 ESP32 用 ESP-NOW 无线发给第三个 ESP32，第三个插在电脑上（USB）。电脑上的网页同时用摄像头跑 MediaPipe，然后把传感器数据和 MediaPipe 的结果按时间对齐。
>
> 想问老师几个问题：
> 1. 三个传感器放在手背、前臂、上臂可以吗？
> 2. 您说的 "pair" 是指把传感器数据和 MediaPipe 按时间对上就可以，还是要把两个合成一个更准的姿态？
> 3. 我们打算 ESP32 只发原始数据，所有计算都在电脑上做，这样可以吗？
>
> 谢谢老师！

---

## Appendix A: Hardware the team owns

| Item | Qty | Notes |
|---|---|---|
| Seeed XIAO ESP32S3 (2.4 GHz Wi-Fi, BLE 5.0, 8 MB PSRAM, 8 MB flash) | 3 | No onboard antenna (uses the included U.FL antenna); no battery-voltage pin |
| BMP388 + ICM-20948 "10DOF" module (1.8–5 V) | 3 | Check whether AD0, INT and SPI pins are broken out, and which pull-ups it has **(verify on the actual board)** |

## Appendix B: How this plan was made, and the disagreements resolved

Six reviewers worked in parallel: hardware/firmware, sensor fusion/signal processing, experiment design/statistics, conducting teaching/beginner experience/literature, software architecture/codebase audit, and a THINK proposal strategist. A seventh reviewer read the combined draft and challenged it.

| Question | Options raised | Decision | Why |
|---|---|---|---|
| Wireless layout | One wireless node per IMU; one board wired to all three; a hybrid | **Hybrid** (forearm node with hand + forearm IMUs; upper-arm node; USB hub) | Uses exactly the three boards owned. No cable crosses the elbow. The fast hand/forearm pair shares one clock. The two-node line fit gives < 1 ms. Wiring everything to one board is the fallback. |
| Where the 3 IMUs go | Beat-arm chain vs beat hand + forearm + other wrist | **Beat-arm chain** | Pairs every arm segment with MediaPipe; makes joint-coordination faults measurable. Hand independence is left to the camera. |
| Sample size | 6+10 (proposal reviewer) to 12+16 (methodologist) | **Target 10+14, minimum 6+10** | RQ1 is within-person, so it stays precise even at the minimum. Recruiting experts is the bottleneck. |
| Where algorithms live | Python as reference vs JavaScript as the single implementation | **JS core for anything live (replayed headless); Python for analysis** | Avoids writing every algorithm twice; the system evaluated is the one shipped |
| Magnetometer | 9-axis as the core vs optional | **Optional ablation** | Indoor distortion; the camera provides heading |
| Migrating CRA → Vite | Now vs later | **January (S0), after the proposal** | About a day of work; CRA is deprecated; everything after it gets cheaper |
| Fusion scope | Full Kalman filter vs simple | **Commit to beat fusion + joint angles; the camera-corrected pose is a stretch** | Feasible in one semester; still answers RQ1–RQ3 |
