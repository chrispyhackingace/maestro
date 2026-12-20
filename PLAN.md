# Maestro: Research and Build Plan (MIT THINK 2027)

*Written 2026-12-20. Six specialist reviewers each read the repo and the THINK materials: hardware, sensor fusion, experiment design, conducting teaching, software, and a THINK proposal reviewer. A seventh reviewer then tried to break the combined draft, and this version includes those fixes. Anything marked **(verify)** could not be confirmed and must be checked before it goes into the proposal.*

**How to use this file:**
- **Part 1** (§0–§6) is what you need before the deadline: research questions, proposal notes, budget, risks and questions for your advisor.
- **Part 2** (§7–§16) is the detailed build and study plan for January onward. You don't need to read it before submitting.

---

# Part 1: Before the deadline

## 0. The short version

**The THINK application is due Thursday 1 January 2027, 11:59 pm ET.** Submit on 31 December. Source: the THINK guidelines PDF, checked 2026-12-20; re-check the date yourself.

**The project in one sentence:** does adding wearable motion sensors to a webcam make an automatic conducting coach measure beginners more accurately than the webcam alone?

**Decisions in this plan:**
1. **Lead with the research question, not the app.** The app is how the results reach beginners.
2. **Three IMUs, all on the conducting (beat) arm:** back of the hand, lower forearm, upper arm. This follows Prof. Zhang's advice and the hardware you already own. The other hand is tracked by camera only. Change "two IMUs" to three everywhere.
3. **Two boards on the arm, one plugged into the laptop.**
   - The forearm XIAO reads the hand and forearm IMUs.
   - The upper-arm XIAO reads the upper-arm IMU.
   - Both send wirelessly (ESP-NOW) to the third XIAO, which plugs into the laptop.
   - No Arduino Nano, STM32 or new sensors are needed.
4. **Use accelerometer + gyroscope only.** Skip the magnetometer (indoor metal distorts it) and the barometer (it can't measure arm height).
5. **Record everything raw once, then compare configurations offline on the same recordings.**
6. **The reference for beat timing is 240 fps phone slow-motion video, marked by hand.** Not the metronome, and not one of the sensors being tested.
7. **Fix the hand mapping first.** The app beats time with the *left* hand and cues with the *right*. Standard conducting is the reverse (§7).
8. **Keep the scope small enough to finish in one semester (§13).** The study is 16 people, about 60 minutes each, four pre-registered tests. Anything more is a bonus.

## 1. Checklist for 20–31 December

- [ ] **Dec 20–21:** confirm **both** of you are eligible (THINK requires full-time high-school students with **permanent US residence**).
- [ ] **Dec 20–21:** send Prof. Zhang the questions in §6, starting with the urgent ones: mentor name and affiliation, and IRB. Ask for answers by **Dec 27**.
- [ ] **Dec 21:** email think@mit.edu with three questions:
  - Are there any rules for studies with human participants?
  - Do figures count toward the 10 pages?
  - Can participant gift cards be reimbursed?
- [ ] **Dec 21–24:** write the proposal using the page map in §5.2.
- [ ] Abstract under 250 words. The suggested one (§5.3) is 223 by `wc -w`.
- [ ] System diagram (§8) and the timing calculation (RQ1 in §3).
- [ ] About 12 references (§5.7).
- [ ] Budget table with real supplier links and prices (§5.5).
- [ ] **Optional pilot figure, Dec 22–26 (§1.1).**
- [ ] **Dec 27–29:** revise the four short answers (§5.4). Your partner and Prof. Zhang read the whole proposal.
- [ ] **Dec 30:** format check:
  - 12-pt Times New Roman or Arial
  - **double spaced (1.5 is not allowed)**
  - 1-inch margins
  - **at most 10 pages**
  - APA references
- [ ] **Dec 31: submit.**

### 1.1 Optional pilot figure (only if it doesn't threaten the deadline)
You need no new hardware for this.
1. Run the existing app.
2. Place the 240 fps phone so it sees **both** your conducting hand and the laptop screen showing Maestro's beat flash.
3. Conduct 4/4 at 60, 90 and 120 BPM.
4. In the slow-motion video, count frames from the bottom of each stroke to the flash, for about 10 beats per tempo.
5. Plot it.

This shows Maestro's real end-to-end delay (camera + processing + display) and its jitter. That is the problem the sensors are meant to fix. A software simulation already suggests the delay is about 110 ms at 30 fps (§7). One honest measured figure beats a page of promises.

## 2. Plain-language summary

Maestro is a program that helps beginners practise conducting. A webcam watches the conductor, and Google's MediaPipe finds the body and hand positions in each video frame. A webcam takes only about 30 pictures a second, so a fast downbeat can happen between two pictures, and the hand can blur or be hidden.

Motion sensors (IMUs) strapped to the arm measure acceleration and rotation more than 200 times a second, and they work even when the camera can't see the hand. They can't tell where the hand is in space, though, and their readings drift. The camera and the sensors are good at different things.

We will build three small wireless sensors, line their data up in time with the camera, and test whether the combination:
- finds beats more accurately;
- tracks the arm when the camera loses it;
- judges technique more like a real conducting teacher.

We check the results against slow-motion video, and against teachers who don't know which system produced what.

**Glossary**
- **IMU:** inertial measurement unit, a small chip that measures acceleration (accelerometer) and rotation speed (gyroscope).
- **9-axis:** 3 accelerometer + 3 gyroscope + 3 magnetometer axes.
- **Ictus:** the exact moment of a beat, the "click" at the bottom of the stroke.
- **IBI:** inter-beat interval, the time between two beats.
- **Jitter / SD:** how much timing errors scatter around their average. SD is standard deviation.
- **Bias:** the average timing error. If a detector is always 20 ms late, subtract 20 ms and the bias disappears; scatter can't be fixed that way.
- **F1:** one score combining missed beats and false beats (1.0 = perfect).
- **Tolerance window:** how close a detected beat must be to the true one to count as correct (e.g. ±70 ms).
- **Pre-register:** write down your hypotheses and analysis on a public site (OSF) *before* collecting data, so you can't change them after seeing results.
- **Held-out / tuning participants:** you adjust settings using a few "tuning" people, then test once on everyone else.
- **Spearman ρ:** a correlation based on rankings (−1 to 1).
- **ICC:** a standard measure of how well raters agree (0 to 1).
- **Holm correction:** a rule that makes each test stricter when you run several, so you don't get lucky "significant" results by chance.
- **Bootstrap:** estimating uncertainty by resampling your participants many times.
- **ESP-NOW:** a fast, low-delay wireless protocol built into ESP32 chips.
- **Web Serial:** lets a web page in Chrome or Edge read a USB device.
- **Latency:** delay.

## 3. Research questions

These follow your partner's question (*can AI judge whether conducting is correct, and does adding sensor data make it more accurate than a camera alone?*) and the advisor's three-IMU design.

**Systems compared** (all computed from the same recordings):
- **Camera:** webcam + MediaPipe only. Tested at 60 fps, and also at 30 fps by dropping every other frame, because most laptops have 30 fps webcams.
- **Hand IMU:** the hand sensor only.
- **Camera + hand IMU:** the fused version.
- **Arm chain:** upper-arm + forearm IMUs, giving arm angles and wrist height.

### RQ1: Beat timing (the headline question)
> **Does adding a hand IMU to a webcam make beat detection more precise and more reliable than the webcam alone, including when the hand is hidden?**

- **Main measure:** for each participant, the scatter (SD) of timing errors against the hand-marked 240 fps reference. Measure it after subtracting each system's average delay (bias), which is learned on the tuning participants only.
- **Second measure:** F1 within ±70 ms in trials where the hand is really hidden.
- **Hypothesis:** camera + hand IMU cuts timing scatter by **at least 40%** compared with camera alone, and finds more beats when the hand is hidden.
- **Physics argument for the proposal:**
  - At 30 fps a frame lasts 33 ms, so even a perfect camera detector has about ±17 ms of uncertainty. At 60 fps that is about ±8 ms.
  - The IMU samples every 4.4 ms (225 Hz).
  - At 120 BPM a whole beat lasts 500 ms.

### RQ2: What the arm-chain sensors add
> **(a) How accurately do IMU pairs measure elbow bend and forearm rotation? (b) When the camera loses the hand for 0.5–1 s, does the arm chain estimate wrist height better than the camera's own best guess?**

- **(a)** Compare against a hinged bench jig with a protractor, a goniometer in fixed poses, and MediaPipe's elbow angle. Report the error in degrees.
- **(b)** In clean recordings, delete the camera data for short gaps on purpose. The un-deleted track is the right answer.
  - **The camera's best guess** is a smooth curve (spline) drawn across the gap.
  - **The arm chain** gives wrist height from each segment's tilt: wrist height = shoulder height − upper-arm length × cos(upper-arm tilt) − forearm length × cos(forearm tilt).
  - Tilt is measured against gravity, so it **doesn't drift**. This needs no magnetometer and no camera alignment.
- **Expected:** the arm-chain error stays roughly constant, about 3–8 cm once strap movement is included (estimate; we will measure it). The spline gets worse the longer the gap.
- **Why it matters:** it justifies using three IMUs and not just one.

### RQ3: Does the system judge technique like a teacher?
> **Do the system's technique measurements agree with blinded ratings from conducting teachers?**

Three pairs are pre-registered:

| Teacher rates… | System measures… | Expected relationship |
|---|---|---|
| Ictus clarity | Ictus sharpness | Positive (main test, H4) |
| Tempo control | Beat-interval scatter | Negative |
| Pattern accuracy | Distance from the correct pattern shape | Negative |

- We also compare one combined score (the pre-registered features averaged with equal weights) with the teachers' overall rating.
- **No model is trained.** That keeps it honest with a small sample.
- Report the agreement among teachers themselves as the ceiling.

### RQ4 (descriptive): How do experienced conductors and beginners move differently?
Report differences with confidence intervals for about six features:
- beat steadiness
- sharpness
- rebound
- pattern accuracy
- gesture size vs dynamics
- **which joint drives the stroke**: shoulder vs elbow vs wrist, which only the three-IMU chain can measure

No yes/no tests; the groups are too small.

**A free extra analysis, not a research question:** how far apart are the camera's beat point (the lowest point) and the IMU's beat point (the acceleration peak), and does the gap depend on legato vs marcato? The data comes for free and makes a nice physics paragraph.

**Future work (one sentence in the proposal):** whether Maestro's feedback helps beginners improve over several sessions; fusing camera and IMUs into one full 3D arm pose.

### What counts as an answer: the four pre-registered tests (Holm-corrected)

| Test | Question | Comparison | Measure |
|---|---|---|---|
| **H1** | RQ1 | Camera + hand IMU vs camera | Per-participant timing scatter, clean trials |
| **H2** | RQ1 | Camera + hand IMU vs camera | F1 (±70 ms) in real-occlusion trials |
| **H3** | RQ2 | Arm chain vs spline across the gap | Wrist-height error in 0.5 s and 1 s gaps |
| **H4** | RQ3 | Sharpness vs teacher ictus-clarity rating | Spearman ρ > 0 |

Everything else (joint-angle accuracy, the other RQ3 pairs, RQ4, F1 on clean trials, whether the fused version is at least as good as the hand IMU alone) is reported with confidence intervals but not tested.

**What the sample can show** (16 people, 4 for tuning and 12 for testing):
- **RQ1 is strong:** it compares within each person, with hundreds of beats each, giving about ±6 ms precision.
- **RQ3 is weak:** with 12 people, r = 0.6 has a 95% interval of about 0.04 to 0.87. It can show whether a positive link exists, not how strong it is. More participants help directly: 24 people (18 tested) narrows that to about 0.18 to 0.83.

### In the proposal
- Headline **RQ1 and RQ3**.
- Present **RQ2** as the reason for three IMUs.
- Give RQ4 and future work one sentence each.

THINK judges ask whether results "can be clearly and reliably evaluated," and whether the project finishes in one semester.

## 4. What Prof. Zhang proposed, and what changes

**The advice, in plain English:**
> This isn't hard; you need three 9-axis IMUs. The Nano is limited, so use a newer board, an STM32, or another Bluetooth option. Use an ESP32 to collect and send the sensor data, run MediaPipe on the laptop, then pair the sensor pose with MediaPipe.

**What changes:**

| | Before | Now |
|---|---|---|
| Sensors | 1 wired 6-axis sensor (LSM6DSOX firmware in the repo); your partner had planned a Nano 33 BLE Sense | **3 wireless ICM-20948s on XIAO ESP32S3s** (already owned) |
| Placement | Left wrist | Hand, forearm and upper arm of the **beat** arm |
| Camera + sensor | Either/or (a dropdown) | Synchronised, paired, then fused |
| Research | "Is it accurate?" | A formal comparison on the same recordings |

**What stays:**
- The React app.
- MediaPipe in the browser. The browser app *is* the "laptop interface", and Python is only for offline analysis.
- The tempo and dynamics code and the four views.

You need no Nano, STM32 or BNO085. The ESP32-S3 is plenty for reading and streaming sensors, and the heavy maths runs on the laptop.

**What "pair the sensor pose with MediaPipe" can mean.** Ask Prof. Zhang which is intended (§6).

| Step | Meaning | Status |
|---|---|---|
| Pairing | Every IMU sample and video frame on one clock; one table of landmarks + IMU readings per frame and per beat | **Committed** |
| Beat fusion | The IMU gives *when* each beat happens, the camera gives *which* beat it is (§10) | **Committed** |
| Joint angles | Elbow bend, forearm rotation and wrist bend from pairs of IMUs, compared with MediaPipe | **Committed** |
| Camera alignment | Rotate each IMU's frame into the camera's frame so 3D segment directions can be compared | Stretch |
| Fused 3D arm pose | The camera corrects IMU drift; the full 3D wrist position is rebuilt during occlusion | Stretch |

## 5. Writing the proposal

### 5.1 Verified THINK rules
Source: the guidelines PDF and site, read 2026-12-20. Re-check them.

- **Dates:** due 1 Jan 2027; semifinalist interviews 30 Jan; finalists and the MIT trip in February; projects finished by June.
- **Eligibility:** full-time high-school students with permanent US residence. One proposal, solo or with one partner, submitted by one member, who names the partner.
- **Format:**
  - Title page, with an optional mentor field.
  - Abstract of at most 250 words.
  - **Idea:** the problem, current work and why it falls short, the proposed solution.
  - **Plan:**
    - approach, with diagrams and calculations;
    - resources and local mentors;
    - milestones and how you will test;
    - **how the partners divide the work**;
    - **at least 3 risks with mitigations**;
    - timeline;
    - current progress;
    - **budget with supplier links, at most $1,000**.
  - At most 10 pages, double spaced; references don't count.
  - Format violations "may result in disqualification."
- **Judging criteria:** Impact, Innovation, Clarity, Feasibility (one semester), Benefit.
- **Warning in the guidelines:** "Proposals which do not explain what the applicant(s) will gain from the program will not be selected." THINK says it is for students who "lack the resources to complete the project themselves."
- **Last cycle:** 1,042 applications, 29 semifinalists, 5 finalists. Finalist abstracts gave numeric targets.

### 5.2 Page map
Ten double-spaced pages is about 2,800 words.

| Section | Pages | What goes in it |
|---|---|---|
| Title page | — | Title, both names, mentor field (Prof. Zhang, if they agree) |
| Abstract | 0.5 | §5.3 |
| Idea | 2 | The beginner problem; why cameras miss fast beats (timing calculation); prior work and its gap (§5.7); your solution |
| Approach | 2.5 | System diagram (§8); clock sync in one paragraph (§9); beat fusion (§10); the 240 fps reference; the RQ1–RQ3 tests (§3) |
| Resources | 0.5 | What you have; what THINK adds |
| Milestones, testing, timeline | 1.5 | The month table from §16 |
| Roles and current progress | 1 | §16 roles; the existing prototype; the pilot figure if you have one |
| Risks | 1 | §5.6, at least three |
| Budget | 1 | §5.5, with links |

### 5.3 Abstract: suggested rewrite (223 words by `wc -w`; recount after editing)

> Beginner conductors rarely get feedback between rehearsals, and a webcam alone misses a lot: at 30 frames per second a fast downbeat can fall between frames. Small wearable motion sensors measure acceleration and rotation more than 200 times per second, but they cannot tell where the hand is in space. We want to know whether combining the two measures conducting more accurately than a camera alone.
>
> We have already built Maestro, a browser program that uses MediaPipe body tracking to detect beats from a webcam. For this project we will build three wireless 9-axis sensors worn on the hand, forearm, and upper arm of the conducting arm, and synchronize them with the camera to within about 10 milliseconds.
>
> We will record 16 to 24 beginner and experienced conductors and ask three questions. (1) Does adding a hand sensor reduce beat-timing error compared with the camera alone, measured against hand-marked 240 fps slow-motion video? We expect it to cut timing scatter by at least 40%. (2) When the camera loses the hand, can the arm sensors estimate its position better than the camera's own guess? (3) Do measurements such as how sharp each beat point is agree with blinded ratings from conducting teachers? We will compare camera-only, sensor-only, and combined versions on the same recordings, then build the most accurate version's feedback into Maestro.

- **Title option:** *"Maestro: Do Wearable Motion Sensors Make a Webcam Conducting Coach More Accurate?"* Your current title is fine if you remove "two."
- Mention the earlier wired wrist sensor under "Current progress," **but only if that LSM6DSOX firmware actually ran on real hardware.**

### 5.4 Short answers: what to fix
**Current word counts** (all within limits): Why THINK 208, Resources 143, Interest 198, Qualifications 155.

- **Too formal, too vague** (your partner was right):
  - Repeated words: "primarily" ×5, "particularly" ×4, "meaningful" ×3, "scientifically" ×3, "I believe" ×2.
  - Phrases with no content: "technically rigorous methodology," "meaningful improvement."
  - Write it the way you'd explain it to a teacher, and use numbers.
- **Honesty fixes:**
  - You already own the sensors, so delete "funding would allow us to acquire wireless inertial sensors."
  - Change "two" IMUs to three.
- **The Benefit criterion is your weakest point**, because you already have a professor, a prototype and hardware.
  - Give Prof. Zhang's affiliation and field, and say what that guidance does *not* cover.
  - Ask THINK for specific things.
- **Suggested Resources answer** (about 160 words; the limit is 100–200):

  > We already have a working webcam prototype, three ICM-20948 sensor boards, and guidance from Professor Zhou Zhang, who advises us on [actual area]. What we don't have is experience testing a motion tracker properly. We don't yet know how to build a timing reference that doesn't depend on our own beat detector, how to keep a camera and three wireless sensors in sync to within about ten milliseconds, or how many conductors we need to record before a difference means something. Weekly mentorship from THINK students who have worked on signal processing or experiments with human participants would help us answer these questions before we collect data we can't use. The trip to MIT would let us ask people who work with motion capture how they check low-cost trackers. THINK funding would cover what we haven't bought: batteries, straps and enclosures for the wearable units, a 60 fps camera, lighting, spare boards, and thank-you gifts for the teachers who rate the recordings.

- **Why THINK:**
  - Cut both "I believe" sentences.
  - Add: "THINK fits where Maestro is now: the prototype works, but we haven't tested whether it measures what it claims to."
  - Replace "I enjoy combining knowledge from different disciplines" with one real moment, e.g. [the first time the tracker missed fast downbeats, and what you figured out].
- **Interest:**
  - Write "Since May 2026, my partner and I have been building Maestro with advice from Professor Zhou Zhang ([affiliation])."
  - Drop "AI-assisted" unless a trained model actually does the judging.
  - Move the role split to Qualifications.
- **Qualifications:**
  - Replace "familiarity with soldering / gained experience with computer vision" with specifics, if true, e.g. "I wrote the firmware that streams gyro data and the script that picks the downstroke axis from 24 strokes at 90 BPM."
  - Describe your partner's role concretely.
- **Novelty:** don't claim to be the "first conducting coach." Claim **a controlled comparison of camera-only, sensor-only and combined versions on the same recordings, with an independent timing reference and blinded teacher ratings, using about $100 of sensors plus a webcam.**
- **Current progress is an asset:** describe the prototype as the engineering and the validation as the research still to do.

### 5.5 Budget (THINK cap $1,000, paid as reimbursement)
Prices are rough; **replace every "add link" with a real supplier link and price.**

| Item | Est. | Link |
|---|---|---|
| 3× XIAO ESP32S3, 3× ICM-20948/BMP388 modules, phone with 240 fps video, laptop | **$0** (owned) | — |
| 2 spare XIAO ESP32S3 + 2 spare IMU modules | $45 | add link |
| 4× 300–400 mAh **protected** LiPo cells, switches, resistors, capacitors | $45 | add link |
| LiPo safety bag (for charging and storage) | $10 | add link |
| Silicone wire, JST connectors, heat-shrink | $20 | add link |
| Straps, armband, fingerless glove | $30 | add link |
| Enclosures (school 3D printer filament or small project boxes) | $25 | add link |
| 24 MHz logic analyzer (I²C and timing debugging) | $15 | add link |
| 720p **60 fps** webcam | $70 | add link |
| 2 flicker-free LED panel lights | $60 | add link |
| Bright 5 mm LEDs, 2 m USB extension, small stand (sync flash) | $20 | add link |
| 2 tripods + bubble level | $35 | add link |
| Goniometer, colour markers, hinge parts for the bench jig | $35 | add link |
| Encrypted SSD (participant video) | $60 | add link |
| Contingency (~10%) | $50 | — |
| **Equipment subtotal** | **$520** | |
| *If THINK allows it (ask):* participant thank-you gift cards (20 × $10) | $200 | — |
| *If THINK allows it:* teacher-rater thank-you (3 × $60) | $180 | — |
| Printing (consent forms, flyers) | $10 | — |
| **Total** | **≈ $910** | |

### 5.6 Risks and mitigations (THINK requires at least three)

| Risk | Mitigation |
|---|---|
| **Camera and sensors can't be synced closely enough** | Device µs timestamps; line-fit clock sync at the hub; a bright LED flash and taps in every trial; bench tests; report the measured sync error. Fallback: wire all three IMUs to one board. |
| **Wireless data loss** (busy school Wi-Fi, the body blocking the signal) | ESP-NOW on one fixed channel; sequence numbers to detect gaps; resend missing ranges; USB tether as a last resort |
| **Not enough experienced conductors** | Start recruiting in January from several sources; minimum 6; add student conductors as backup |
| **IRB approval is slow** | Submit in early January; run bench and self-tests meanwhile; record fewer people rather than slip the schedule |
| **Hardware eats the schedule** | Fixed committed scope; firmware freezes in March; stretch goals clearly labelled |
| **Teacher ratings disagree with each other** | Training session with example clips; written rubric anchors; at least 2–3 raters; report agreement |
| **The sensors don't help (a null result)** | The tests are pre-registered, so a null is still a real, reportable measurement result: "when do sensors help and when don't they?" |

### 5.7 Literature to cite
✓ = found by a reviewer this session. ~ = from memory or not read; check before citing.

| Work | What it did | Its limitation (your gap) |
|---|---|---|
| ✓ Marrin Nakra 2000, *Inside the Conductor's Jacket* (MIT Media Lab PhD) | Muscle, breathing and other sensors on 6 conductors | Intrusive, small n, not a validated assessment. **The MIT anchor; cite it first.** |
| ~ Mathews, Radio Baton (*CMJ* 1991) | A radio baton controls a stored score | Performance control, custom hardware |
| ✓ Borchers et al. 2004, "Personal Orchestra" (*Multimedia Systems*); ✓ Lee, Nakra & Borchers 2004, "You're the Conductor" (NIME); ✓ Nakra et al. 2009, "UBS Virtual Maestro" (NIME) | A baton or Wii controls a recorded orchestra | Entertainment; no assessment |
| ✓ Lee, Wolf & Borchers 2005 (CHI) | Conductors and non-conductors place beats differently | Supports separate expert and beginner analysis |
| ✓ Kolesnik & Wanderley 2004 (ICMC) | Recognises beat patterns | Recognition, not quality |
| ✓ Luck & Toiviainen 2006 (*Music Perception* 24(2)) | Musicians synchronise to the conductor's *acceleration* | The theoretical reason for an IMU |
| ✓ Sarasúa & Guaus 2014 (MOCO) | Kinect beat tracking with 25 people; public PHENICX-conduct dataset | Possible extra benchmark |
| ✓ Schramm, Jung & Miranda 2015 (*IEEE Trans. Multimedia* 17(2)) | Depth camera; evaluates pattern and timing | **Closest prior work**; no IMU |
| ✓ Coates & Wu 2024 (arXiv 2401.15600) | Low-cost baton tracking compared with expert motion | Check how it was validated |
| ✓ Liu et al. 2022, ConductorMotion100 (*JCST* 37(3)) | 100 h of keypoints from concert video | For motion generation; no quality labels |
| ✓ Mermerci & Kjellström 2024 (CVPRW) + arXiv 2604.27957 (2026) | Camera skeleton + LSTM, 12 conductors | Controls a virtual orchestra; no assessment |
| ✓ Jeremic & Van Troyer 2026, e-baton (NIME) | IMU baton; accelerometer alone failed on slow gestures | Supports gyro + jerk; n = 5 |
| ~ Sympathetic Orchestra (UIST 2024) | Webcam feedback for beginners | Found, not read. **Read it; it may be close to yours.** |
| Methods (~, check details): Madgwick 2010 (orientation filter); Davies et al. 2009 (beat F-measure); Koo & Li 2016 (ICC); Salmoni et al. 1984 and Wulf 2013 (feedback and learning) | | |
| Teaching texts: Rudolf, *The Grammar of Conducting*; Green, *The Modern Conductor*; Hunsberger & Ernst, *The Art of Conducting*; Labuta, *Basic Conducting Techniques* | Source of the rubric and exercises | |

**Unverified; don't cite until found:** "Platte et al.", "Bergen".

## 6. Questions for Prof. Zhang

**Urgent (answer by Dec 27):**
1. May we list you as mentor on the THINK title page? What affiliation and title should we write?
2. Where is your institution? The study records video of people, some of them minors, so we need an ethics (IRB) review. Could your university's IRB review it with you as the responsible researcher? If your institution is not a US university, we need a different plan.

**Also:**

3. Should all three IMUs go on the beat arm (hand, forearm, upper arm)?
4. By "pair", do you mean matching readings frame by frame, or fusing them into one better pose (§4)?
5. We plan for the ESP32s to send only raw data and to do all the processing on the laptop. Is that OK?
6. Is there a motion-capture lab we could use for one validation session?
7. Do you know conducting teachers or music-education faculty who could take part or rate videos?

**A simple message in Chinese your partner can send:**

> 张老师好！我们现在有这些硬件：
> - 3 个 XIAO ESP32S3 板子（有 WiFi 和蓝牙）
> - 3 个 ICM-20948 九轴传感器（加速度计 + 陀螺仪 + 磁力计）
>
> 我们的想法是：3 个传感器都戴在打拍子的右手臂上，分别在手背、前臂和上臂。前臂上的 ESP32 读手背和前臂的传感器，上臂上的 ESP32 读上臂的传感器。两个 ESP32 用 ESP-NOW 无线发给第三个 ESP32，第三个用 USB 线连电脑。电脑上的网页同时用摄像头跑 MediaPipe，然后把传感器数据和 MediaPipe 的结果按时间对齐。
>
> 想问老师几个问题：
> 1. 三个传感器放在手背、前臂、上臂可以吗？
> 2. 您说的“pair”是指把传感器数据和 MediaPipe 按时间对上就可以，还是要把两个合成一个更准的姿态？
> 3. 我们打算 ESP32 只发原始数据，所有计算都在电脑上做，这样可以吗？
> 4. THINK 申请 1 月 1 日截止。封面上可以写您是我们的指导老师吗？您的单位和职位怎么写？
> 5. 实验要给别人录像，有些人未成年，需要伦理审查（IRB）。您的学校可以帮我们申请吗？您可以当负责人吗？
> 6. 您认识指挥老师或音乐教育老师吗？我们想请他们参加实验或者打分。
>
> 第 4 个问题比较急，麻烦您 12 月 27 日前回复。谢谢老师！

---

# Part 2: January onward (details)

## 7. Where Maestro is today (repo audit)

| Area | What exists | Problem for the research |
|---|---|---|
| App | React (Create React App); Virtual, Live, Setup and Research views in one ~21 KB component, `src/components/ConductingCoach.jsx` | Hard to extend; stems and tempo-following playback work |
| Camera | Legacy MediaPipe Holistic from an unpinned CDN; beats from vertical velocity reversal (`src/motion/BeatTracker.js`) | Frame time is taken **after** inference (`useMediaPipeConducting.js:381`). Smoothing is per frame, not per second. In a simulation (software reviewer) beats were detected **113 ms late at 30 fps, 178 ms at 15 fps and 54 ms at 60 fps**. Positions are in screen units, so small beats vanish when you stand farther away. |
| Hands | `BeatTracker({dominantHand:"left"})` (`useMediaPipeConducting.js:347`); the cue pointer is the right index fingertip | **Reverse of standard conducting:** the right hand (baton) beats time, the left cues and shapes. Data collected now would penalise experts. |
| IMU | One wired USB sensor; firmware targets an **LSM6DSOX**, not the ICM-20948 (`firmware/maestro_wrist/maestro_wrist.ino`); ASCII text at ~100 Hz with `millis()`; ±500 °/s (likely clips) | Beat time is when the browser received the data, not the device time (`src/hooks/useWristSensor.js:70`); no sequence number or device ID; the detector uses one gyro axis picked by hand |
| Fusion | None; camera and sensor are either/or | — |
| Logging | Research view exports **detected beats only** (`ConductingCoach.jsx:121-129`) | No raw data saved, so nothing can be re-analysed; no metadata; the two views use different time bases |
| Reference | "Mark reference beat" is a mouse click | Not usable as ground truth |
| Config | `src/config/conductingConfig.js` is never imported; its values disagree with the ones actually used | Misleading |
| Dead weight | `public/mediapipe/hands/*` (~24 MB, unused), `server/` (unused), `pdf-practice/` (only a package.json), unused npm packages | `npm ci` **fails** (the lockfile is missing `yaml@2`); `npm install` works |
| Tests | 5 UI tests pass; `npm run build` works | No tests for any motion code |

**Good news:**
- The motion classes are already separate from React.
- The tempo estimator is reasonable.
- The UI, stems playback and podium calibration all work.

## 8. Hardware

**Placement** (beat arm, normally the right):

| IMU | Where | Measures |
|---|---|---|
| Hand | Back of the hand over the 3rd knuckle bone. Thin, brightly coloured shell, which doubles as the video marker; elastic strap or fingerless glove; **under 10 g**. Not on the baton. | Beat timing, sharpness, wrist flicks |
| Forearm | Back of the forearm, 3–5 cm above the wrist | Forearm rotation, forearm tilt |
| Upper arm | Outside of the upper arm, lower third, strapped tight | Upper-arm tilt, shoulder use |

**Layout:**
```
 [hand ICM]--12 cm, 5-wire cable--+
                                  |              ESP-NOW, fixed channel, 225 Hz, timestamped
 [forearm ICM]--[XIAO #1 on forearm + LiPo] --------+
                                                     \
 [upper-arm ICM]--[XIAO #2 on upper arm + LiPo] ------> [XIAO #3 hub] --2 m USB extension--> laptop (Chrome, Web Serial)
                                                         on a small stand beside the conductor,
                                                         in view of every camera; drives a bright 5 mm LED (sync flash)
```

**Wiring:**
- Inside XIAO #1, put each ICM on its own I²C bus (the ESP32-S3 has two). This avoids address clashes (ICM 0x68/0x69, the module's BMP388 0x76/0x77), and a fault on the hand cable can't stop the forearm sensor.
- **Hand cable:** 5 wires (power, ground, SDA, SCL and the interrupt pin), with strain relief at both ends. Wire fatigue at the wrist is the real risk, not cable length.
- In firmware, use an I²C timeout and a "9-clock bus recovery" routine for a stuck data line.
- **Fallback if the two-node timing test fails:** wire all three IMUs to XIAO #1.

**Sensor settings:**
- Raw accelerometer and gyroscope at **225 Hz** (ICM rate divider 4).
- Gyro range **±2000 °/s**. Accelerometer **±16 g on the hand**, ±8 g on the forearm and upper arm.
- On-chip low-pass filter at the **~51 Hz** setting. The ~120 Hz setting would let noise alias, because 225 Hz sampling can only represent up to 112 Hz.
- Timestamp each data-ready interrupt with `esp_timer_get_time()` (µs) and add a sequence number. The 32-bit µs counter wraps every 71.6 minutes, so unwrap it on the laptop.
- Don't use the ICM's built-in DMP. SparkFun's library defaults it to ~55 Hz and ±4 g, which clips beat spikes, and it is a black box.
- Check your first recordings and keep the 99.9th-percentile reading under 50% of the range.
- **Magnetometer:** off for the core study. **Barometer:** off (a 50 cm arm raise changes pressure by only ~6 Pa, and moving the hand at 2 m/s creates ~2.4 Pa by itself). Don't call the device "10DOF" in the paper.

**Radio:**
- Scan once and lock all nodes to the quietest channel.
- Keep the laptop on 5 GHz Wi-Fi with Bluetooth off during sessions.
- The XIAO uses a small external antenna on a fragile U.FL connector: glue it down, and keep the antenna at least 5 mm off the skin.

**Power and safety:**
- 300–400 mAh **protected** LiPo cells give about 3–4 h.
- The XIAO has no battery-voltage pin, so add a 2×200 kΩ divider to an ADC pin, with 100 nF across the lower resistor.
- Add an inline switch.
- **Never plug USB into a node someone is wearing:** flashing firmware also charges the battery.
- JST connector polarity isn't standard, so check it with a meter before connecting.
- Charge and store cells in a LiPo bag, and throw away any swollen cell.
- Mass targets: hand under 10 g, forearm node under 35 g, upper-arm node under 45 g.

**Calibration:**
1. **Once per sensor:** accelerometer on a 6-position cube jig.
2. **Every session (about 90 s), because straps slip:**
   - Hold still for 5–10 s after 2–3 minutes on the body, for gyro bias.
   - Two static poses: arm hanging, then arm forward with palm down.
   - Five elbow bends, five forearm twists and five wrist bends.
   - Repeat the static pose at the end; the difference measures strap slip.
3. **Every trial:** three sharp taps plus the LED flash at the start and end.

**Firmware milestones** (hardware student):

| # | Work | Time |
|---|---|---|
| F0 | ICM-20948 raw read; CSV mode that works with `scripts/capture.py` | 1 wk |
| F1 | 225 Hz interrupts, µs timestamps, sequence numbers, binary packets; Python decoder; gap check | 1–2 wk |
| F2 | Two ICMs on two buses; error counters while flexing the wrist cable | 1 wk |
| F3 | ESP-NOW → hub → USB; measure loss and delay with the body blocking the signal | 1–2 wk |
| F4 | Clock line fit, tap test, LED sync flash | 1 wk |
| F5 | Batteries, switches, voltage divider, enclosures, runtime test | 1–2 wk |
| F6 | **Freeze and tag firmware v1.0 before any study data** | — |

- Pin the Arduino-ESP32 core version (version 3.x changed the ESP-NOW callback).
- **Optional later:** resend missing sequence ranges from a node's PSRAM; calibration stored in flash; magnetometer.

## 9. Getting everything onto one clock (the hardest part)

- **Arm nodes → hub:** the hub records when each packet arrives. A line fit maps each node's µs clock onto the hub's clock and corrects for crystal drift (10–40 ppm, i.e. 0.6–2.4 ms per minute). The fit uses the earliest-arriving packets, because those had the least delay. Target: under 1 ms between nodes.
  - **Shake test:** strap all units to one board, shake it, and check that the spikes line up.
- **Hub → browser:** the same kind of line fit maps hub time to the browser clock.
- **Camera:**
  - Run the frame loop from `video.requestVideoFrameCallback`, and save the frame's capture time **before** calling `holistic.send()`. Frames are sent one at a time, so each result belongs to the frame just sent. This fixes the timestamp bug without changing MediaPipe versions.
  - Log dropped frames, and lock the camera at 60 fps.
- **Camera ↔ IMU:**
  - Use the LED flash and the taps. The hub drives a bright 5 mm LED (100 ms flash); time its rising edge in the video.
  - Refine by matching the camera's wrist motion against the IMU signal.
- **Expected total error:** about 10 ms or less.
  - Clock fit: under 1 ms.
  - Camera frame timing: 2–5 ms.
  - Camera–IMU offset: 3–8 ms.
  - Musicians' own tapping varies by 10–30 ms.
- **Measure the real sync error and report it.**

## 10. Fusion and the beat point

**Beat-point definitions:**

| Source | Definition |
|---|---|
| Reference (annotators, 240 fps) | "The first frame where the hand marker reaches the bottom of the beat stroke and starts to rebound; if there's no rebound, the frame where it moves slowest." This is the camera's definition, which is a **conservative** choice for the IMU. |
| Camera | The lowest point of the wrist path on a smoothed track in body units, refined between frames |
| Hand IMU | The peak of gravity-removed acceleration near the stroke reversal, refined between samples |

**Bias:**
- Each detector's average offset from the reference (bias) is learned once on the tuning participants and subtracted.
- There is **no separate correction per articulation**.
- What's left is scatter, which is the real quality measure.

**Beat fusion (committed). This is what "adaptive fusion" means in the proposal:**
1. Subtract each detector's tuning-set bias.
2. Match IMU and camera beats that fall within ±80 ms of each other.
3. **If they match:** use the IMU's time (it is more precise); the camera says *which* beat it is (1, 2, 3 or 4) from where the hand is in the pattern.
4. **IMU beat with no camera match:** accept it, *unless* the camera sees the hand clearly (visibility above a set level) and shows no downstroke. That rejects page turns and scratching.
5. **Camera beat with no IMU match:** accept it when the IMU is missing or saturated.

So the camera is trusted only as much as MediaPipe's visibility score allows; that is the "adaptive" part.

**Caution:** when the hand is really hidden, MediaPipe often reports a *confident but wrong* position instead of no position. Deleting camera data on purpose is the easy case, so test real occlusion too (H2).

**Joint angles (committed):**
- Elbow bend, forearm rotation and wrist bend come from the relative rotation between neighbouring IMUs, using an orientation filter (Madgwick or VQF) and the per-session calibration.
- Validate on the bench jig, the goniometer poses and MediaPipe's elbow angle.

**Wrist height through gaps (committed, for H3):**
- wrist height = shoulder height − upper-arm length × cos(upper-arm tilt) − forearm length × cos(forearm tilt).
- Segment lengths come from a tape measure; shoulder height comes from the camera, held at its last value.
- Fit a scale and offset to the camera track over the 2 s before each gap, then predict through the gap.

**Stretch goals:**
- Aligning each IMU's heading to the camera.
- A camera-corrected 3D arm pose.
- Full 3D wrist reconstruction during occlusion.

## 11. Features and scoring

All features are in body units, using tape-measured segment lengths and shoulder width.

| Feature | How it is computed | What it means |
|---|---|---|
| Beat steadiness | SD of beat intervals after removing a linear trend, ÷ mean interval | Steady pulse |
| Tempo error and drift | Median BPM − target; change in BPM per minute | Rushing or dragging |
| **Ictus sharpness** | S = a_peak × T² ÷ (2π² × A). a_peak = vertical, gravity-removed hand acceleration (filter pre-registered, e.g. 20 Hz); A = stroke height **in metres**, measured at the same hand point; T = beat interval. S = 1 for a smooth up-and-down; S > 1 means a crisp beat. | Clear beat point |
| Rebound ratio | Rebound height ÷ drop height | Lively vs "dead" beat |
| Pattern accuracy | Distance from the correct pattern shape (dynamic time warping; mirrored for left-handers) | Readable pattern |
| Beat-plane consistency | SD of beat heights ÷ stroke height | Beats land in one place |
| Size vs dynamics | Stroke height in *f* ÷ in *p*; growth during the crescendo trial | Expressive range |
| Wrist-flick ratio | Hand rotation minus forearm rotation, as a share of hand rotation | Stiff arm vs flicky wrist |
| **Joint contribution** | Each joint's share of wrist speed per stroke | Which joint does the work |

- Drop any feature that isn't repeatable (test–retest ICC below 0.5).
- **Scoring in the app:** compare a beginner's features with the experienced conductors' range for that exercise, leaving that person out if they were in the study, e.g. "your rebound is lower than most experienced conductors'."
- **Machine-learning classifiers** (e.g. logistic regression for experienced vs beginner) are optional exploratory extras only. The sample is too small to make them the main claim.

## 12. Software

*The detailed build plan for Student B's half (camera pipeline, `src/core`, logger, replay, beat fusion, features, statistics for RQ1 and RQ3, the beginner app, and deploy readiness) is in [docs/software/](docs/software/README.md). It proposes some changes to this section; they are listed there in §11 and are not applied here yet.*

**Where code lives:**
- Anything that runs live (beat detection, beat fusion, the app's features) is written once in plain JavaScript under `src/core`, with no React or DOM.
- A Node script replays recorded sessions through the same code, so what you test is what you ship.
- Python (`analysis/`) does sync checks, orientation filters, joint angles, gap tests, statistics and figures.

**Session log** (one folder per session, stored **outside** the repo):

| File | Contents |
|---|---|
| `session.json` | Participant code, exercise, handedness, camera settings, device and firmware IDs, calibration, app git commit, algorithm versions |
| `frames.jsonl` | Frame number, capture time, landmarks with visibility |
| `imu.csv` | Device, sequence, device µs, laptop ms, accel, gyro, flags |
| `events.jsonl` | Detected beats (source + version), sync flashes, trial start and end |
| `video.webm` | Raw video (with consent) |

**Software milestones** (software student):

| # | Work | Done when |
|---|---|---|
| S0 | Delete dead code (unused 24 MB Hands assets, `server/`, `pdf-practice/`, unused packages, the unused config); fix the lockfile; pin the MediaPipe CDN version; **handedness setting, default right hand beats** | `npm ci && npm test && npm run build` pass; raising the right hand lights "Right hand visible" |
| S1 | Move motion code to `src/core`; time-based smoothing (not per-frame); body-unit positions; tests on synthetic strokes with known beat times | Beat times match within one frame at 15, 30 and 60 fps; a half-size gesture gives the same beats |
| S2 | Raw logger; frame loop on `requestVideoFrameCallback`, with capture time saved before `holistic.send()` | A 10-minute session saves every frame; Python loads it |
| S3 | Binary packet reader and clock sync for the USB hub | Fewer than 0.1% gaps over 10 minutes |
| S4 | Node replay of recorded sessions | Two runs give identical output |
| S5 | Python analysis: load, sync, frame-stepping annotation helper, metrics, figures | One command rebuilds every figure |
| S6 | Beat fusion + joint angles + wrist-height gap test | Results for H1–H3 on pilot data |
| S7 | One beginner lesson ("4/4 at 80 BPM") with a score and one tip (§14) | A beginner finishes it and sees the feedback |

- **Optional later:**
  - Vite instead of Create React App (which is deprecated).
  - GitHub Actions tests.
  - MediaPipe Tasks Vision (`HolisticLandmarker`; already installed).
  - Self-hosted model files.
  - Web Bluetooth.
  - The full practice ladder.
- **Dev habits:**
  - Short branches with pull requests your partner reviews.
  - Add `data/` to `.gitignore`; **never commit participant data or video**.
  - Tag versions before using them on study data (e.g. `study-v1.0`).

## 13. The study

### 13.1 Committed size
- **16 people:** 6 experienced, 10 beginners. Up to 24 if recruiting goes well.
- **About 60 minutes each:** about 20 minutes of setup and calibration, then about 30 minutes of recorded trials.
- **Recorded:** one front webcam at 60 fps, the 240 fps phone, and the three IMUs.
- **4 tuning participants** (2 experienced, 2 beginners, picked at random). The rest are tested once, after every setting is frozen.

### 13.2 Who
- **Experienced:** at least 2 years conducting a rehearsing ensemble, or a college conducting course plus at least 20 rehearsals led.
  - Recruit from school and district band, orchestra and choir directors, music-education students, community ensembles and church music directors.
- **Beginner:** under 5 hours of conducting ever and no lessons, but plays or sings in an ensemble.
  - **Include some adults** (teachers of other subjects, parents, college students), so that age isn't mixed up with experience.
- **Record:** age, height, segment lengths, years of music training, handedness, baton or not.

### 13.3 Session

**Room setup:**
- Taped floor positions.
- Front webcam 2.5 m away, lens at about 1.3 m.
- Phone at 240 fps about 15° off to the side.
- **Flicker-free LED lights**; ordinary lights flicker in slow motion.
- Plain background.
- Hub LED in view of both cameras.
- Offload the phone video after each session (about 0.4 GB per minute).

| Block | Content | Min |
|---|---|---|
| Setup | Consent/assent check; strap on the IMUs; calibration (§8); goniometer poses (elbow at 90° and 180°) | ~20 |
| Teaching | The same 3-minute video for everyone on 3/4 and 4/4, the prep beat and the cutoff; 2 practice trials | 5 |
| Core (8 trials) | Meter {3/4, 4/4} × tempo {60, 120} × {legato, marcato}, in random order. Each trial: count-in, prep beat, 24 beats, cutoff. The metronome sounds for the first 12 beats and is silent for the last 12, to test *leading* rather than following. | ~10 |
| Fast | One 4/4 marcato trial at 144 BPM | 1 |
| Crescendo | 4/4 at 90 BPM: 4 bars *p* → 4 bars crescendo → 4 bars *f* | 1 |
| Occlusion (2 trials) | 4/4 at 90 BPM with a board that hides the beat hand from the webcam (not from the phone) for part of each bar | 2 |
| False beats | 30 s standing still; 30 s of non-conducting movement (page turns, talking with hands) | 1 |
| Debrief | "Did the sensors change how you conducted?" (1–5) | 2 |
| *If time allows* | Without sensors: 2 trials of 4/4 at 90 (checks whether the straps change technique); 2/4; a fermata | — |

**Write the IRB protocol with ranges** ("up to 60 minutes; a subset of these exercises"), so trimming after the pilot doesn't need an amendment.

### 13.4 Ground truth
- **What gets marked:** for every person, every beat in 6 pre-chosen trials:
  - 4/4 legato at 60
  - 4/4 marcato at 120
  - 3/4 legato at 120
  - the 144 BPM trial
  - both occlusion trials
  
  That is about 140 beats per person, about 2,300 in total.
- **How:**
  1. A simple colour tracker (not MediaPipe) proposes each beat in the 240 fps video. The bright hand-IMU shell is the target.
  2. A person checks every proposal, with no system output visible.
  3. The other student marks 15% fully by hand. Report how often you agree within one frame (4.2 ms).
- **Time:** plan about 10–15 hours.
- **Commit the annotation files before running any comparison.**
- **Why not other references:**
  - Metronome: conductors deliberately lead the sound, by an amount that varies with skill.
  - IMU: it is one of the systems being tested.
  - Mouse clicks: off by tens of ms.
- **Check the phone first:** some phones' slow motion uses a variable frame rate or invented frames. Confirm with `ffprobe` and an LED test.

### 13.5 Teacher ratings
- **Raters:** 2–3 conducting teachers who aren't participants.
- **Clips:** 4 per person (4/4 legato 60, 4/4 marcato 120, 3/4 legato 120, crescendo) from the front video, faces blurred, sound off, shuffled, with a few repeated to check consistency.
- **Blinding and training:** raters don't know who the person is, which group they're in, or any system output. Start with a 1-hour training session on practice clips.
- **Rubric:** 1–5 for each item, with written descriptions at 1, 3 and 5:
  1. Tempo control
  2. Ictus clarity
  3. Pattern accuracy
  4. Rebound and articulation
  5. Size matched to dynamics
  6. Preparation and release
  - **Overall:** "How easy would this be for an ensemble to follow?"
- **Reliability:** report ICC per item.
- **Analysis:** clip by clip, with a bootstrap that resamples *people*, not clips.
- **Precedent to cite:** Choral Conducting Scale (Gustems 2025) and the Univ. of Houston *Gesture Response Instrument* (1987) **(verify)**.

### 13.6 Analysis rules
- **Pre-register on OSF** before data collection: RQs, the four tests (§3), measures, windows, exclusion rules.
- Tune only on the 4 tuning participants, freeze everything with a git tag, then run the test set once.
- Replay data in the order it arrived, including real dropouts, so offline results don't look better than live use.
- On a few trials, check that live and replayed beat times match.
- Compare systems within each person (paired), with a bootstrap over people. Apply Holm across H1–H4.

### 13.7 Threats to validity

| Threat | How it's handled |
|---|---|
| Beginners improve or tire | Random trial order; trial number recorded |
| Straps change how people conduct | Light units; warm-up; the optional no-sensor trials; debrief question |
| Age or body size mixed up with experience | Adult beginners; body-unit features |
| You are both developers and annotators | The tool hides system output; written definition; annotations committed first; double-marking |
| Small sample | Few, pre-registered tests; tuning/test split; no trained models in the main claims |

## 14. The beginner app

**Hands:**
- Add `beatHand: "right" | "left"`, defaulting to right.
- Label things by role ("beat hand", "expressive hand"), not by left or right.
- Mirror the pattern templates for left-handed conductors.
- Keep finger-pointing only as a "select a section" control in Virtual mode. Real cueing is eye contact plus a prepared gesture, so don't score pointing as technique.

**Feedback that helps people learn** (motor-learning research):
- **During a trial, show very little:** a beat flash and a tempo needle. Constant feedback improves performance in the moment but can hurt learning (Salmoni et al. 1984).
- **After a trial:**
  - A replay with the hand's path and **beat dots coloured by timing error**.
  - A ghost of the correct pattern.
  - **One** tip, picked in the order tempo → beat clarity → pattern → rebound → size.
- **Use images of results, not muscle instructions:** "let the tip bounce off a table," not "flex your wrist" (Wulf 2013).
- The current `src/feedback/feedback.js` shows three messages about 10 times a second with no hysteresis. Replace it with a per-trial summary.

**June goal:** one lesson ("4/4 at 80 BPM") with a score and one tip.

**Later:** a practice ladder (2/4 → 4/4 → 3/4 → legato vs staccato → prep and cutoff → dynamics → fermata → cues → conduct the virtual orchestra as the reward), session history, and a no-feedback check trial at the start of each session.

**Product vs lab:** three straps is too much setup for a consumer app. RQ2 tells you what you lose with one wrist sensor or with the camera only.

## 15. Ethics (IRB)

**Why:** you will record identifiable video of other people, some of them minors. THINK's documents don't mention this (ask them). Any science fair under ISEF rules needs IRB approval **before** data collection.

**Who reviews it:**
- **Best:** Prof. Zhang's university IRB, with Prof. Zhang as principal investigator and both of you CITI-trained.
  - For high-school students this often also needs an investigator agreement and a minors-in-research approval.
  - **Allow 6–12 weeks.**
  - If Prof. Zhang isn't at a US university, this route may not work. Find out now.
- **Backup:** a school IRB under ISEF rules (a science teacher, an administrator, and someone qualified to judge risk, e.g. a nurse or psychologist).

**Consent:**
- Adults sign consent. Minors need a parent's permission plus their own agreement (assent).
- Separate yes/no options for: teachers seeing the video; clips in presentations; public release of anonymised motion data.
- Recruit by flyer, not through pressure from a student's own teacher, and say it doesn't affect grades.

**Data:**
- Participant codes, with the name key kept separately.
- Raw video on the encrypted SSD.
- Raters see blurred clips.
- Delete raw video by a stated date; only motion data is ever published.

**Timing:**
- Submit in early January.
- Bench, jig and self-tests can run while you wait. Ask whether testing on yourselves counts as research.
- Data collection in April means the 2027 regional science fairs (February–March) come too early. **ISEF 2028 is the realistic target.**

## 16. Timeline and roles

| Month | Hardware (Student A) | Software (Student B) | Together |
|---|---|---|---|
| Dec | — | — | **Proposal (§1). Submit Dec 31.** |
| Jan | F0–F2 | S0–S2 | **IRB submission (~Jan 9)**; start recruiting; 2-minute demo for the **30 Jan** interview |
| Feb | F3–F5; bench jig | S3–S4 | MIT trip (if selected); weekly THINK reports; draft the rubric |
| Mar | F6 (**firmware freeze**); shake and LED tests | S5–S6 | Pilot on 2–3 people (after approval); **pre-register**; freeze the protocol |
| Apr | Run sessions (~4 a week) | Run sessions; annotation | Data collection; annotation alongside |
| early May | Joint-angle and gap analysis (RQ2) | Timing and teacher analysis (RQ1, RQ3) | Teacher ratings; one test-set run |
| late May–Jun | Write-up | S7 (one lesson) | Final report and presentation |

| Person | Owns |
|---|---|
| **Student A (hardware)** | Firmware, the wearables, calibration, clock sync, joint angles and gap filling (RQ2), battery safety |
| **Student B (software)** | Camera pipeline, logger, replay, beat fusion, features, statistics (RQ1, RQ3), the lesson |
| **Both** | Study design, rubric, IRB, recruiting, running sessions, annotation (each double-checks the other), writing |
| **Prof. Zhang** | Advice; IRB (if possible); motion-capture lab; conductor contacts |

**Working together:** a shared Git repo with pull requests, a weekly 30-minute meeting, and THINK's weekly progress reports.

If you aren't selected, the same plan works for science fairs.

---

## Appendix A: Hardware owned

| Item | Qty | Notes |
|---|---|---|
| Seeed XIAO ESP32S3 (2.4 GHz Wi-Fi, BLE 5.0, 8 MB PSRAM, 8 MB flash) | 3 | External U.FL antenna (fragile); no battery-voltage pin |
| BMP388 + ICM-20948 "10DOF" module (1.8–5 V) | 3 | Check which pins it breaks out (AD0, INT) and its pull-ups **(verify on the board)** |

## Appendix B: How this plan was made, and the disagreements resolved

Six reviewers worked in parallel: hardware/firmware, sensor fusion, experiment design/statistics, conducting teaching/literature, software audit, and a THINK proposal strategist. A seventh red-teamed the draft.

| Question | Options | Decision | Why |
|---|---|---|---|
| Wireless layout | One wireless node per IMU / one board wired to all three / hybrid | **Hybrid** | Uses exactly the three boards you have. No cable crosses the elbow. Hand and forearm share one clock. The wired-to-one-board layout is the fallback. |
| Where the 3 IMUs go | Beat-arm chain / beat hand + forearm + other wrist | **Beat-arm chain** | Matches MediaPipe's arm segments and makes joint use measurable. The other hand is left to the camera. |
| Study size and scope | Large (24–28 people, 5 systems, 3 cameras, 45+ min) / minimal | **16 people, one webcam, 4 tests** | Two students in one semester; the red-team showed the larger plan didn't fit |
| RQ2 | 3D wrist position via camera alignment / vertical wrist height from tilt | **Vertical height from tilt** | Tilt doesn't drift and needs no camera alignment, so the core question no longer depends on stretch work |
| RQ1 main measure | F1 at ±70 ms / timing scatter | **Timing scatter; F1 for occlusion** | After bias removal, both systems score near-perfect F1 on clean trials, so F1 can't show a precision difference |
| Fusion rule | Precision-weighted average of camera and IMU times / IMU time + camera beat number | **IMU time + camera beat number** | The two detectors define the beat point differently, so averaging them shifts the result when visibility changes |
| RQ3 analysis | Trained models / pre-registered feature–rating pairs | **Pre-registered pairs** | Too few people to train and test a model honestly |
| Algorithm home | Python first / JavaScript core | **JS core for live code; Python for analysis** | Write each algorithm once |
| Magnetometer | Core / optional | **Off** | Indoor distortion; heading isn't needed for the committed questions |
| Vite and Tasks Vision migrations | Now / later | **Later (optional)** | The timestamp bug can be fixed without them |
