# 04 — Fusion A and the IMU path into the browser

*Part 04 of the [software plan](README.md). Scope: everything from the hub's USB bytes onward on the laptop — packet contract, decoder, Web Serial reader, clock mapping, hand-IMU orientation, IMU beat detector, beat fusion, the RQ1 "systems", and their tests. Student A owns firmware, the hub, calibration jigs and joint angles.*

**Working prototypes (all tests passed on Node 22; not kept, D38, so read the file names as the design to build):** the council's experiment folder `work-04-fusion` (session scratch space, not in the repo) — `packets.mjs`, `clockFit.mjs`, `orientation.mjs`, `imuBeatDetector.mjs`, `beatFusion.mjs`, `synthImu.mjs`, plus `test_packets.mjs`, `sim_clock.mjs`, `test_imubeat.mjs`, `test_fusion.mjs`, `test_chain.mjs`. Student B can rename them to `.js`, move them into `src/core/...` and turn the test scripts into Jest tests. Every number marked "measured" below comes from these scripts.

## 0. Decisions

1. **Framing: COBS with a 0x00 delimiter, plus CRC-16/CCITT-FALSE.** No sync word or length field is needed. Each frame carries one forwarded node packet, stamped by the hub with the node send time, the hub receive time and the hub USB-send time.
2. **Record raw bytes.** The logger writes `hub.bin` plus the arrival time of every read chunk. Replay re-decodes these bytes with the same decoder and rebuilds `imu.csv` exactly (this follows PLAN decision 5).
3. **Clock fit: a lower-envelope (convex hull) line fit.** It keeps one point per 1 s bucket and uses a 60 s trailing window live, and the same estimator on a centred window offline. Simulated error with 40 ppm drift plus a warm-up drift ramp is under 0.05 ms (node→hub) and under 0.7 ms p99.9 end to end, even when MediaPipe blocks the main thread. Using browser receipt time instead (what the old hook does) is off by 1–12 ms median and 30–46 ms p99.9.
4. **Orientation: a tilt-only complementary filter in a quasi-inertial frame** (the VQF idea, simplified to about 40 lines). Gyro bias comes from a tremor-tolerant rest detector. Measured tilt error is 1.4–2.2° RMS on 24 synthetic conducting trials. The simpler gated Mahony filter gave 7–14° on marcato, so it is rejected. **JS is the single source of truth for vertical acceleration (`aUp`).** Python only reads replay output and cross-checks against Student A's VQF on a fixture.
5. **IMU beat = the peak of `aUp` after a 20 Hz Gaussian low-pass (no ringing)**, confirmed by hysteresis, refined by parabolic interpolation, and accepted only if the hand accelerated downward since the previous beat. Measured on synthetic data: F1 = 1.000 on 24 configurations, SD 1.0 ms against the true acceleration peak, latency p95 81 ms (marcato about 30 ms).
6. **Fusion: nearest-first greedy one-to-one matching within ±80 ms.** It equals the optimal assignment whenever both detectors have a refractory period of at least 160 ms. Decisions wait until both input streams have passed a "watermark", so the output does not depend on arrival order (measured: byte-identical). **All RQ1 systems (cam60, cam30, imu, fused60, fused30) are modes of the same `beatFusion.js`.**
7. **Visibility gate:** Holistic gives no hand-presence score, so the gate requires all of these: hand landmarks present, pose-wrist visibility ≥ θ, the camera actually tracking motion (this rejects frozen, hallucinated hands), and no downstroke. **θ is picked on the tuning set from {0.5, …, 0.9, off}.** "Off" lets the data turn rule 4 off if real occlusion fools MediaPipe.
8. **Risk for H1, found in simulation:** the IMU tracks *its own* beat point to about 1 ms. Its gap to the annotators' *lowest point* varies from beat to beat, by about 4 ms SD on marcato but 19–35 ms on legato in my motion model. Measure this on pilot data before pre-registering the "40%" (see §8c).

---

## 1. Hub → laptop packet contract (v1), to agree with Student A in January

### 1.1 Framing
Each frame on the wire is `COBS( header | payload | crc16 ) , 0x00`. Everything is little-endian, which is the ESP32's native order, so packed C structs can be sent directly.

| Offset | Type | Field | Notes |
|---|---|---|---|
| 0 | u8 | `ver` | = 1 |
| 1 | u8 | `type` | see 1.2 |
| 2 | u16 | `hubSeq` | +1 per USB frame; gaps = frames lost on USB |
| 4 | u32 | `tHubTxUs` | hub `esp_timer_get_time()` just before `Serial.write` |
| 8 | … | payload | |
| end−2 | u16 | `crc` | CRC-16/CCITT-FALSE (poly 0x1021, init 0xFFFF) over bytes 0…end−3; check value of "123456789" = 0x29B1 |

The largest frame is 246 bytes decoded. The decoder drops anything longer than 300 bytes.

### 1.2 Message types

**0x01 IMU_DATA**: one node packet. The node sends the first 16 bytes minus `tHubRxUs` and `rssi`, and the hub fills those two in.

| Off | Type | Field |
|---|---|---|
| 0 | u8 | `nodeId` (1 = forearm node, 2 = upper-arm node) |
| 1 | u8 | `nodeFlags` (bit0 low battery, bit1 I²C bus recovery since last packet, bit2 node TX queue overflow) |
| 2 | u16 | `nodeEpoch` (random at boot, `esp_random()`) |
| 4 | u16 | `nodeSeq` (+1 per ESP-NOW packet) |
| 6 | u32 | `tTxUs` (node µs just before `esp_now_send`) |
| 10 | u32 | `tHubRxUs` (hub µs, first line of the receive callback) |
| 14 | i8 | `rssi` |
| 15 | u8 | `nRec` (1…11) |
| 16 | 20×nRec | records |

Each record is 20 bytes:

| Off | Type | Field |
|---|---|---|
| 0 | u8 | `sensorId` (0 hand, 1 forearm, 2 upper arm) |
| 1 | u8 | `sFlags` (bit0 I²C read failed → values invalid, bit1 gyro value repeated) |
| 2 | u16 | `sampleSeq`: +1 on *every* data-ready interrupt, even if the read failed |
| 4 | u32 | `tDevUs`: node µs at the data-ready interrupt |
| 8 | i16×6 | `ax ay az gx gy gz`, raw, in the sensor's own axes |

**0x02 HUB_STATUS** (10 Hz, 12 bytes): `hubEpoch u16 | fwVersion u16 | usbDropped u16 | rxNode1 u16 | rxNode2 u16 | channel u8 | flags u8`.

**0x03 LED_EVENT** (9 bytes): `flashId u16 | tOnUs u32` (hub µs right after the GPIO is set) `| durationMs u16 | source u8` (0 host command, 1 button, 2 automatic).

**0x04 NODE_STATUS** (1 Hz from each node, forwarded; 24 + 8n bytes): the same first 16 bytes as IMU_DATA with `nRec` = number of sensors, then `batteryMv u16 | fwVersion u16 | tempC i8 | reserved u8 | txQueueDrops u16`, then per sensor `sensorId u8 | accelFsG u8 | gyroFsDps u16 | odrDiv u8 | dlpfCfg u8 | i2cErrors u16`.

**0x05 HELLO** (at hub boot and on request, 16 bytes): `hubEpoch u16 | proto u8 | 0 | fwVersion u16 | gitHash u32 | hubMac u8×6`.

**Host → hub** (same framing, `tHubTxUs` = 0): `0x81 CMD_LED_FLASH {flashId u16, durationMs u16}` and `0x82 CMD_HELLO {}`.

### 1.3 Scale factors and saturation
The ICM-20948 sensitivities are the same as the MPU-9250's **(verify against the datasheet)**:
- Accelerometer: ±16 g → 2048 LSB/g; ±8 g → 4096 LSB/g.
- Gyro: ±2000 °/s → 16.4 LSB/(°/s).

The laptop uses the ranges each node reports in NODE_STATUS and falls back to PLAN §8's settings. A sample axis counts as **saturated if |raw| ≥ 32760**. The laptop computes this itself; it does not trust node flags for it.

**ODR caution (verify):** the datasheet formulas are gyro = 1.1 kHz/(1+div) = **220 Hz** and accel = 1.125 kHz/(1+div) = 225 Hz at div 4. An InvenSense forum post says both run at 1125/(1+div). Student A should count each sensor's data-ready events for 60 s. Nothing on the laptop assumes a fixed rate: every sample has its own `tDevUs`, and a repeated gyro value is just sample-and-hold.

### 1.4 Throughput (3 sensors × 225 Hz, 2 samples per sensor per packet)

| Stream | Packets/s | Bytes on wire per frame | Bytes/s |
|---|---|---|---|
| Node 1 (hand + forearm, 4 records) | 112.5 | 108 | 12,150 |
| Node 2 (upper arm, 2 records) | 112.5 | 68 | 7,650 |
| HUB_STATUS + NODE_STATUS | 12 | ~30 | ~330 |
| **Total** | | | **≈ 20.1 kB/s ≈ 161 kbit/s** |

- A 115200-baud UART carries 11.5 kB/s, so it is **too slow (175%)**.
- The XIAO ESP32-S3 uses native USB (USB-Serial/JTAG). Reported practical rates are tens to hundreds of kB/s **(verify)**, giving at least 2.5× headroom.
- `baudRate` is ignored by USB CDC emulation, but Web Serial requires a value, so pass 921600.
- Student A should test by streaming 100 kB/s for 60 s and checking `hubSeq` for gaps.
- ESP-NOW airtime is about 225 frames/s × ~1 ms at the default 1 Mbps PHY rate **(verify)**, roughly 23%.

**Firmware rules I need:**
1. The hub never blocks on USB: write with a zero timeout and count drops in `usbDropped`.
2. Forward each node packet at once.
3. At most 2 samples per sensor per packet (≤ 9 ms batching delay).
4. Take the four timestamps exactly where the tables say.
5. Frames under 256 bytes. Arduino-ESP32 3.1.0 has a reported bug with large CDC writes.
6. Student A's Python decoder must reproduce `src/core/testing/fixtures/hub-v1.bin` → `hub-v1.expected.jsonl`, which the JS decoder generates.

### 1.5 `src/core/imu/packets.js` (pure, chunk-split-safe)
API:
- `createHubDecoder()` → `{ push(chunk: Uint8Array, tRecvMs) → HubMessage[], reset(), stats }`
- `encodeFrame(type, seq, tHubTxUs, payload)` and `encodeImuPayload(m)`, used for host commands, the hub simulator and tests
- `crc16`, `cobsEncode`, `cobsDecode`, `TYPE`

The decoder's core:
```js
push(chunk, tRecvMs) {                       // chunk may end anywhere, even mid-frame
  const out = [];
  for (const b of chunk) {
    if (b !== 0) { if (n < enc.length) enc[n++] = b; else overflow = true; continue; }
    if (overflow) stats.overlong++;          // delimiter: one complete COBS block
    else if (n > 0) {
      const len = cobsDecode(enc, n, dec);   // null on malformed code bytes
      if (len === null) stats.cobsErrors++;
      else { const m = parse(dec, len, tRecvMs, stats); if (m) out.push(m); }  // CRC, version, per-type length checks
    }
    n = 0; overflow = false;
  }
  if (out.length) out[out.length - 1].lastInChunk = true;  // least-delayed frame of this chunk -> clock-fit pair
  return out;
}
```
`HubMessage` for IMU_DATA:
```js
{ type, hubSeq, tHubTxUs, tRecvMs, lastInChunk,
  nodeId, nodeFlags, nodeEpoch, nodeSeq, tTxUs, tHubRxUs, rssi,
  samples: [{ sensorId, flags, seq, tDevUs, raw: Int16Array(6), sat }] }
```
Measured on 10⁵ random frames:
- Chunk sizes 1, 7, 64, 512 and 4096 bytes: **100% bit-exact**.
- Corruption test (2% of frames corrupted, 20 delimiters deleted, random noise bursts that contain 0x00): no exceptions and **0 corrupted frames accepted**. 99.986% of intact frames were recovered; the 14 lost frames were the ones directly after noise bursts.
- Decoding speed is about 10 MB/s, 500× the data rate.

### 1.6 `src/core/imu/imuStream.js`: hub messages → `ImuSample`
`createImuStream({ originPerfMs, sensors, calib })` provides (`originPerfMs` = `session.clock.originPerfMs`):
- `.push(msg)` → `{ samples: ImuSample[], events }`
- `.stats()`

How it works:
- **Per node:** one 32-bit unwrapper for the node clock (fed with both `tTxUs` and `tDevUs`), one 16-bit unwrapper for each `sampleSeq`, and an online node→hub fit with pairs `(tTxUs, tHubRxUs)`.
- **Hub:** one unwrapper for the hub clock (`tHubRxUs`, `tHubTxUs`, `tOnUs`) and an online hub→host fit with pairs `(tHubTxUs, tRecvMs·1000)`, using only `lastInChunk` frames.
- **Mapping:** `t = fitHost.map(fitNode.map(tDevUs)) / 1000 − originPerfMs`.
- **Resets:** a changed `nodeEpoch` resets that node's unwrappers, fit and seq trackers and emits an `imu.nodeReboot` event. A changed `hubEpoch` resets everything.
- **Sequence checks:** a duplicate or late `seq` (≤ the last one) is dropped and counted. Gaps are counted per sensor for the S3 "< 0.1% gaps" check.
- **Scaling:** `ax = raw/LSB` (factory scale). *Reconciled ([decision log](README.md#5-decision-log), D11):* `imu.csv` and `ImuSample` stay **uncalibrated**, as [part 03](03-logger-replay.md) §1.4 specifies. Student A's 6-position calibration, `(a − offset)·scale`, is stored in `session.json` and applied inside core by `src/core/imu/calibrate.js`, the first step before `orientation.js`. Live and replay then see the same input numbers, and a corrected calibration can be applied without re-recording. Gyro bias is *not* removed here; the orientation filter does that.

I refine the shared `ImuSample` as follows:
```js
ImuSample { dev:'hand'|'forearm'|'upper', seq /*unwrapped*/, tDevUs /*unwrapped node µs*/,
            tHubUs /*NEW: node time mapped to hub µs*/, t /*host ms rel. session*/,
            ax, ay, az /*g*/, gx, gy, gz /*deg/s*/, flags }
// flags (bit values): 1 accel saturated, 2 gyro saturated, 4 sensor read error, 8 gyro repeated,
//        16 node low battery, 32 clock fit still warming up (< 2 buckets), 64 first sample after a gap
```
LED_EVENT becomes `{ kind:'led.flash', n: flashId, train, tHubUs, t }` in `events.jsonl` (the kind names of [part 03](03-logger-replay.md) §1.5).

### 1.7 Web Serial adapter `src/capture/hubReader.js` (+ `hubWorker.js`, `src/hooks/useHub.js`)
**Decision: the read loop runs in a dedicated worker.** `WorkerNavigator.serial` is in the spec for dedicated workers, and caniuse lists Chrome 89+ **(verify on the study laptop with a 10-line test)**. The worker only reads, timestamps and forwards; decoding stays on the main thread, where it costs about 2 ms per second.

The worker matters for **buffer overruns**, not timing. The clock fit is fine even on a blocked main thread (§2.4). But Chrome's default `bufferSize` is **255 bytes**, which fills in 13 ms at 20 kB/s, so the worker opens the port with `bufferSize: 65536`.

```js
// hubWorker.js — runs the same loop as the main-thread fallback (serialLoop.js)
let port = null, stopping = false, originDelta = 0;
const now = () => performance.now() + originDelta;          // main-thread performance.now() timeline
self.onmessage = async ({ data }) => {
  if (data.cmd === 'open') { originDelta = performance.timeOrigin - data.mainTimeOrigin; await openMatching(data.info); }
  if (data.cmd === 'write') { const w = port.writable.getWriter(); try { await w.write(data.bytes); } finally { w.releaseLock(); } }
  if (data.cmd === 'close') { stopping = true; try { await reader?.cancel(); } catch {} try { await port?.close(); } catch {} }
};
async function openMatching(info) {                         // permission was granted in the window via requestPort()
  const ports = await navigator.serial.getPorts();
  port = ports.find(p => p.getInfo().usbVendorId === info.usbVendorId && p.getInfo().usbProductId === info.usbProductId);
  if (!port) return post({ type: 'state', state: 'not-found' });
  await port.open({ baudRate: 921600, bufferSize: 1 << 16 });
  post({ type: 'state', state: 'open' }); loop();
}
let reader = null; const c = { bytes: 0, chunks: 0, readErrors: {}, lost: 0 };
async function loop() {
  while (port?.readable && !stopping) {                      // a non-fatal error gives a NEW readable
    reader = port.readable.getReader();
    try {
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        const t = now();                                     // stamp first
        c.bytes += value.length; c.chunks++;
        const copy = value.slice();                          // own buffer, transferable
        self.postMessage({ type: 'chunk', t, bytes: copy }, [copy.buffer]);
      }
    } catch (e) { c.readErrors[e.name] = (c.readErrors[e.name] ?? 0) + 1; }  // BufferOverrunError, FramingError, BreakError, ParityError
    finally { try { reader.releaseLock(); } catch {} reader = null; }
  }
  if (!stopping) { c.lost++; post({ type: 'state', state: 'lost' }); try { await port.close(); } catch {} port = null; }
}
navigator.serial.addEventListener('connect', e => { if (!port && !stopping) openMatching((e.port ?? e.target).getInfo()); });
const post = (m) => self.postMessage({ ...m, counters: c });
```
- **`hubReader.js`** (main thread) creates the worker with `new Worker(new URL('./hubWorker.js', import.meta.url))`. That works in CRA 5 / webpack 5 **(verify)**; keep it out of Jest imports.
  - `connect()` calls `navigator.serial.requestPort({ filters: [{ usbVendorId: 0x303A }] })` on a click, then posts `open`.
  - It forwards chunks to the logger (raw) and to the `packets.js` → `imuStream.js` path.
  - `flashLed(flashId)` sends `encodeFrame(CMD_LED_FLASH, …)`.
  - While the state is `lost`, it polls `getPorts()` every 1 s, in addition to the `connect` event.
  - After a reconnect, `decoder.reset()` runs and a `serial.reconnect` event is logged.
  - If the worker reports that `navigator.serial` is missing, the same loop runs in the window.
- **`useHub()`** replaces `useWristSensor()`. It returns `{ state, connect, disconnect, flashLed, counters, nodes: {1:{batteryMv, rssi, ageMs}, 2:{…}}, subscribe(cb) }`.
  - Samples go to `pipeline.pushImu()` (through `core/runner.js`) via `subscribe`, not React state. React state updates at 4 Hz for the diagnostics panel: per-sensor rate, gap %, saturation %, CRC errors, `usbDropped`, clock ppm and residual, battery.
- **Delete:**
  - `src/hooks/useWristSensor.js`
  - the Setup view's "Gyroscope axis" and "Stroke direction" controls (the new detector is mount-agnostic)
  - `scripts/capture.py` and `calibrate.py`, which parse the old ASCII LSM6DSOX format. Student A replaces them.
- **Deployment notes (no deploy now):** Web Serial needs a secure context (HTTPS or localhost) and Chromium desktop. Without it, the app hides the IMU features and runs camera-only. No COOP/COEP is needed: Chrome's 100 µs `performance.now()` resolution without isolation **(verify)** is enough.

### 1.8 What is logged (proposed additions to the session folder)

| File | Content |
|---|---|
| `hub.bin` | every byte read from the port, unmodified |
| `hub_chunks.csv` | `byteOffset,length,tRecvMs`, one row per read |
| `imu.csv` | derived, in the column order of [part 03](03-logger-replay.md) §1.4 (`k,trial,dev,seq,tDevUs,tHubUs,t,tArr,ax…gz,flags`). Raw counts are not repeated: `hub.bin` holds them, and replay can regenerate `imu.csv` from it. |
| `sync.csv` | clock-fit pairs `clock,x,y` (node1→hub, node2→hub, hub→host) |
| `events.jsonl` | `led.flash`, `imu.nodeReboot`, `serial.reconnect`, `fusion.reject`, and a 1 Hz `imu.status` digest |

---

## 2. Clock mapping

### 2.1 Chain and unwrapping
- The chain is node µs → hub µs → host ms. Each arrow is a line fit with drift correction.
- All counters are u32 µs and wrap every 71.6 min, measured from *boot*, so a session will often cross a wrap.
- `createUnwrapper(bits)` adds the shortest signed step modulo 2^bits. This is correct for any step under 35 minutes, and small backwards steps (`tDevUs` before `tTxUs`) are handled.
- The simulation starts the node clock 10 minutes before the wrap, and the chain test starts it 5 s before. Errors stay at the µs level in both.

### 2.2 Online fit (`src/core/sync/clockFit.js`)
Model: `y = a + b·x + d`, where the delay `d ≥ dmin`. The fit estimates the **lower envelope** `y = a + b·x`.

The constant `dmin` (radio about 0.6 ms, USB about 0.1 ms) cannot be observed from one-way timing. It is shared by all IMU data and measured by the LED and shake tests. Bias subtraction absorbs what remains.

```js
// residual space r = y − x keeps numbers small; one minimum-r point per 1 s bucket of x
addPair(x, y): b = floor(x / 1e6); r = y − x
   if b != currentBucket: push (curX, curR) to the window (keep last 60); refit(); start new bucket
   if r < curR: curR = r; curX = x
refit(): hull = lower convex hull (Andrew's monotone chain) of the ≤ 61 bucket minima
         xbar = mean x of those points
         line = the hull edge whose x-range contains xbar   // = LP: maximise line at xbar s.t. below all points
         reject if |slope| > 300 ppm (keep previous line)
map(x) = x + r0 + c·(x − x0)
```
- **Complexity:** O(1) per pair, O(K) per refit with K = 60, once per second, memory O(K).
- **Warm-up:** during the first 2 s it refits on every pair (slope 0 until there are 2 buckets). Those samples carry flag bit5.
- **Why the hull edge at x̄:** it is the solution of "minimise the summed delay subject to every delay ≥ 0" (Moon, Skelly & Towsley 1999), and it is robust to any number of late packets.

### 2.3 Offline refit
The offline refit uses the same estimator with a **centred** window. For every bucket j it fits the hull over buckets j±30 and evaluates the line at bucket j. The anchors are joined piecewise-linearly (`offlineClockFit(xs, ys) → { map }`). This follows temperature-driven drift changes that a single session-long line cannot follow. Cost is about 3600 × 60 operations per hour.

Replay has two modes, which are [part 03](03-logger-replay.md)'s `--clock live` and `--clock refit`:
- **"as-live" (`--clock live`):** uses the logged `t` (or re-runs the online fit from `hub_chunks.csv`, which gives the same `t`). The PLAN §13.6 live-vs-replay check needs this.
- **"study" (`--clock refit`):** uses the offline map. *This is the pre-registered mode for the RQ1 systems ([decision log](README.md#5-decision-log), D7); `live` is the sensitivity check.*

### 2.4 Expected error (measured, `sim_clock.mjs`, 30 min)
Simulation settings:
- Node drift +40 ppm plus a 5 ppm warm-up ramp; hub drift −25 ppm.
- Radio delay 0.6 ms + Exp(0.4 ms), plus 1–4 ms extra on 10% of packets and 10–30 ms on 1%.
- 1% packet loss plus a 2 s blackout every 2 minutes.
- USB delivery 0.125–1 ms + Exp(0.3 ms); `performance.now()` floored to 0.1 ms.

| Reader thread | Naive receipt time, p99.9 | Online node→hub, p99.9 | Online end-to-end, p99.9 | Offline end-to-end, p99.9 |
|---|---|---|---|---|
| Worker | 29.4 ms | 0.018 ms | 0.14 ms | 0.09 ms |
| Main, 70% busy at 60 fps | 35.2 ms | 0.018 ms | 0.16 ms | 0.07 ms |
| Main, back-to-back 22 ± 5 ms blocks | 45.6 ms | 0.018 ms | 0.66 ms | 0.46 ms |

The **pass criterion is end-to-end p99.9 < 1 ms**. In the chain test (`test_chain.mjs`: synthetic IMU → bytes → decoder → fits → detector), beat times differ from the truth-time run by a constant 0.67 ms (`dmin`), within ±0.08 ms.

### 2.5 Camera ↔ IMU offset
Camera frames carry host-time `captureTime` stamps ([part 01](01-camera.md)). IMU times reach host time through the fits. What remains is the camera's fixed latency `L_cam` (exposure, readout, USB, driver).

**Primary method: the LED, applied in "study" mode.**
- The hub's LED_EVENT gives the onset `h_k` in hub µs.
- [part 01](01-camera.md) logs `led` = mean luminance in a 12×12 px region of interest (picked once in Setup) for every frame. The first frame with `led` above 50% between the off and on levels has `captureTime c_k`.
- Flashes are not synchronised with frames, so `c_k − H(h_k) = L_cam + u_k`, where `u_k ~ U(0, T_frame)`.
- Estimate: `L̂_cam = mean_k(c_k − H(h_k)) − T_frame/2`, with standard error `T_frame/√(12N)`. With 3-flash trains at the start and end of about 16 trials (N ≈ 96) at 60 fps that is **±0.5 ms**.
- Check: the spread of `c_k − H(h_k)` should be about one frame wide (KS test against uniform). A wider spread means timestamp jitter or dropped frames.
- The hub→host constant cancels, because the IMU goes through the same `H`.

**Cross-check: cross-correlation.**
1. Per trial, take the beat-hand point's vertical position on frames with `handPresent` and visibility ≥ 0.8. Convert body units to metres using the tape-measured shoulder width, and flip the image y axis.
2. Resample camera position and IMU `aUp` (in m/s²) onto a uniform 100 Hz grid, bridging gaps under 50 ms.
3. Differentiate the camera position twice with Savitzky–Golay (9 samples, order 2). Apply the same smoothing to the IMU signal so both have identical, zero-phase filtering.
4. Compute normalised correlation `r(τ) = corr(a_cam(t), a_imu(t+τ))` for τ ∈ [−150, 150] ms in 1 ms steps, refine the peak with a parabola, and set `L = −τ*`.
5. Keep trials with r(τ*) ≥ 0.6. Use the median over trials, with a bootstrap CI over trials.

With `smoothLandmarks: false` (adopted everywhere, [part 01](01-camera.md) §4) there is no MediaPipe smoothing lag, but the core track filter still adds a little. So **xcorr − LED should be a small constant**; check that its SD across sessions is under 3 ms. Apply the LED offset. If a session's LED detection fails, use xcorr minus the median (xcorr − LED) from the other sessions.

Store it in `session.json`:
```json
"sync": {
  "clockFit": { "method": "lowerHull@1", "bucketS": 1, "windowS": 60,
    "node1": { "ppm": 23.4, "pairs": 201000 }, "node2": { "ppm": -8.1, "pairs": 200100 },
    "hubToHost": { "ppm": -11.2, "thread": "worker" } },
  "cameraOffsetMs": { "applied": "led", "led": 38.2, "ledCi95": [37.3, 39.1], "nFlashes": 28,
    "xcorr": 61.0, "xcorrCi95": [58.9, 63.4], "nTrials": 12, "liveValue": 40.0 },
  "shakeTest": { "date": "2027-03-05", "node1MinusNode2Ms": 0.12, "sdMs": 0.21 }
}
```
Convention: scene time = `frame.t − cameraOffsetMs`. Live mode uses a per-machine constant (`liveValue`), and "as-live" replay uses the same value.

### 2.6 Verification tests (Student A runs F4; analysis scripts read `imu.csv`)

| Test | How | Pass |
|---|---|---|
| Shake / tap board | All 3 IMUs strapped to one board; 60 s of sharp vertical taps, repeated after 20 min. Detect tap spikes (`|f| > 3 g`) per IMU and pair them. | Cross-node (node1 vs node2) median under 1 ms, SD under 0.5 ms, change between runs under 0.5 ms. Same node (hand vs forearm) under 0.3 ms. |
| LED bench | 100 host-commanded flashes at random intervals in front of the webcam and the 240 fps phone | `c_k − H(h_k)` uniform over one frame (KS p > 0.05). Phone-vs-hub linear fit residual SD under 1 ms. |
| Trial taps | 3 taps of the hand IMU on the hub stand at each trial start, seen by the 240 fps phone | SD over trials of (IMU tap − phone contact frame), after LED mapping, under 3 ms. This is the measured IMU→reference sync error reported in the paper. |

---

## 3. Gravity removal and orientation (`src/core/imu/orientation.js`)

**Choice.** The beat path needs only the **direction of gravity in the sensor frame** (tilt); heading is irrelevant, so no magnetometer is needed.

| Option | Verdict |
|---|---|
| Madgwick / Mahony with an `|f|≈1 g` gate | Rejected. Measured 7–14° RMS tilt error on marcato: during strokes, \|f\| ≈ 1 g also occurs while linear acceleration is large, so the gate lets bad corrections through. |
| VQF (Laidig & Seel 2023) | Best published. There is no official JS port **(verify)**; porting about 500 lines is too much to verify. Student A uses it in Python. |
| **Chosen:** rotating low-pass of specific force | About 40 lines; 1.4–2.2° RMS (max 4.9°) on all 24 synthetic trials |

**Algorithm.** Per sample, with `dt` from consecutive `t`:
```
ω  = (gyro − bias)·π/180
for k in 1..2:                      // two cascaded stages
    g_k ← rotate(g_k, −ω·dt)        // keep it fixed in the world while the hand turns (Rodrigues)
    g_k ← g_k + (dt/τ)·(src − g_k)  // src = f for stage 1, g_1 for stage 2;  τ = 3 s (0.2 s at rest / first 2 s)
u   = g_2 / |g_2|                   // world "up" in sensor axes
aUp = f·u − |g_2|                   // gravity-removed vertical acceleration, g (subtracting |g_2| cancels accel scale error)
```
Why it works: linear acceleration is the derivative of a periodic velocity, so its mean over a beat cycle is about zero. Low-passing f in a frame that does not rotate with the hand leaves only gravity.

**Gyro bias.** A rest detector uses 0.5 s blocks. A block is "still" when:
- every gyro axis has SD under 2 °/s, which tolerates physiological tremor (an SD threshold of 1 °/s failed in simulation once tremor was added);
- the mean |f| is within 0.1 g of 1;
- the mean-f direction turned less than 0.5° since the previous block, which rejects slow steady rotations.

After 3 still blocks, bias = mean gyro over the still run. The calibration hold (§8 of PLAN) seeds `initBias`, which is stored in `session.json` as `imu.gyroBiasDps`, and later rests update it. Measured: bias recovered to within 0.002 °/s; no false beats in 30 s of stillness.

**How good is "vertical"?**
- A tilt error e leaks horizontal acceleration into `aUp` as a_h·sin e: at 2° and 3 g, about 0.1 g.
- It barely moves peak *times*: detector SD against the true acceleration peak is 1 ms.
- For [part 05](05-features.md)'s sharpness S ∝ a_peak, the leak is about 3%. Gravity alone defines vertical; the magnetometer stays off.

**One implementation, decided.**
- The JS filter is the **single source** of `aUp` and of everything derived from it: beats, sharpness, xcorr. Replay writes `derived/imu_hand.csv` (`t, aUp, ux, uy, uz, atRest`) and Python reads it; Python never recomputes `aUp`.
- Student A's joint angles need full relative 3-D orientation, so they use Python `vqf` (6D mode). That is a different job.
- **Cross-check (S6):** on 2 real recordings, the angle between JS `u` and VQF's gravity direction must be under 2° RMS and under 5° p99. If it fails, investigate before the freeze.

---

## 4. IMU beat detector (`src/core/beats/imuBeatDetector.js`)

**Definition.** The beat is the local maximum of the filtered `aUp` that passes the tests below, refined between samples.

| Step | Rule | Value |
|---|---|---|
| Filter | Symmetric Gaussian FIR on `aUp`. Linear phase, no overshoot (sinc filters ring next to marcato spikes and inflate a_peak). **Same filter for [part 05](05-features.md)'s a_peak.** | σ = 1.5 samples (6.7 ms), ±5 samples; −3 dB ≈ 20 Hz; delay 22 ms |
| Gaps | Interpolate up to 3 missing samples linearly; reset the detector after longer gaps | 13 ms |
| Peak confirm | Hysteresis: confirm a running maximum when the signal drops by max(0.03 g, 5% of the peak's prominence), or 100 ms after it. Tremor is about ±0.016 g. | |
| Reversal window | The minimum of the filtered `aUp` since the previous beat (at most 1.5 s back) must be ≤ −0.05 g: the hand really accelerated downward. This rejects lifts from rest such as the prep beat. | 0.05 g |
| Size | peak ≥ 0.10 g; prominence (peak − that minimum) ≥ max(0.15 g, 0.3 × median of the last 8 accepted prominences) | smallest synthetic beginner legato peaks ≈ 0.2 g |
| Refractory | Ignore candidates within 250 ms of the last beat (no retraction) | ≥ 2 × the fusion window |
| Refine | Parabola through the filtered samples k−1, k, k+1: δ = ½(y₋−y₊)/(y₋−2y₀+y₊), clamped to ±0.5; t = t_k + δ·(t_{k+1}−t_{k−1})/2 | |
| Saturation | Any accel axis with \|raw\| ≥ 32760 within ±5 samples → `meta.saturated = true`. The time is still used: a clipped plateau smoothed symmetrically peaks at its centre (measured SD 0.11 ms with 19 g peaks clipped at 16 g). | |

Output:
```js
{ t, source:'imu', algo:'imuBeat@1.0.0', confidence: min(1, prom/(2·thr)),
  meta:{ dev:'hand', peakG, promG, saturated, latencyMs } }   // declared maxLatencyMs = 150
```
Measured on 24 synthetic configurations (`test_imubeat.mjs`): legato and marcato × 60, 90, 120 and 144 BPM × 8, 25 and 40 cm strokes, with tremor, gyro bias and ±1.5% scale error, the 51 Hz on-chip filter, and quantisation.

| Metric | Legato | Marcato |
|---|---|---|
| F1 (±70 ms) | 1.000 (all 12) | 1.000 (all 12) |
| SD vs true acceleration peak | 0.3–3.5 ms (broad peaks at slow tempo) | 0.06–0.08 ms |
| Mean offset (becomes bias) | +3 to +4.4 ms | +4.5 ms (mostly the on-chip 51 Hz filter) |
| SD vs lowest point (reference definition) | 19–35 ms | 3.5–4.7 ms |
| Latency p50 / p95 | 47–81 / 53–125 ms | 29 / 31 ms |

Note: the 40 cm marcato strokes reached 16–19 g in the model. Check PLAN §8's "99.9th percentile under 50% of range" rule on the first real recordings.

---

## 5. Beat fusion (`src/core/fusion/beatFusion.js`)

**Inputs.** All times are in host ms, and camera frames are already shifted by the session camera offset. Records arrive through one `push(rec)`:
- `{kind:'imuBeat', ev}` and `{kind:'cameraBeat', ev}`, where camera events carry `beatInBar` from [part 02](02-core.md)'s labeller;
- `{kind:'cameraFrame', t, vis, handPresent, vy, speed}` for every frame, with the beat-hand point's vertical velocity (+ = down) and speed in body units/s;
- `{kind:'imuSample', t, sat}` for hand samples.

The output is `BeatEvent[]` with `source:'fused'`, plus `system` (a proposed new field), `beatInBar`, `matched`, and `meta.from = 'imu' | 'camera'`.

**Steps** (PLAN §10), as in the prototype:
```js
// 1 bias: on arrival  tc = ev.t − bias[variant]    (frozen study/config/bias_v1.json, keyed cam60|cam30|imu, D9;
//         ev.t is kept as tRaw in beats.csv, and statistics never subtract the bias again)
// decide() runs after every push; a beat is decided only when every input that could still change
// the decision has arrived:  tc + 80 ≤ H,  H = min(lastFrameT − camLatency − bias.camera, lastFrameT − 100,
//                                               lastImuT − imuLatency − bias.imu)
// (a stream whose data watermark is 500 ms behind the other's stops holding it back, so latency stays
//  bounded; measured in data time, never wall time; 02 §2.2 uses the same 500 ms)
for (const imu of readyImu) {                             // 2 match: nearest unused camera beat within ±80 ms
  const cam = nearest(readyCam.filter(c => !c.used && |c.tc − imu.tc| ≤ 80));
  if (cam) { cam.used = true; emit(imu.tc, {from:'imu', beatInBar: cam.beatInBar, matched:true}); }   // 3
  else if (mode === 'imu' || !cameraSeesNoDownstroke(imu.tc)) emit(imu.tc, {from:'imu', beatInBar: count()});  // 4
  else log('reject-imu');
}
for (const cam of readyCam.filter(c => !c.used))          // 5 camera-only beat: accept iff IMU missing/saturated
  (mode === 'camera' || !imuOk(cam.tc)) ? emit(cam.tc, {from:'camera', beatInBar: cam.beatInBar}) : log('reject-camera');
```

**Matching: greedy, decided.** Both detectors have refractory periods of at least 160 ms (mine is 250 ms; [part 02](02-core.md)'s must be ≥ 160 ms). So each ±80 ms window holds at most one beat from the other stream, the bipartite graph is already a matching, and nearest-first greedy equals Hungarian. Greedy is streaming and simple. The *evaluation* matcher (detections vs reference, ±70 ms) stays with [part 06](06-statistics.md), who uses maximum-cardinality matching as mir_eval does.

**Visibility gate** (`cameraSeesNoDownstroke(t)`). An IMU beat is rejected only if all of these hold:

| Condition | Definition | Value / how set |
|---|---|---|
| Coverage | at least 80% of the expected frames in [t−300, t+100] ms | fixed |
| Clearly visible | **every** frame in that window has `handPresent` (Holistic beat-hand landmarks not null) **and** pose-wrist visibility (landmark 16 for the right hand, 15 for the left) ≥ θ | θ from the grid {0.5, 0.6, 0.7, 0.8, 0.9, **off**} |
| Camera is tracking | median beat-hand speed over [t−300, t+50] ≥ 0.3 body units/s. A frozen hallucinated hand is not trusted. | fixed a priori from pilot data |
| No downstroke | max `vy` over [t−300, t+50] < 0.5 body units/s | fixed a priori: half the 5th percentile of the peak downstroke speed before true beats in pilot data |

- The Holistic JS results have no hand-presence or handedness score; only pose landmarks carry `visibility` (checked in `@mediapipe/holistic` `index.d.ts`). With `smoothLandmarks: true` visibility would probably be smoothed too; the plan sets it to `false` **(verify that visibility then responds within one frame)**. This is why the gate needs every frame in the window to pass.
- **Choosing θ:** run fused60 on all tuning-participant trials (clean, occlusion and false-beat blocks) for each grid value, and pick the one with the smallest FP + FN (±70 ms). Ties go to the larger θ, and "off" counts as the largest.
- θ is chosen **after** the bias table is frozen, because the fusion uses the biases.
- **Pre-registered tuning order** (all on the 4 tuning participants; D31):
  1. `winFracOfIbi` ([part 02](02-core.md) §3.4): the grid value that maximises camera F1 (±70 ms) on cam60 clean trials; cam30 uses the same value.
  2. Bias (D9): from a `--bias zero` replay, using `tRaw`, for cam60, cam30 and imu.
  3. θ: as above, on fused60 with those biases.
  4. The residual fused bias is measured and reported, not subtracted.
  All four values go into `study/config/replay_profile.json` before `study-v1.0`.

**IMU missing or saturated** (`imuOk(t)` is false) if any of these hold in [t−60, t+60] ms:
- a gap of more than 15 ms between hand samples;
- a saturated accel sample within ±30 ms;
- the stream has not yet reached t + 60.

**beatInBar.** Matched and camera-fallback beats take the camera's label. Accepted IMU-only beats use `last.beatInBar + round((t − last.t)/medianIBI)`, modulo the meter.

**Latency.** A fused beat is final about 80 + max(camera latency + camera bias, 100, IMU latency + IMU bias) ms after it happened, about 300 ms with 150 ms declared detector latencies. **The live beat flash uses the raw IMU detector** (or the camera detector without a hub). Fused events drive the after-trial feedback, the log and the analysis.

**Systems for RQ1, all through `createBeatFusion({mode})`:**

| `system` | Camera frames | Hand IMU | `mode` | Bias entries |
|---|---|---|---|---|
| `cam60` | all (`frames.full.jsonl`) | — | `camera` | `cam60` |
| `cam30` | `frames.d30e.jsonl`: MediaPipe re-run on every other frame by time ([part 01](01-camera.md) §7.5) | — | `camera` | `cam30` |
| `imu` | — | yes | `imu` | `imu` |
| `fused60` | all | yes | `fused` | cam60 + imu |
| `fused30` | `d30e` | yes | `fused` | cam30 + imu |

`tools/replay <session> --system <id>` writes `replay-<tag>/<id>/` with the outputs of [part 03](03-logger-replay.md) §4. The live research app runs fused on its live frames, or camera-only without a hub.

**Bias table** (`study/config/bias_v1.json`, learned by `analysis/maestro/bias.py`; one file and one procedure for fusion and statistics, [decision log](README.md#5-decision-log), D9):
1. Inputs: the raw detector outputs (before fusion) on the 4 clean annotated trials of each of the 4 tuning participants. Occlusion trials are left out, so occlusion does not shift the camera bias.
2. Pass 1: match within ±150 ms and take the median offset b₀.
3. Pass 2: re-match `det − b₀` within ±70 ms and take that participant's median offset.
4. Bias = median of the 4 participant medians.

The file records `{version, gitTag, learnedOn, method, entries}`, with entries keyed by variant name and each storing the detector `algo` it was learned with. Changing that detector version invalidates the entry.

**Measured** (`test_fusion.mjs`, event-level scenarios, 200 beats at 90 BPM; camera σ 12 ms, IMU σ 1 ms):

| Scenario | Result |
|---|---|
| Clean | fused F1 1.000; times identical to IMU-only; SD fused 1.06 vs camera 12.0 ms; beatInBar 97.5% (camera labeller 98%) |
| Occlusion, camera honest (hand absent) | fused 1.000, camera 0.799, IMU 1.000 |
| Occlusion, frozen hallucination | fused 1.000 (the tracking check works) |
| Occlusion, moving confident hallucination | fused 0.834, camera 0.799, IMU 1.000. **Known failure mode**, which is why "off" is in the θ grid. |
| IMU dropout 2 s every 20 s | fused 0.995, IMU-only 0.947; 22 beats supplied by the camera |
| 30 false IMU beats during visible sideways motion | fused FP 0/30, IMU-only FP 30/30 |
| Two runs; changed arrival interleaving | byte-identical output |

---

## 6. Tests and pass criteria

**Synthetic IMU extension for [part 02](02-core.md)'s `src/core/testing/synth.js`** (prototypes: `synthImu.mjs`; `hubStream` is inline in `test_chain.mjs`):
```js
synthConducting({ seed, bpm, meter, nBeats, articulation:'legato'|'marcato', strokeM, stillS, jitterMs, tremorMm, smoothMs })
  → { ict, lowest, accPeak /*truth, ms*/, pos:{x,y,z} /*world m, 4.5 kHz*/, quat(i) /*hand→world*/, T }
imuFromTrajectory(traj, { fs:225, accelFsG:16, gyroFsDps:2000, noiseAccelG:0.002, noiseGyroDps:0.1,
  biasAccelG, biasGyroDps, gyroScale, dlpfHz:51, phase }) → raw ICM-like samples (+ trueUp, trueAUp)
hubStream(samples, { nodeClock:{offsetUs, ppm, rampPpm, startNearWrap}, batch:2, loss, blackouts,
  radioDelay, usb:{thread, busy} }) → [{ bytes: Uint8Array, tRecvMs }]     // used by test_chain.mjs
```
**Request to [part 02](02-core.md):** generate the camera stream from the **same** world-metre trajectory, projected through a pinhole camera. Then camera and IMU truth agree.

| Test | Pass criterion | Measured |
|---|---|---|
| Decoder | 10⁵ frames at chunk sizes 1…4096: 100% bit-exact. Under corruption: 0 exceptions, 0 false accepts, ≥ 99.9% of intact frames recovered. | 100%; 0; 0; 99.986% |
| Python decoder (Student A) | matches `hub-v1.expected.jsonl` field for field | — |
| Unwrap + clock fit | end-to-end p99.9 < 1 ms online, < 0.5 ms offline, under §2.4 conditions including a wrap | 0.14–0.66 / 0.07–0.46 ms |
| Tilt | < 3° RMS on all synthetic trials; bias within 0.05 °/s after a 3 s hold | 1.4–2.2°; 0.002 °/s |
| Detector | F1 = 1 on the 24-configuration grid; pooled SD vs acceleration peak < 1.5 ms; 0 beats in 30 s still; latency p95 < 100 ms; saturated beats flagged | 1.000; 1.03 ms; 0; 81 ms; 25/25 |
| Chain | beats from bytes → fits equal truth-time beats up to a constant, max deviation < 0.2 ms | 0.08 ms |
| Fusion | the rows of §5's table; fused ≥ IMU-only F1 in honest and frozen occlusion; dropout F1 ≥ 0.98; ≤ 10% false beats accepted; deterministic | all pass |
| Hardware (S3) | 10 min real run: < 0.1% sample gaps per sensor; 0 CRC errors; `usbDropped` = 0; unplug/replug recovers in < 3 s; replaying `hub.bin` rebuilds `imu.csv` bit-exactly | — |
| Live = replay (S6) | on 3 pilot trials, every live fused beat equals the "as-live" replay within 0.001 ms (Chrome and Node may differ in the last bits of `Math.exp`, [part 02](02-core.md) §2.3) | — |

---

## 7. Steps, hours and freeze

> **Schedule.** The months in this section are the council draft. **The schedule that counts is [README §6](README.md#6-milestones)**, which moves S1, S4, S4b, S6 and S5 after the pilot and sets the freeze tags (D17, D30). The hours and "Done when" criteria still apply.
> **Freeze change:** `ALGORITHM_VERSIONS` is bumped at `study-v1.0`, not at `prereg-v1.0`. `prereg-v1.0` freezes the recording build and the written methods; the detector code is finished in April and May under D24.

| # | When | Step | h | Done when |
|---|---|---|---|---|
| J1 | Jan wk 2 | Agree protocol v1 with Student A; commit `docs/hub-protocol.md` (§1 tables); generate the fixture | 3 | Student A's F1 firmware frames decode in `packets.js` |
| S3.1 | Feb wk 1 | Move `packets.js` and `clockFit.js` (prototypes) into core, with Jest tests | 4 | decoder and clock rows of §6 pass in `npm test` |
| S3.2 | Feb wk 1–2 | `imuStream.js`: unwraps, epochs, seq/dup/gap stats, scaling, flags | 5 | chain test passes in Jest |
| S3.3 | Feb wk 2 | `tools/hubsim`: writes a synthetic `hub.bin` and chunk file; a "file" source for the reader | 3 | the app runs from a recorded stream with no hardware |
| S3.4 | Feb wk 2–3 | `hubWorker.js`, `hubReader.js`, `useHub.js`; delete `useWristSensor.js` and the axis UI; diagnostics panel | 7 | connect, unplug, replug and LED flash work on the hub; counters shown |
| S3.5 | Feb wk 3 | Logger integration (§1.8) with the logger owner | 3 | replaying `hub.bin` reproduces `imu.csv` |
| S3.6 | Feb wk 4 | 10-minute hardware run with Student A (after F3) | 3 | S3 hardware row of §6 |
| S6.1 | Feb wk 3–4 | `orientation.js` and `imuBeatDetector.js` into core; synth extension with [part 02](02-core.md) | 7 | tilt and detector rows of §6 |
| S6.2 | Mar wk 3–4 (after C4.1 and ST8) | First real recordings (self, hand IMU + 240 fps phone, legato and marcato): saturation check; **annotate 2 trials and compute SD(IMU − reference) and SD(camera − reference)** with **quick first versions** of the two detectors (02's camera beat v2 and this part's IMU detector, written for this check from §4 and 02 §3, because the council prototypes aren't kept, D38) on `frames.full.jsonl`. No absolute sync is needed: per trial, fit `t_det = a + b·t_ref` (with \|b − 1\| < 100 ppm) and take the residual SD, so constant offsets and clock rate drop out. | 6 | numbers delivered by **22 March**, before the OSF submission (README §7.3) |
| S6.3 | Mar wk 1–2 | `beatFusion.js` and the systems runner in replay | 6 | fusion rows of §6 |
| S6.4 | Mar wk 2 | `analysis/maestro/camera_offset.py` (LED + xcorr) writing `session.json.sync` | 5 | LED bench row of §2.6; xcorr − LED stable |
| S6.5 | Mar wk 2–3 | Pilot (2–3 people) end to end; fix; JS-vs-VQF tilt cross-check | 5 | live = replay on ≥ 2 dev sessions recorded with a `study-v1.0` build (D26); tilt cross-check passes |
| S6.6 | Mar wk 3 | Freeze: bump `ALGORITHM_VERSIONS`; tag `prereg-v1.0`; write the pre-registration paragraphs | 2 | tag exists; OSF text drafted |
| S6.7 | Apr | `learn_bias.py`, `tune_gate.py` (dry-run on pilot data in March); run on the 4 tuning participants once they are annotated; tag `study-v1.0` | 5 | `bias_v1.json` and θ committed before any test-set comparison |

**Total ≈ 64 h**, with the prototypes reused (about 80 h without them). *Reconciled (D38): the prototypes aren't kept, so count about 80 h.* February (S3 + S6.1 = 32 h) is full at 8–10 h/week, and S4 (replay) also sits in February. March (S6.2–S6.6 = 24 h) leaves about 15 h for S5.

**What moves:**
- S6.1 starts in February while waiting for Student A's F3 hub.
- `learn_bias.py` and `tune_gate.py` move to April; they are only needed after the tuning participants are annotated.
- The shake and tap analysis goes to Student A, who owns F4 and "clock sync" in PLAN §16.

**Frozen at pre-registration (March):**
- protocol v1 and firmware v1.0 (Student A);
- the clock-fit method and parameters; the camera-offset method (LED applied, xcorr check, r ≥ 0.6);
- `orientation.js` (τ = 3 s, 2 stages, rest thresholds) and the full detector parameter table in §4;
- the shared Gaussian filter for a_peak;
- the fusion rules: ±80 ms, greedy, the gate definition with fixed vMove and vDown, the θ grid including "off", the selection and tie rules, `imuOk`, the beatInBar rule;
- the definitions of the five systems;
- the bias-learning procedure;
- the IMU exclusion rules (gap > 15 ms, |raw| ≥ 32760).

**Frozen after the tuning set (mid–late April):** the bias values and θ (`study-v1.0`; the tag names follow [part 06](06-statistics.md) §8).

---

## 8. Interfaces

### (a) What I need from other parts
- **[part 01](01-camera.md) (camera / logger):**
  - `FrameRecord.t` from `captureTime`;
  - **a new `led` field**: mean luminance of a Setup-chosen 12×12 px region of interest, computed in the frame loop;
  - dropped-frame log; 60 fps lock;
  - the logger writes `hub.bin`, `hub_chunks.csv`, `imu.csv`, `sync.csv` and the events listed in §1.8;
  - `session.clock.originPerfMs` (`performance.now()` at session start) in `session.json`.
- **[part 02](02-core.md) (core):**
  - camera `BeatEvent` with `beatInBar`;
  - declared `maxLatencyMs`;
  - **refractory ≥ 160 ms**;
  - a per-frame camera track `{t, vis, handPresent, vy, speed}` in body units/s with time-based smoothing;
  - beat hand from the handedness setting (pose landmark 16/15 and the matching Holistic hand);
  - `synth.js` built on a world-metre trajectory;
  - a module format that both Jest and the Node replay can import.
- **Replay owner:**
  - feed records in their logged arrival order;
  - "as-live" and "study" clock modes;
  - `--system` flag;
  - writes `derived/imu_hand.csv`.
- **[part 05](05-features.md) (features):** use `aUp` from `orientation.js` and the §4 Gaussian filter for a_peak. Do not write a second filter.
- **[part 06](06-statistics.md) (statistics):** the reference matcher (Hungarian: maximum count, then smallest total error, ±70 ms, [part 06](06-statistics.md) §3.1), shared by `bias.py`.
- **[part 07](07-app.md) (app):** use `useHub()`; the beat flash comes from raw detector events; IMU UI only when `'serial' in navigator`.
- **[part 08](08-deploy.md) (deploy):** the **research** build must not block `serial` (it is served on `localhost:4100` without `_headers`, which is already the case); the public `_headers` keep `serial=()` because the public app is camera-only. Same-origin worker script; no COOP/COEP needed.
- **Student A:**
  - firmware per §1, following the §1.4 rules;
  - per-sensor ODR measurement;
  - Python decoder passing the fixture;
  - 6-position calibration JSON (`{accelOffsetG[3], accelScale[3]}` per board and sensor);
  - shake, LED and tap tests;
  - VQF tilt for the cross-check.

### (b) What I provide
- `src/core/imu/packets.js`: `createHubDecoder`, `encodeFrame`, `encodeImuPayload`, `crc16`, `cobsEncode`, `cobsDecode`, `TYPE`
- `src/core/imu/imuStream.js`: `createImuStream` → `ImuSample`, sync events, stats
- `src/core/sync/clockFit.js`: `createUnwrapper`, `lowerEnvelopeFit`, `createOnlineClockFit`, `offlineClockFit`
- `src/core/imu/orientation.js`: `createTiltFilter`, `createRestDetector`
- `src/core/beats/imuBeatDetector.js`: `createImuBeatDetector`, `IMU_BEAT_VERSION`, `maxLatencyMs = 150`
- `src/core/fusion/beatFusion.js`: `createBeatFusion({mode, bias, gate, …})`, `SYSTEMS`
- `src/capture/hubWorker.js`, `src/capture/hubReader.js`, `src/hooks/useHub.js`
- `tools/hubsim/`; fixtures `hub-v1.bin` and `.expected.jsonl`
- `analysis/maestro/camera_offset.py`, `analysis/maestro/bias.py`, `analysis/maestro/tune_gate.py` (inside [part 06](06-statistics.md)'s package)
- **Contract changes I propose:**
  - `ImuSample.tHubUs` and the flags bit layout (§1.6);
  - `FrameRecord.led`;
  - `BeatEvent.system`;
  - detectors export `maxLatencyMs`;
  - session files `hub.bin`, `hub_chunks.csv`, `sync.csv`;
  - `session.json` gets `imu` and `sync` blocks.

### (c) Open questions and disagreements with PLAN.md
1. **H1 may be limited by the reference definition, not by sensor precision.**
   - In my motion model, the IMU acceleration peak sits a variable distance from the lowest point: about 4 ms SD on marcato, 19–35 ms on legato, where the bottom of the stroke is flat.
   - Annotators also mark a flat bottom imprecisely.
   - The annotated "clean" trials are mostly legato (4/4 legato 60, 3/4 legato 120). Even a perfect IMU could miss the 40% target there.
   - **Proposal:** run S6.2 before pre-registration. If the IMU's SD against the reference is at least 0.6 × the camera's, set H1's effect size from the pilot. Also pre-register a descriptive split by articulation.
   - This is model-dependent; real data decides.
2. **Rule 4 refinement.** I add "camera is tracking" and "coverage" conditions and put "off" in the θ grid. PLAN §10 says only "visibility above a set level". This is within the spirit of PLAN, but the lead should confirm.
3. **Ownership of clock sync.** PLAN §16 gives "clock sync" to Student A. Proposed split: Student A owns the firmware timestamps and the shake, LED and tap tests with their pass/fail. Student B owns `clockFit.js` and the camera↔IMU offset.
4. **225 Hz gyro.** Possibly 220 Hz **(verify)**. Nothing breaks, but PLAN should say "~225 Hz".
5. **Holistic's visibility smoothing.** *Resolved:* `smoothLandmarks` is `false` everywhere and positions are smoothed in core ([decision log](README.md#5-decision-log), D5).
6. **Live fused output lags about 300 ms.** That is fine for after-trial feedback. The live flash uses the raw IMU detector, about 30–80 ms.
