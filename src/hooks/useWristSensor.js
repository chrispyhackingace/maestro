import { useCallback, useEffect, useRef, useState } from "react";
import { TempoEstimator } from "../motion/TempoEstimator";

const empty = { bpm: 0, dynamicIntensity: 0, beatTime: null, sample: null, consistency: 0, count: 0 };

export function useWristSensor() {
  const session = useRef(null);
  const model = useRef({ tempo: new TempoEstimator(), armed: false, lastBeat: -Infinity, energy: 0 });
  const [status, setStatus] = useState("Disconnected");
  const [data, setData] = useState(empty);
  const [axis, setAxis] = useState(0);
  const [direction, setDirection] = useState(1);
  const config = useRef({ axis, direction });
  useEffect(() => { config.current = { axis, direction }; model.current.armed = false; }, [axis, direction]);

  const reset = useCallback(() => {
    model.current = { tempo: new TempoEstimator(), armed: false, lastBeat: -Infinity, energy: 0 };
    setData(empty);
  }, []);

  const disconnect = useCallback(async () => {
    const current = session.current;
    session.current = null;
    if (current) {
      try { await current.reader?.cancel(); } catch {}
      // The read loop releases its lock and closes the port in finally.
    }
    setStatus("Disconnected");
    reset();
  }, [reset]);

  const connect = async () => {
    if (!navigator.serial) { setStatus("USB serial requires desktop Chrome or Edge."); return; }
    if (session.current) return;
    setStatus("Connecting…");
    const current = {};
    session.current = current;
    try {
      current.port = await navigator.serial.requestPort();
      if (session.current !== current) return;
      await current.port.open({ baudRate: 115200 });
      if (session.current !== current) return;
      current.reader = current.port.readable.getReader();
      setStatus("Connected — USB");
      reset();
      const decoder = new TextDecoder();
      let buffer = "";
      let count = 0;
      while (session.current === current) {
        const { value, done } = await current.reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split("\n");
        buffer = lines.pop();
        if (buffer.length > 1024) buffer = "";
        for (const line of lines) {
          const fields = line.trim().split(",");
          if (fields.length !== 7 || fields.some(field => !field.trim() || !Number.isFinite(Number(field)))) continue;
          const [time, ax, ay, az, gx, gy, gz] = fields.map(Number);
          const state = model.current;
          const velocity = [gx, gy, gz][config.current.axis] * config.current.direction;
          if (time < state.lastBeat) { state.tempo.reset(); state.lastBeat = -Infinity; state.armed = false; }
          if (velocity > 0.8) state.armed = true;
          let beatTime = null;
          if (state.armed && velocity < -0.25) {
            state.armed = false;
            if (time - state.lastBeat >= 260) {
              state.lastBeat = time;
              state.tempo.ingestBeat(time);
              state.beatTime = beatTime = performance.now();
            }
          }
          const intensity = Math.min(1, Math.hypot(gx, gy, gz) / 5);
          state.energy += (intensity - state.energy) * 0.12;
          count++;
          if (beatTime !== null || count % 10 === 0) {
            setData({ ...state.tempo.getTempo(), dynamicIntensity: state.energy, beatTime: state.beatTime ?? null,
              sample: [time, ax, ay, az, gx, gy, gz], count });
          }
        }
      }
    } catch (error) {
      current.error = error.message || "Connection failed";
    } finally {
      try { current.reader?.releaseLock(); } catch {}
      try { await current.port?.close(); } catch {}
      if (session.current === current) { session.current = null; setStatus(current.error || "Disconnected"); reset(); }
    }
  };

  useEffect(() => () => { void disconnect(); }, [disconnect]);
  return { status, data, axis, setAxis, direction, setDirection, connect, disconnect, reset };
}
