# 06 — Statistics and the `analysis/` package (RQ1: H1, H2 · RQ3: H4 + pairs · Holm)

*Part 06 of the [software plan](README.md). Owner: Student B. Everything here runs offline in Python on a laptop. Nothing is deployed.
Experiments for this section are in the council's experiment folder `work-06-statistics` (session scratch space, not in the repo)
(simulations, a synthetic 240 fps test video, a colour-tracker test, a matching prototype). Move the useful ones
into `analysis/sim/` and `analysis/tests/`.*

## 0. Decisions in one screen

1. **H1 tests superiority, not the 40% target.** One-sided exact sign-flip test on `d = ln SD_fused − ln SD_camera`, paired over test participants. The 40% is checked by the 95% CI of the geometric-mean ratio against 0.60 ("target met" only if the upper limit is below 0.60). A test against 0.60 itself would have 17% power if the true cut were 50% (§7).
2. **The SD is computed around each person's own mean.** Subtracting a constant bias does not change an SD. The tuning-set bias matters only for matching (±70 ms), F1 and fusion. PLAN.md's wording suggests otherwise, so the plan says this outright.
3. **H2:** the same exact sign-flip test on `F1_fused − F1_camera` in the occlusion trials. TP/FP/FN are pooled over both trials per person.
4. **H4 uses a stratified Spearman ρ:** the mean of the four within-clip-type Spearman ρ's. The p-value comes from a person-level permutation, the CI from a cluster (person) bootstrap. PLAN.md's pooled 48-clip ρ mixes in exercise effects, and its naive p-value is anti-conservative (type I error 0.11–0.15 in simulation). The pooled ρ is still reported, as a descriptive number.
5. **No bootstrap p-values at n = 12.** The percentile bootstrap gave a type I error of 0.069 and CI coverage of 0.90–0.92 in simulation. The bootstrap is used only for CIs where simulation showed it covers properly (H4: 0.94–0.96).
6. **Rater reliability:** ICC(2,1) and ICC(2,k) (absolute agreement, raters random). ICC(3,k) is used only for the attenuation ceiling. The human benchmark is each rater against the mean of the other raters, compared with the system against the same mean.
7. **Holm family fixed at 4.** If H3 is missing it enters with p = 1. The family never shrinks after the fact.
8. **Two-stage freeze, guarded runs.** Tag `prereg-v1.0` before the first study session. Tag `study-v1.0` after the 4 tuning participants. Tag `annotations-v1.0` before any comparison. `run_test_set` refuses to run twice without `--rerun "<reason>"`. There are separate stages for timing (H1/H2), ratings (H4) and Holm.
9. **PLAN.md's Fisher numbers are correct** (n = 12: 0.04–0.87; n = 18: 0.18–0.83, Pearson). The "hundreds of beats, ±6 ms" claim is not: H1 uses about 96 clean beats per person, and one person's SD is known to about ±2–3.5 ms.

---

## 1. Environment and package

### 1.1 Layout
```
analysis/
  __init__.py                 (empty; run everything as `python -m analysis.<x>` from the repo root)
  requirements.txt            pinned runtime deps
  requirements-annotate.txt   opencv-python (GUI build), only on annotation laptops
  requirements-dev.txt        pytest, mir_eval (test oracles)
  maestro/
    io.py        load session folders, replay outputs, annotations, ratings; data manifest (sha256)
    video.py     ffprobe checks; sequential decode into a frame store            (added module)
    sync.py      LED onsets in phone video; per-trial phone-clock fit; residual report
    reftrack.py  HSV colour tracker on the hand shell; beat proposals              (added module)
    annotate.py  frame-stepping annotation GUI; double-mark picker; agreement
    match.py     one-to-one beat matching
    metrics.py   bias, timing errors, SD, F1, clip features table, beat-point gap
    stats.py     sign-flip test, t-CI, stratified Spearman, person permutation,
                 cluster bootstrap, ICC, Holm, Fisher-z
    clips.py     rating clips: cut, face-blur, mute, shuffle, key file              (added module)
    figures.py   one function per figure/table (§9)
    synth.py     synthetic session + phone video + annotations + ratings, for tests
  run_all.py       rebuild every figure and table:  python -m analysis.run_all <data_dir> [--subset pilot|tuning|test|synthetic]
  run_test_set.py  the guarded one-time test-set run (§8.3)
  sim/power.py     the simulations of §7 (fixed seeds)
  tests/           pytest; synthetic data only, no participant data
study/                      (repo root, committed)
  config/study.json         every window, threshold, seed, trial list (frozen at study-v1.0)
  config/bias_v1.json       bias per system variant, learned on tuning participants
  prereg/                   OSF text, rubric, power-simulation output
  annotations_manifest.sha256, allocation.json (tuning positions, committed at `prereg-v1.0`)
```
`analysis/` sits outside `src/` and `public/`, so the web build never bundles it. `io.py` and `stats.py` are safe names inside the package. Never run a module as a script (`python analysis/maestro/io.py`), because that would shadow the standard-library `io`.

### 1.2 Pinned dependencies (installed and tested here on Python 3.13.18, 2026-12-20)

| Package | Pin | Use | Notes |
|---|---|---|---|
| numpy | 2.5.5 | everything | |
| scipy | 1.18.1 | `linear_sum_assignment`, `find_peaks`, `savgol_filter`, `spearmanr`, `wilcoxon(method="exact")`, `permutation_test` | `permutation_test(..., n_resamples=np.inf)` enumerates sign flips exactly (checked against hand enumeration) |
| pandas | 3.1.2 | tables | |
| matplotlib | 3.11.2 | figures | Agg backend; byte-identical SVG/PDF with `rcParams["svg.hashsalt"]` and `metadata={"Date": None}` / `{"CreationDate": None}` (checked) |
| pingouin | 0.7.0 | ICC with CIs | **0.7 renamed the rows:** `ICC(A,1)` = Shrout–Fleiss ICC(2,1); `ICC(C,1)` = ICC(3,1); `ICC(A,k)` = ICC(2,k); `ICC(C,k)` = ICC(3,k). Checked against hand-coded mean squares to 4 dp. Pulls in scikit-learn, statsmodels and seaborn. |
| opencv-python | 5.1.0.95 | tracker + GUI | Wheels exist for win_amd64 and macOS arm64 (checked with `pip download`). Use `opencv-python-headless` on machines without a screen, and never install both. `VideoCapture`, `inRange`, `findContours` and `moments` were tested on OpenCV 5.1. `imshow`/`waitKey` could not be tested here **(verify on the laptop)**. Fallback pin: 4.14.0.94. |
| pyarrow | 26.0.1 | optional parquet cache for `frames.jsonl` | |
| pytest | 9.2.0 | tests | dev |
| mir_eval | 0.8.2 | test oracle for F1/matching only | Use `mir_eval.beat.f_measure` directly. `mir_eval.beat.evaluate` **drops all beats before 5 s** (`trim_beats`, checked). |

Also needed: ffmpeg/ffprobe ≥ 5.1 on the laptop (6.1 tested here), for `-fps_mode passthrough`. Python 3.13 on both laptops. The repo's `scripts/README.md` says 3.11, but only 3.13 was tested.

### 1.3 Seeds and determinism
- All randomness goes through `np.random.default_rng(cfg["seeds"][name])`, with named seeds in `study/config/study.json`: `allocation`, `double_mark`, `clip_order`, `permutation`, `bootstrap`. Never call `np.random.seed`.
- The sign-flip tests enumerate every pattern, so they need no seed.
- **Done when:** `python -m analysis.run_all <dir>` run twice gives identical sha256 for every CSV, JSON and SVG in `results/` and `report/`. That is a pytest test on synthetic data.

---

## 2. Ground-truth pipeline (PLAN.md §13.4)

### 2.1 Check the phone once (March, before the pilot)
1. `ffprobe -v error -select_streams v:0 -show_entries stream=codec_name,width,height,r_frame_rate,avg_frame_rate,time_base,nb_frames,duration -of json clip.mov`
   - Want: `r_frame_rate` = 240/1, and `nb_frames / duration` ≈ 240.
   - **Red flag:** a 30/1 file whose duration is 8× the real time. That is a slow-motion render, not the original.
   - On iPhone, export the **original** clip (AirDrop "Options → All Photos Data", or a cable import). A shared or edited slow-mo can be re-rendered **(verify)**.
2. Per-frame timestamps: `ffprobe -v error -select_streams v:0 -show_entries frame=pts -of csv=p=0 clip.mov`. Histogram the differences.
   - **Not a fault:** with a 1/600 time base, 240 fps deltas alternate between 2 and 3 ticks (3.3 ms / 5.0 ms). The council's synthetic test file showed exactly 720/719 of each.
   - **Fault:** any gap of 1.5 frames or more (a dropped frame), or a spread of values (VFR).
   - Never turn frames into time with pts or `CAP_PROP_FPS`. OpenCV reported 239.93 on a true 240-frame file. Time comes only from the LED fit (§2.3).
3. Frame count: the `-count_frames … nb_read_frames` value must equal the number of frames your decoder delivers.
4. **LED test** (needs the hub; ask Student A). Film the hub LED doing 60 flashes at exactly 1.000 s hub-time spacing, then a burst of 5 ms pulses every 37 ms.
   - (a) The slope of the line fit gives the true fps. Residuals: RMS ≤ 1.5 ms, max ≤ 4.2 ms.
   - (b) **Interpolation check.** Real 240 fps under bright light shows sharp onsets: at most one partial-brightness frame, at random. A 120 fps sensor padded with invented frames shows a half-bright blended frame at *every* onset, and each 5 ms pulse smeared over 3 frames.
   - (c) Use flicker-free lights, and stabilisation off.
5. **Placement rule for study sessions:** the phone must not see the laptop screen, because Maestro's beat flash is system output. Mute audio on playback. Put the LED near beat-plane height, so the rolling-shutter row offset stays small and constant (a constant goes into the bias).

**Done when:** the phone passes 1–4, or you have switched phone/mode. Store the outputs in `study/prereg/phone_check/`.

### 2.2 Decoding: one path, one frame index
`video.decode_trial(path, roi) -> FrameStore` decodes the trial file **sequentially**, from the first frame to the last. It crops to the session ROI and keeps each frame as JPEG bytes in RAM (about 30 KB each, so about 250 MB for a 35 s trial).
- The frame index is the decode order. LED detection, tracking and annotation all use the same store, so their indices agree by construction.
- Don't seek with `CAP_PROP_POS_FRAMES`. Seeking was exact on the synthetic HEVC file, but phone HEVC with B-frames is a known risk.
- If you extract with ffmpeg instead, use `-fps_mode passthrough`, so no frames are duplicated or dropped, and assert that the count equals `nb_read_frames`.

### 2.3 Phone frame → session clock (per trial)
- **Request to Student A:** at each trial start and end, the hub fires a **train of 3 flashes** at irregular spacing (0, 300, 700 ms; 50 ms on). It logs each flash in `events.jsonl` as `{kind:"led.flash", k, t, trial, n, train:"start"|"end", tHubUs}` ([part 03](03-logger-replay.md) §1.5).
  - That gives 6 points per trial and a real residual check. Two points always fit a line exactly, which checks nothing.
- `sync.led_onsets(brightness)`: ROI mean of V (HSV). Threshold = off-level + 0.5·(on − off). An onset is the first frame above the threshold after at least 6 frames below it.
- `sync.pair_flashes(onsets, flashes)`: within each train, match onsets to flashes by their spacing pattern, with ±2 frames tolerance.
- Fit against the flash's **hub time** (`tHubUs`), not its logged session `t`. The logged `t` went through the *live* clock map, but the analysis uses the offline refit (`--clock refit`, [part 04](04-fusion.md) §2, D7). Fitting to `tHubUs` and then mapping with the same refit `H` puts the reference on exactly the clock the IMU beats use (D29):
```python
def fit_phone_clock(frames, t_hub_ms):      # 6 (frame, hub-ms) pairs per trial; t_hub_ms = tHubUs / 1000
    b, a = np.polyfit(frames, t_hub_ms, 1)   # t_hub = a + b*frame;  b ≈ 4.1667 ms/frame
    r = t_hub_ms - (a + b * frames)
    return dict(a=a, b=b, rms=np.sqrt(np.mean(r**2)), max_abs=np.abs(r).max(), n=len(frames))
```
- **Trial is usable** if: n ≥ 4 flashes; max |residual| ≤ 4.2 ms; and |b / median(b over the session) − 1| ≤ 50 ppm. A frame dropped mid-trial shifts the end train by 4.2 ms, which is about 140 ppm on a 30 s trial, so the slope check catches it.
- Reference beat time: `t_ref = H(a + b·frame)`, where `H` is the session's refit hub → session map, read from `replay-<tag>/<system>/clock.json` (the same map replay used for the IMU).

**Done when:** synthetic video recovers every flash frame exactly (shown in the council experiment). On the bench LED clip, RMS ≤ 1.5 ms. `results/*/sync_report.csv` lists every trial with rms, max, ppm and usable.

### 2.4 Colour-tracker proposals (`reftrack.py`)
1. Once per session, drag a ROI around the beat-arm region. Then click the shell in 3 frames. The HSV range is the median HSV ± (10, 60, 60). Save both to `annotations/<P>/roi.json`. Use a fluorescent shell colour that no participant wears.
2. Per frame: `cvtColor(BGR2HSV)` → `inRange` → `morphologyEx(OPEN, 3×3)` → largest contour with area in [a_min, a_max] → centroid (x, y). If nothing is found, store NaN. Fill gaps of 3 frames or fewer linearly.
3. Smooth y with `savgol_filter(y, 9, 2)` (zero phase, 37 ms). This is for proposals only; the human marks raw frames.
4. Rebound beats: `find_peaks(y_s, prominence=0.15·median stroke height, distance=0.6·nominal IBI in frames)`. Image y grows downward, so a peak is the lowest point. Mark them `kind="rebound"`.
5. No-rebound (legato) beats: inside a flat bottom, propose the frame of minimum speed, `kind="slowest"`.

On the synthetic bouncing-blob video, all 12 proposals landed on the true frame (0 frames error) and all 6 LED onsets were exact (`test_reftrack.py`). **Done when:** on a self-recorded 48-beat clip, at least 90% of proposals are within ±2 frames of the frame you choose by hand.

### 2.5 The annotation helper (`annotate.py`)
**Choice:** OpenCV `imshow`/`waitKey` window in Python, not a web page. Browsers cannot step exact frames of phone HEVC reliably, and this reuses the frame store.

`python -m analysis.annotate <data_dir> P07 T05 --annotator B [--blind] [--resume]`

- **Shows:** the cropped frame zoomed 2×, the frame index, the beat count in the trial and the flags.
- **Check mode only:** a strip plot of tracker y over ±48 frames, with the proposal marked. **Never shows** milliseconds, Maestro beats, landmarks or IMU data.
- **Enforced blindness:** the CLI receives only `phone/` and `annotations/` paths. A pytest test patches `open`/`Path.open` and fails if `annotate.py` touches any path containing `sessions`, `events`, `frames`, `imu`, `replay` or `beats`.
- **Keys** (letters only: `waitKeyEx` arrow codes differ between Windows, macOS and Linux):

| Key | Action |
|---|---|
| `.` / `,` | +1 / −1 frame |
| `>` / `<` | +10 / −10 frames |
| `n` / `p` | next / previous proposal (blind: ±0.5 nominal IBI from the last mark) |
| `space` | set the beat at this frame (accepts or moves the current proposal) |
| `x` | reject the proposal (not a beat) |
| `b` | add a beat here (the tracker missed it) |
| `1` / `2` | toggle flag `uncertain` / `hidden` (marker not visible or blurred) |
| `3` / `4` | label as `prep` / `cutoff` |
| `u` | undo |
| `?` | help overlay |
| `Esc` | save and quit |

- **Autosave** after every key: write `<trial>.csv.tmp`, then `os.replace` it. Also append to `<trial>.log.jsonl` (action, frame, wall time), which measures hours and documents the process.
- **Output** `annotations/<P>/<trial>.csv`:
  `beat_seq,frame,kind,flags,source,proposal_frame,annotator`
  - `kind` is beat, prep or cutoff.
  - `source` is accepted, moved, added or blind.
  - `beat_seq` runs 1–N for counted beats (N = 24, or 48 for the crescendo trial); prep = 0, cutoff = N + 1.
- **Sidecar** `<trial>.meta.json`: video sha256, ROI, HSV range, tool version, decoder frame count.

**Done when:**
- a 24-beat trial takes 6 minutes or less;
- killing the process mid-trial and running `--resume` loses nothing;
- the blindness test passes;
- pilot agreement is at least 90% within 1 frame (§2.6).

### 2.6 Double-marking (15%) and agreement
- `annotate.pick_double(seed)` draws 15% of annotated trials, stratified so each annotator's trials are checked by the other.
- The second marking is **blind** (`--blind`: no proposals, no y-trace). The measured agreement therefore includes any anchoring on the proposals.
- `annotate.agreement(a, b)`: match the two lists one-to-one (§3.1) with a 10-frame window. Report:
  - % with |Δ| = 0 frames and % with |Δ| ≤ 1 frame (target ≥ 90%);
  - mean Δ (a systematic offset between annotators);
  - SD(Δ);
  - beats marked by only one person.
- **Reference noise:** σ_ref ≈ SD(Δ)·4.17/√2 ms. Use it in the noise-corrected secondary for H1 (§4.1).
- If within-1 agreement is below 80% on the **pilot**, rewrite the definition and re-pilot before the freeze. On study data, report agreement as it is. The primary annotator's file is always the reference.

### 2.7 Freeze annotations before any comparison
Tuning participants are annotated first (April, weeks 1–2) and tagged `annotations-tuning-v1.0`. Test participants are annotated next.

Then:
1. `python -m analysis.annotate freeze <data_dir>` writes `study/annotations_manifest.sha256`.
2. Commit it and tag `annotations-v1.0`.
3. Upload the manifest to OSF, which timestamps it.

The annotation CSVs are participant-derived, and PLAN.md says never to commit participant data. Keep them in the data folder, and version them in a **private** text-only repo if you want history. The public repo holds only the manifest.

---

## 3. Matching and metrics

### 3.1 One-to-one matching (`match.py`)
**Choice:** Hungarian assignment (`scipy.optimize.linear_sum_assignment`). It finds the maximum number of in-window pairs, then the smallest total |error|.
- **Greedy matching** can lose a match when there are double detections.
- **`mir_eval.util.match_events`** maximises the count only (Hopcroft–Karp) and ignores distances, so timing errors could come from a non-nearest pair.
- mir_eval is kept as the test oracle: 0 cardinality mismatches in 3,000 random trials with misses, extras and doubles (`match_proto.py`).
```python
def match_beats(ref_ms, det_ms, window_ms=70.0):
    cost = np.abs(det[None, :] - ref[:, None])
    big = 1e6 + window_ms * (ref.size + det.size)     # one forbidden pair outweighs all allowed pairs
    cost = np.where(cost <= window_ms, cost, big)
    r, c = linear_sum_assignment(cost)
    pairs = [(i, j) for i, j in zip(r, c) if cost[i, j] <= window_ms]
    return pairs, unmatched_ref, unmatched_det
```
**Prep and cutoff** reference events go into the match as "don't care": a detection matched to one is neither a TP nor an FP.

**Analysis window:** from 0.5 IBI before counted beat 1 to 0.5 IBI after beat N (24, or 48 for crescendo). Detections outside it are ignored.

### 3.2 Bias, per system variant, tuning participants only
- Variants: `cam60`, `cam30`, `imu`, `fused60`, `fused30`.
- Bias is computed in this order: `cam*` and `imu` first, because Fusion A step 1 needs them. Then fused is replayed and its residual bias measured (it should be close to 0).

For each variant, on the 4 clean trials of each of the 4 tuning participants (the procedure of [part 04](04-fusion.md) §5, adopted in the [decision log](README.md#5-decision-log), D9):
1. replay with `--bias zero`, so `t` = `tRaw` ([part 04](04-fusion.md) §5 step 2); match with ±150 ms; b₀ = median(tRaw − t_ref);
2. re-match `tRaw − b₀` with ±70 ms; take each participant's median;
3. bias = the median of the 4 participant medians, so every tuning participant counts equally.

Write `study/config/bias_v1.json`: `{variant: {bias_ms, n_beats, participants, commit}}`, keyed by variant name (`cam60`, `cam30`, `imu`; the fused rows hold the residual and are not applied). Replay/fusion reads it (interface b). There is no per-articulation or per-tempo bias (PLAN.md §10).

### 3.3 Which beats count
| Analysis | Trials | Beats |
|---|---|---|
| H1 | 4 clean annotated trials: 4/4 legato 60, 4/4 marcato 120, 3/4 legato 120, 4/4 marcato 144 | counted beats 1–24 matched by **both** compared systems (the common set) |
| H2 | the 2 occlusion trials | all counted beats; TP/FP/FN pooled over both trials |
| Clip features (H4/RQ3) | the 4 rated clips | counted beats 1–N (1–24; 1–48 for the crescendo clip), as detected by `fused60` |

**Exclusions are only for reference failures, never for system failures.** Dropouts, misses and saturation count against the system (PLAN.md §13.6).

| Level | Excluded when |
|---|---|
| Trial | phone check fails; LED fit fails (§2.3); more than 25% of beats flagged `hidden` |
| Beat | flagged `hidden` (no reference) |
| Participant, H1 | fewer than 2 usable clean trials, or fewer than 10 common matched beats (report who) |
| Participant, H2 | no usable occlusion trial |
| Clip, H4 | fewer than 2 rater scores, or fewer than 8 detected beats |

Beats flagged `uncertain` stay in the primary analysis. They are dropped only in a sensitivity analysis.

### 3.4 Timing error and scatter
- **Error per matched beat:** e = t − t_ref, in ms on the session clock. `t` comes from `beats.csv` and is **already bias-corrected** by replay (`--bias file`). Never subtract the bias a second time; `tRaw` is used only in §3.2 (D9).
- **SD_p,s** = `np.std(e_common, ddof=1)`, pooled over that person's clean trials, around **the person's own mean**. Pooling keeps between-condition offsets (legato vs marcato) inside the scatter, as PLAN.md intends ("no per-articulation correction").
- **The shift-invariance point:** SD ignores the bias. The bias changes only *which* beats fall inside ±70 ms.
- **Secondary, reported only:**
  - (i) each system's own matched set;
  - (ii) robust scale 1.4826·MAD;
  - (iii) without `uncertain` beats;
  - (iv) `cam30` vs `fused30`;
  - (v) RMSE around 0 after the tuning bias (includes each person's own bias; the honest "live" accuracy);
  - (vi) mean within-trial SD;
  - (vii) noise-corrected ratio √((SD_f² − σ_ref²)/(SD_c² − σ_ref²)), using σ_ref from §2.6;
  - (viii) fused vs hand IMU alone, as a non-inferiority description.

### 3.5 F1
F1 = 2TP / (2TP + FP + FN) at ±70 ms after the bias. It is computed per participant on pooled counts, never as an average of trial F1s.

A test asserts that `F1 == mir_eval.beat.f_measure` (seconds, window 0.07) to 1e-12 on random cases.

The **free extra analysis**: for matched camera–IMU pairs, the gap (raw t_cam − raw t_imu) by articulation goes in figure F9.

---

## 4. H1 and H2

### 4.1 H1 — the decision and the test
- **Hypothesis as tested:** SD_fused60 < SD_cam60, one-sided, paired over test participants.
  - The camera is the native ~60 fps stream. If the webcam won't lock at 60 fps, use its native rate and report it.
- **Why not test against 0.60:**
  - The scientific null is "the sensor doesn't help", and Holm needs that p-value.
  - A failed test against 0.60 can't tell "no help" from "helps by 35%".
  - In simulation, the test against 0.60 had 0.17 power at a true 50% cut.
  - Reference noise (annotation error and sync offsets common to both systems) inflates both SDs, so the observed ratio sits above the true one: true 0.40 shows as about 0.46 (§7). The 40% claim is reported as an estimate against a target.
- **Statistic:** d_p = ln SD_p,fused − ln SD_p,cam.
- **Test:** exact sign-flip permutation of mean(d), over all 2^n patterns. It is valid with no normality assumption, it handles any n, and the smallest p at n = 12 is 1/4096. The sum of d² is the same under every sign flip, so the mean and the paired t give the *same* ordering. This is the exact version of a paired t-test on log SD.
```python
p = stats.permutation_test((d,), np.mean, permutation_type="samples",
                           alternative="less", n_resamples=np.inf).pvalue   # exact
```
- **Estimate:** geometric-mean ratio GMR = exp(mean d), with a 95% CI of exp(mean d ± t₀.₉₇₅,ₙ₋₁·sd(d)/√n). This t interval had 0.95 coverage in simulation; the percentile bootstrap had 0.90.
- **40% target:** "met" if the CI upper limit is below 0.60; "consistent" if the point estimate is at most 0.60; "not met" otherwise.
- **Reported cross-checks (not used for Holm):** paired t on log SD, and exact Wilcoxon signed-rank (`stats.wilcoxon(d, alternative="less", method="exact")`).

### 4.2 H2
- **Statistic:** d_p = F1_fused60 − F1_cam60 in the occlusion trials.
- **Test:** exact one-sided sign-flip, `alternative="greater"`. It handles d = 0 ties naturally (a zero flips to a zero), which matters if both systems score 1.0.
- **Estimate:** mean d with a 95% t CI, plus the count of people where fused ≥ camera.
- **Secondary:** F1 restricted to beats hidden from the webcam. A person marks the board-in-front intervals on the raw webcam video, without overlays.
- **The real H2 risk is not power.** The risk is Fusion A step 4: if MediaPipe is confident but wrong during occlusion and shows "no downstroke", fusion rejects true IMU beats. Test that on pilot occlusion trials before the freeze.

---

## 5. H4 and the rest of RQ3

### 5.1 H4
- **Clip:** participant × clip type, with types {4/4 legato 60, 4/4 marcato 120, 3/4 legato 120, crescendo 4/4 90}.
- **x** = median ictus sharpness S over the clip's counted beats. S uses the hand IMU's a_peak and the camera's stroke height A in metres (fused).
- **y** = mean of the raters' ictus-clarity scores, first showing only.
- **Statistic:** ρ_strat = the mean over the 4 clip types of Spearman(x, y) across test participants. This is still clip by clip, as PLAN.md §13.5 says, but it compares people *within the same exercise*. Without ties it equals the pooled correlation of within-type ranks.
  - Why stratify: with no person-level association at all, a shared legato→marcato effect gave a pooled ρ of 0.21, and the naive test rejected 41% of the time (§7).
- **p-value:** one-sided person-level permutation. Shuffle which participant's 4 ratings go with which participant's 4 sharpness values (whole profiles move; clip types stay aligned). Use 100,000 seeded permutations; p = (1 + #{ρ* ≥ ρ_obs})/(1 + P). Under H0 the type I error was 0.037–0.06 (Monte Carlo noise around 0.05).
- **CI:** cluster bootstrap. Resample participants with replacement, B = 10,000, re-rank within type each time, percentile 95%. Coverage was 0.94–0.96; CI width at n = 12 was about 0.5.
- **Missing clips:** NaN; each type's ρ uses the people present.
- **Also reported, not tested:**
  - the pooled 48-clip ρ with a cluster bootstrap CI;
  - the four per-type ρ's;
  - the person-mean ρ (n = 12);
  - ρ_strat using camera-only sharpness (acceleration from the camera track), which ties RQ3 back to the sensors.
```python
def strat_rho(wx, wy):                       # wide tables: rows = participants, cols = clip types
    return np.nanmean([stats.spearmanr(wx[c], wy[c], nan_policy="omit").statistic for c in wx])
def person_perm_p(wx, wy, n_perm, rng):
    obs = strat_rho(wx, wy); hits = 0
    for _ in range(n_perm):
        hits += strat_rho(wx, wy.iloc[rng.permutation(len(wy))].set_axis(wy.index)) >= obs - 1e-12
    return obs, (1 + hits) / (1 + n_perm)
```
(Vectorise it with ranks for speed, as in `sim_h4.py`. The loop above is the readable reference version and doubles as a test.)

### 5.2 The other two pairs (reported with CIs, not tested)
- Tempo control vs beat-interval scatter (SD of IBIs after a linear detrend ÷ mean IBI). Expected negative.
- Pattern accuracy vs DTW pattern distance. Expected negative.
- Same statistic and cluster-bootstrap CI as H4.
- *Reconciled (D33):* the tempo pair is secondary. The pattern pair and the combined score (§5.3) are pre-registered as exploratory, "if completed": if the pattern templates or DTW (05 F6) aren't ready by the June run, they are reported later or not at all, without a deviation.

### 5.3 Combined score vs overall rating
- Features: sharpness, beat-interval scatter and pattern distance. These have a clear "better" direction on every clip.
  - Rebound and size are left out: more is not always better (legato), and size exists only for the crescendo clip.
- Z-score each feature **within clip type on the test set**.
  - It uses no ratings, so it adds no optimism.
  - The tuning set's 4 people can't give a stable SD.
- Sign-align so that higher = better (+S, −scatter, −distance). Winsorise each z at ±3, then average the three.
- Correlate the result with the overall rating using ρ_strat and a cluster-bootstrap CI.
- If a feature fails the reliability rule, drop it from the combined score. The rule is pre-registered verbatim (D32):
  - **Rule:** ICC(A,1) (two-way, absolute agreement) between take 1 and take 2 of the two repeated core trials (D13), per condition, averaged over the two conditions ([part 05](05-features.md) §4); keep the feature if the mean is ≥ 0.5. Odd-vs-even-bar split-half (Spearman–Brown) is reported next to it, not used for the decision, because it overstates reliability;
  - it is computed on **all** participants, by `run_test_set` itself, at the start of the `ratings` stage, **before** any rating is read, so it is blind to ratings;
  - it has no tunable parts, so it does not need to be frozen ahead;
  - **the H4 feature (S) is never dropped.**

### 5.4 Rater reliability
- **Design:** 2–3 raters rate **all 16 people's clips** (64 clips) plus 8 repeats, about 2.5 h per rater plus 1 h of training. H4 uses test clips only; ICCs use all first showings.
  - Each rater gets their own seeded random order.
  - The 8 repeats are the same clips for all raters, placed in the second half, at least 20 clips after the first showing.
- **Inter-rater, per item:**
  - **ICC(2,1)**: two-way random, absolute agreement, single rater. "Would another teacher give the same score?" The raters are a sample of possible teachers, and absolute agreement is the stricter standard (Koo & Li 2016).
  - **ICC(2,k)**: the reliability of the mean rating we actually correlate.
  - Both come with 95% CIs from pingouin. Clips are nested in people, so the CIs are a little optimistic; say so.
- **Intra-rater:** per rater on the 8 repeats × 7 items: % exact, % within 1 point, and mean |difference|. Pooled ICC(2,1) between first and second showings.
- Validation script: every cell is an integer 1–5, every clip is present, and raters can't see the key.

### 5.5 "Teachers' agreement is the ceiling"
1. **Human benchmark.** For each rater r: ρ_strat(rater r, mean of the other raters) next to ρ_strat(sharpness, mean of the same other raters), with cluster-bootstrap CIs. The system is "about as good as one more teacher" if its ρ falls inside the raters' range. With 2 raters, this is rater 1 vs rater 2 and sharpness vs each.
2. **Attenuation.** The best correlation any feature could reach with the mean rating is about √ICC(3,k). Use consistency here, because Spearman ignores rater offsets. Report ρ_strat/√ICC(3,k) as a description only.

---

## 6. Holm across H1–H4 (α = 0.05)
```python
def holm(p, alpha=0.05):                     # p: {"H1":..,"H2":..,"H3":..,"H4":..}, all one-sided
    names = sorted(p, key=p.get); m = len(names); out = {}; adj_max = 0.0; still = True
    for k, h in enumerate(names):
        adj_max = max(adj_max, min(1.0, (m - k) * p[h]))
        still = still and p[h] <= alpha / (m - k)
        out[h] = {"p": p[h], "p_holm": adj_max, "reject": still}
    return out
```
**Example:** H1 = 0.0004, H2 = 0.003, H3 missing (entered as 1), H4 = 0.03. Then H1 and H2 are rejected, and H4 is **not** (adjusted 0.06). statsmodels' `multipletests(method="holm")` gives the same result, and it serves as the test oracle.

- **Missing H3:** H3 enters as p = 1 and the family stays at 4. That costs H4 at most one Holm step: its best possible threshold becomes 0.025 instead of 0.05. Shrinking the family to 3 after seeing the data would be a post-hoc relaxation.
- **Input:** Student A's `results/test/H3.json` = `{test, p_one_sided, statistic, estimate, ci, n, method, commit}`.
- **`--stage holm`** runs once all four files exist, or after the pre-registered date (15 May), with H3 = 1 if it is still missing.

---

## 7. Checking PLAN.md's numbers (simulations: `sim_h1.py`, `sim_h2.py`, `sim_h4*.py`)

**Assumptions, all stated in the pre-registration:**
- 96 clean reference beats per person (4 trials × 24).
- Camera SD log-normal around 20 ms (about 15–26 ms across people). Fused SD = R × camera, with ±0.2 log-spread between people.
- Shared by both systems: annotation noise 3 ms and a per-trial sync offset of 1.5 ms.
- Per-trial condition offsets: camera 3 ms, IMU/fused 4 ms.
- Misses: 2% camera, 1% fused.

**(a1) Precision of one participant's SD (95% half-width):**

| True camera / fused SD (ms) | Observed camera ± | Observed fused ± | Observed ratio vs true |
|---|---|---|---|
| 15 / 6 | 15.6 ± 2.2 | 7.6 ± 1.8 | 0.49 vs 0.40 |
| 20 / 8 | 20.3 ± 2.9 | 9.2 ± 1.7 | 0.46 vs 0.40 |
| 25 / 10 | 24.6 ± 3.5 | 11.0 ± 1.9 | 0.45 vs 0.40 |

So PLAN.md's "hundreds of beats, about ±6 ms" should read: **"about 96 clean beats per person (140 including occlusion trials), so each person's scatter is known to about ±2–3.5 ms."**

**(a2) H1 power, n = 12** (n = 18 in brackets), 1,000 runs each:

| True ratio | Observed ratio | Sign-flip power α=.0125 (Holm worst) | α=.05 | Test vs 0.60, α=.0125 | P(CI upper < 0.60) |
|---|---|---|---|---|---|
| 1.0 | 1.00 | 0.011 (type I) | 0.045 | 0 | 0 |
| 0.9 | 0.92 | 0.19 [0.34] | 0.43 [0.58] | 0 | 0 |
| 0.8 | 0.82 | 0.73 [0.93] | 0.92 [0.98] | 0 | 0 |
| 0.7 | 0.73 | 0.99 | 1.00 | 0 | 0 |
| 0.5 | 0.55 | 1.00 | 1.00 | 0.17 | 0.25 |
| 0.4 | 0.46 | 1.00 | 1.00 | 0.95 | 0.99 |

- **Type I error at α = .05:** sign-flip 0.045, t 0.045, Wilcoxon 0.042, percentile bootstrap **0.069**.
- **95% CI coverage:** t 0.95; bootstrap 0.90–0.92.
- **A better baseline:** with a camera SD of 12 ms and fused 8 ms (true ratio 0.67, observed 0.74), power is still 0.99, but the 40% target is never "met".

**Verdict:** H1 is well powered for any real improvement of 25% or more. The "≥ 40%" wording is only safe if the true cut is about 55% or more, so phrase it in the proposal as an expectation, not the test.

**(a3) H2** (48 occlusion beats per person; 40% hidden; camera FP 0.15 per hidden beat): a mean F1 gain of 0.03 already gives power 0.94 at α = .0125. Power is not the problem; fusion gating is (§4.2).

**(b1) Fisher-z check of PLAN.md** (95% CI for r with n people):

| n | r | Pearson 1/(n−3) | Spearman, Bonett–Wright (1+r²/2)/(n−3) |
|---|---|---|---|
| 12 | 0.6 | **0.04–0.87** ✓ | −0.02–0.89 |
| 18 | 0.6 | **0.18–0.83** ✓ | 0.14–0.85 |
| 12 | 0.4 | −0.23–0.79 | −0.25–0.80 |

PLAN.md is right for Pearson at one value per person. For Spearman the interval is slightly wider, and at n = 12 it includes 0. The 4-clips-per-person design is what rescues H4.

**(b2) H4 with clustered clips:**
- Model: 12 or 18 people × 4 clips; 3 raters with integer scores 1–5; person share of clip quality w = 0.5.
- Statistic: ρ_strat with a person-permutation p.
- Power at each Holm level α = .05 / .025 / .0167 / .0125:

| ρ | n = 12 | n = 16 | n = 18 |
|---|---|---|---|
| 0.3 | 0.59 / 0.46 / 0.40 / 0.36 | 0.70 / 0.60 / 0.54 / 0.51 | 0.76 / 0.67 / 0.59 / 0.55 |
| 0.4 | 0.79 / 0.66 / 0.59 / 0.55 | 0.92 / 0.85 / 0.80 / 0.76 | 0.93 / 0.89 / 0.85 / 0.81 |
| 0.5 | 0.96 / 0.90 / 0.87 / 0.83 | 0.98 / 0.96 / 0.94 / 0.93 | 0.99 / 0.98 / 0.98 / 0.97 |
| 0.6 | 0.99 / 0.96 / 0.95 / 0.94 | 1.00 / 0.99 / 0.99 / 0.99 | 1.00 |

- **Other methods:**
  - The person-mean Spearman (n = 12) had power 0.56–0.73 at ρ = 0.4, which is worse.
  - The naive pooled 48-clip p-value gave a type I error of 0.11–0.15 when both measures have person-level structure.
- **CI at n = 12:** about ±0.25. For example, ρ = 0.6 gives [0.26, 0.77] and ρ = 0.4 gives [0.08, 0.63]. These numbers are **model-dependent**: if a person's 4 clips are near-copies, the width moves back towards PLAN.md's one-per-person interval.
- **Verdict:** H4 is adequate if ρ ≥ 0.5. If ρ is about 0.4, push recruiting towards 18 tested people.

---

## 8. Pre-registration and freeze

### 8.1 What to write on OSF (OSF Preregistration template **(verify current name)**), late March, before the first study session
1. Title, authors, date, and the repo commit at tag `prereg-v1.0`.
2. RQ1–RQ3, and H1–H4 in the exact wording of §4–5: direction, one-sided, systems compared (`cam60` vs `fused60`). H3 in Student A's wording.
3. **Design:** within-subject; all systems computed offline from the same recordings; trial list and random order (seeded per participant); metronome on for 12 beats, off for 12; the occlusion procedure.
4. **Sample:**
   - 16 committed (6 experienced, 10 beginners), at most 24. Stop on 30 April or at 24 people, never based on results.
   - **Tuning allocation (D24, M11):** before `prereg-v1.0`, a seeded script draws the tuning **positions** in enrolment order within each group: 2 of experienced #1–#3 and 2 of beginners #1–#4 (for example experienced #1 and #3, beginners #2 and #4). The positions are printed in the OSF text itself, not only as a hash, and committed as `study/allocation.json`. P-codes are given in order of each person's session, so a position maps to exactly one code. `tools/replay` refuses every `P\d\d` that `allocation.json` doesn't list as tuning, before `study-v1.0` exists, unless given `--qc-only`.
5. **Measures, verbatim:**
   - the reference beat definition (PLAN.md §10);
   - each detector's beat definition with `ALGORITHM_VERSIONS`;
   - timing error, SD and the shift-invariance note; matching (Hungarian, ±70 ms, don't-care prep/cutoff); F1;
   - bias learning (§3.2);
   - features with formulas and filter settings (S: the 20 Hz filter; stroke height in metres);
   - the rubric with anchors at 1, 3 and 5; the clip list.
6. **Ground truth:** tracker proposals, blinded checking, 15% blind double-marking, the agreement metric and target, and the promise that annotations are frozen before comparisons.
7. **Ratings:** raters, training, blinding, blur/mute/shuffle, repeats, rating order.
8. **Analysis:** for each test, the statistic, test, CI method and α; Holm with the missing-H3 rule; the 40% target rule; the secondary list (§3.4, §5.2–5.5) as "reported with CIs, not tested"; exploratory items (RQ4, the beat-point gap).
9. **Exclusions:** the table in §3.3, plus "system failures are never excluded".
10. **Deviation and rerun policy:** every deviation goes in the report's deviations table; reruns follow §8.3.
11. **Attachments:** the §7 power tables and script; a zip of the tagged code (`git archive`); the full pipeline output on synthetic data; the rubric; the phone check.
12. **Addendum A** (by end of May, before scoring any test participant): the `study-v1.0` commit hash, `study.json`, `replay_profile.json`, `bias_v1.json`, θ and `winFracOfIbi`.
13. **Addendum A2** (before `--stage ratings`, so before any rating is unsealed): the `features-v1.0` commit hash (D32).
14. **Addendum B** (before `--stage timing`): `annotations_manifest.sha256`.

Is a timestamped addendum after tuning honest? Yes: the tuning *procedure* is pre-registered, and its outputs are posted before any test data are scored.

### 8.2 What `study-v1.0` freezes
`study/config/study.json`, `study/config/replay_profile.json`, `bias_v1.json`, `src/core` (with `ALGORITHM_VERSIONS`), `tools/replay`, and `analysis/`. The feature code (`src/core/features/`, `docs/features.md`) is frozen separately as `features-v1.0`, which may come later but must come before `--stage ratings` (D32). It also writes `study/config/frozen.sha256`, the hashes of those files.

### 8.3 The guarded run
`python -m analysis.run_test_set <data_dir> --stage timing|ratings|holm [--rerun "reason"]`

It refuses to run unless all of these hold:
1. HEAD is the commit of tag `study-v1.0` (`git rev-parse HEAD` equals `git rev-parse study-v1.0^{commit}`). With `--rerun`, HEAD may instead be the commit of the **newest** `study-v1.*` tag (for example `study-v1.1`), and the run logs a deviation that names both tags.
2. `git status --porcelain` is empty.
3. The frozen hashes match.
4. For `timing`: `annotations-v1.0` exists and the manifest matches the files.
5. For `ratings`: `features-v1.0` exists and its hashes in `frozen.sha256` match (D32); every rater file validates and the key exists. The reliability rule (§5.3) runs first, before any rating file is opened.
6. `<data_dir>/results/test/<stage>.lock` does not exist.

On success it writes the lock file (UTC time, commit, data-manifest hash, `pip freeze` hash) and then the results.

With `--rerun`:
- the first results stay the primary results;
- the new output goes to `results/test/<stage>-rerun-N/`;
- the reason is appended to `results/test/RERUN_LOG.md`, which becomes a reported deviation.

A real bug fix means: fix it, tag the next `study-v1.*` (for example `study-v1.1`), rerun with `--rerun "reason"` (the guard accepts the newest `study-v1.*` tag only together with `--rerun`), and report both results. Student A can reuse this guard for H3.

**Done when:** pytest proves that a second run without the flag exits non-zero and changes no file.

---

## 9. Figures and tables (all made by `python -m analysis.run_all`)

| ID | Content | Function in `figures.py` | Stage |
|---|---|---|---|
| F1 | Phone check: Δpts histogram; LED fit residuals per trial | `fig_sync()` | pilot+ |
| F2 | Annotation agreement: Δ frames histogram, within-1 % | `fig_annotation_agreement()` | test |
| F3 | Timing errors per participant and system (strip plots, bias marked) | `fig_timing_errors()` | test |
| F4 | **H1:** paired SD slope chart (cam60 → fused60), plus a GMR forest with CI and the 0.60 line; cam30/fused30 inset | `fig_h1()` | test |
| F5 | **H2:** paired occlusion F1 | `fig_h2()` | test |
| F6 | **H4:** sharpness vs mean ictus rating, faceted by clip type | `fig_h4()` | ratings |
| F7 | RQ3 pairs plus the combined score, ρ_strat with CIs, against the rater benchmark band | `fig_rq3()` | ratings |
| F8 | ICC(2,1) and ICC(2,k) per rubric item with CIs | `fig_icc()` | ratings |
| F9 | Camera vs IMU beat-point gap by articulation | `fig_beatpoint_gap()` | test |
| F10 | Power curves (§7) for the proposal and the pre-registration | `fig_power()` (from `sim/power.py`) | now |
| T1 | Participants (group, age band, handedness) | `tab_participants()` | test |
| T2 | Data quality: frame drops, IMU loss, sync residuals, every exclusion with its reason | `tab_quality()` | test |
| T3 | **H1–H4:** estimate, CI, p, Holm p, decision | `tab_hypotheses()` | holm |
| T4 | Per system: bias, SD, robust SD, RMSE, F1 clean/occlusion, n beats | `tab_timing()` | test |
| T5 | All RQ3 correlations (strat, pooled, per type, camera-only S), benchmark, disattenuated | `tab_rq3()` | ratings |
| T6 | ICC per item; intra-rater repeat agreement | `tab_icc()` | ratings |
| T7 | Deviations and reruns | `tab_deviations()` | all |

Output: SVG and PDF in `<data_dir>/report/figures/`, CSV in `<data_dir>/report/tables/`. Use one colour per system, the same across all figures.

---

## 10. Steps, schedule, hours

> **Schedule.** The months in this section are the council draft. **The schedule that counts is [README §6](README.md#6-milestones)**, which moves S1, S4, S4b, S6 and S5 after the pilot and sets the freeze tags (D17, D30). The hours and "Done when" criteria still apply.

March can't hold all of this next to S6 (fusion). **What moves:** the synthetic-data parts start in February, the rating pipeline moves to April, and the test-set run is split into stages. As an option, Student A could take ST5–ST6 (phone check and LED sync), since those use their hub LED and clock fit.

| Step | When | Hours | Done when |
|---|---|---|---|
| ST1 Package skeleton, pinned venv, `synth.py`, pytest | Feb wk3 (alongside S3–S4) | 4 | Fresh venv on both laptops; `run_all --subset synthetic` writes every table |
| ST2 `match.py`, `metrics.py` | Feb wk4 | 4 | 0 mismatches vs mir_eval in 3,000 cases; F1 equals mir_eval to 1e-12; synthetic SD 20 ms recovered to within ±3 ms |
| ST3 `stats.py` | Feb wk4–Mar wk1 | 5 | Sign-flip equals scipy exactly; ICC equals pingouin and the hand formula; Holm equals statsmodels; permutation type I 0.05 ± 0.015 on 2,000 null runs |
| ST4 `sim/power.py` → F10 | Mar wk1 | 3 | Reproduces §7 within ±0.02 with the fixed seeds |
| ST5 `video.py` + phone check | Mar wk1 | 4 | §2.1 checks 1–4 pass and are filed |
| ST6 `sync.py` | Mar wk1–2 | 5 | Synthetic flashes exact; bench RMS ≤ 1.5 ms; ppm check works |
| ST7 `reftrack.py` | Mar wk2 | 4 | ≥ 90% of proposals within ±2 frames on a self-recorded clip |
| ST8 `annotate.py` + double-mark + agreement | Mar wk2–3 | 8 | ≤ 6 min per trial; resume test; blindness test; pilot within-1 ≥ 90% |
| ST9 Pilot end-to-end (2–3 people) | Mar wk3 | 4 | `run_all <pilot>` makes every F/T; fusion occlusion check (§4.2) |
| ST10 OSF text + `prereg-v1.0` | Mar wk4 | 6 | Submitted before session 1 |
| ST11 Tuning annotation, bias, `study-v1.0`, Addendum A | Apr wk1–2 | 3 | `bias_v1.json` committed; OSF addendum timestamped before any test scoring |
| ST12 Annotation of all participants (both students) | Apr | **≈15 total, ~8 each** | 2,300 beats at ~15 s each = 9.6 h; LED confirm + ROI setup 1.6 h; blind 15% double-mark ≈ 3 h; plus decode waiting. PLAN.md's 10–15 h is right only at its top end. |
| ST13 `clips.py`, rater sheets, ICC/RQ3 on synthetic ratings, `run_test_set` guard | Apr wk3–4 | 6 | Clips out to raters by ~1 May; guard tests pass |
| ST14 `--stage timing` → `ratings` → `holm`; report figures | May wk1–3 | 6 | T3 filled; every figure rebuilt by one command |

**Student B total:** about 62 h of building, plus about 8 h of annotation. Ratings arriving by about 15 May is the critical path for H4. Get rater commitments in March.

---

## 11. Interfaces and open questions

### (a) What this part needs from other parts
1. **Logger** (`session.json`):
   - participant code, group, beat hand;
   - the trial list `[{id, meter, bpm, articulation, kind: core|fast|crescendo|occlusion|falsebeats, annotated, clip, order}]`;
   - segment lengths and shoulder width in metres; the actual camera fps.
2. **Logger** (`events.jsonl`):
   - `trial.start` / `trial.end` `{trial, t, …}`;
   - `led.flash` `{k, t, trial, n, train, tHubUs}` with `t` already on the session clock.
3. **Replay:**
   - one file per variant, `replay/<P>/<variant>.beats.jsonl`, for `cam60|cam30|imu|fused60|fused30`, as BeatEvents with `algo@version`;
   - `cam30` from the offline 30 fps reprocessing (`frames.d30e.jsonl`; MediaPipe re-run on every other frame by time, [part 01](01-camera.md) §7.5), `cam60` from `frames.full.jsonl`;
   - fusion reads `study/config/bias_v1.json`;
   - deterministic output; data replayed in arrival order, including dropouts.
4. **Features (core):** per trial, `features.json` with `sharpness_median` (fused), `sharpness_cam_median`, `ibi_cv_detrended`, `pattern_dtw`, `n_beats`, plus per-beat values and the algorithm version.
5. **Student A:**
   - the 3-flash irregular trains at every trial start and end (§2.3), with hub µs logged;
   - the LED test session for the phone check;
   - `results/test/H3.json` in the §6 format, produced under the same guard.
6. **Both students:** rater recruitment by March; rating CSVs in the format `clip_code,item,score`; the clip key kept away from the raters.

### (b) What this part provides
- The `analysis/` package and its CLIs: `run_all`, `annotate`, `run_test_set`, `sim/power`.
- The annotation format (§2.5) and `study/annotations_manifest.sha256`.
- **`study/config/bias_v1.json`**, consumed by Fusion A step 1 and by replay.
- `study/config/study.json`: windows, thresholds, seeds, trial roles.
- `results/test/{H1,H2,H4}.json`, the Holm table T3, F1–F10 and T1–T7.
- The RQ1/RQ3 pre-registration text and the power appendix.
- The guard script, which Student A can reuse.

### (c) Open questions and disagreements with PLAN.md
1. **§3 "hundreds of beats … ±6 ms" is wrong.** About 96 clean beats per person feed H1; precision is ±2–3.5 ms (§7 a1).
2. **§3/§10 bias wording.** The SD is unchanged by bias subtraction. Say "scatter around each person's own average", and report RMSE separately.
3. **H1 tests "fused < camera", not "≤ 0.60".** The 40% is an estimate against a target. Observed ratios sit above true ones because of shared reference noise (0.40 → 0.46). Consider wording the abstract as "we expect roughly a 40–60% cut".
4. **H4 is stratified by clip type, with a person-permutation p.** This changes PLAN.md's "clip by clip" pooled ρ into a within-exercise version. The lead must accept or reject it. The pooled ρ stays as a descriptive number.
5. **§13.6 "bootstrap over people" for tests.** Not at n = 12 (type I 0.069, coverage 0.90). Use exact sign-flip and permutation tests for p-values, and the bootstrap only where it covers (H4).
6. **H4 power at n = 12** is 0.55–0.79 if ρ = 0.4. Recruiting towards 18 test people matters for RQ3 far more than for RQ1.
7. **The missing-H3 rule** (p = 1, family of 4) must be written into the OSF text.
8. **The tuning set must be "random among the first enrolled"**, or the freeze slips to May.
9. **The §11 "drop features with ICC < 0.5" rule** has no data source or timing. *Reconciled (D32):* ICC(A,1) on the D13 repeats ≥ 0.5, on all participants, computed by `run_test_set` at the start of the ratings stage, blind to ratings; split-half is reported only; the H4 feature is exempt.
10. **The phone must not see the laptop screen** in study sessions (unlike the §1.1 pilot figure), and audio stays muted.
11. **A single "100 ms flash" (§9) gives no residual check.** Use 3-flash trains at start and end.
12. **Raters rate all 16 people + 8 repeats** (about 2.5 h each). Budget the $60 thank-you accordingly.
13. **Resolved:** `smoothLandmarks` is `false` everywhere, and `cam30` re-runs MediaPipe on decimated video ([part 01](01-camera.md) §4, §7.5). The original concern: `cam30` made by dropping logged landmark frames would keep MediaPipe's 60 fps temporal smoothing. That is an approximation of a real 30 fps camera, so label it that way, or re-run MediaPipe on decimated `video.webm` if time allows.
14. **H2's real threat is fusion gating under confident-wrong occlusion** (§4.2), not sample size. Check it on pilot data before the freeze.
15. **Shared-contract additions:**
    - a variant label (`cam60`, `cam30`, `fused60`, `fused30`), either as separate files or `meta.variant`;
    - `train`, `k` and `tHubUs` on `led.flash` events (adopted in [part 03](03-logger-replay.md) §1.5);
    - new data-folder subfolders `phone/`, `replay/`, `annotations/`, `annotations_double/`, `ratings/`, `clips/`, `results/`, `report/`;
    - a repo-root `study/` folder for frozen config and manifests.
