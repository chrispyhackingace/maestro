import { useEffect, useRef, useState } from "react";
import Rehearsal from "./Rehearsal";
import { useMediaPipeConducting } from "../hooks/useMediaPipeConducting";
import { useOrchestra, tempoRate } from "../hooks/useOrchestra";
import { useWristSensor } from "../hooks/useWristSensor";
import Podium, { matchPoint, useStableCue } from "./Podium";
import "./ConductingCoach.css";

const names = ["Strings", "Woodwinds", "Brass", "Percussion"];
const initialLevels = volume => Object.fromEntries(names.map((_, i) => [i + 1, volume]));
const formatTime = time => Math.floor(time / 60) + ":" + String(Math.floor(time % 60)).padStart(2, "0");

export default function ConductingCoach() {
  const [mode, setMode] = useState("Virtual");
  const [liveTarget, setLiveTarget] = useState(96);
  const [liveRunning, setLiveRunning] = useState(false);
  const [liveSession, setLiveSession] = useState({ beats: 0, tempoSum: 0, tempoCount: 0 });
  const lastLiveBeat = useRef(null);
  const [theme, setTheme] = useState("dark");
  const [trialSource, setSource] = useState("sensor");
  const source = mode === "Research" ? trialSource : "sensor";
  const [pending, setPending] = useState(false);
  const [photo, setPhoto] = useState(null);
  const [marks, setMarks] = useState({});
  const [events, setEvents] = useState([]);
  const startTime = useRef(0);
  const [cues, setCues] = useState([]);
  const [duration, setDuration] = useState(0);
  const [sessionTarget, setSessionTarget] = useState(96);
  useEffect(() => () => { if (photo) URL.revokeObjectURL(photo); }, [photo]);
  const [originalBpm, setOriginalBpm] = useState(96);
  const [followTempo, setFollowTempo] = useState(true);
  const [background, setBackground] = useState(0.3);
  const [levels, setLevels] = useState(() => initialLevels(0.3));
  const [rate, setRate] = useState(1);
  const [manualCue, setManualCue] = useState(null);
  const [recording, setRecording] = useState(false);
  const [rows, setRows] = useState([]);
  const [sections, setSections] = useState(() => names.map((name, index) => ({
    id: index + 1, name, enabled: true, audioUrl: null, audioName: ""
  })));
  const urls = useRef({});
  const camera = useMediaPipeConducting({ targetBpm: mode === "Live" ? liveTarget : originalBpm });
  const wrist = useWristSensor();
  const sensorMode = source === "sensor";
  const motion = sensorMode ? wrist.data : camera.analysis;
  const tracking = sensorMode ? wrist.status.startsWith("Connected") && wrist.data.sample !== null : camera.status === "running" && camera.analysis.leftHandDetected;
  const pointer = camera.status === "running" ? camera.pointer : null;
  const mapped = useStableCue(mode === "Live" && photo ? matchPoint(pointer, marks, sections) : null);
  const cue = mode === "Live" && photo ? mapped : pointer ? camera.activeQuadrant : mode === "Virtual" ? manualCue : null;
  const ready = !pending && tracking && camera.status === "running" && sections.some(s => s.enabled) &&
    (!photo || sections.every(s => !s.enabled || marks[s.id]?.aim));
  const selected = sections.find(section => section.id === cue && section.enabled);
  useEffect(() => {
    if (!liveRunning) return;
    const time = Math.round(performance.now() - startTime.current);
    const name = selected?.name || "";
    setCues(old => [...old, { time, name }]);
  }, [liveRunning, selected?.name]);
  const mixer = useOrchestra(sections, levels, rate);
  const lastLoggedBeat = useRef(null);
  const [beatFlash, setBeatFlash] = useState(false);
  const beatTimer = useRef(null);

  useEffect(() => () => Object.values(urls.current).forEach(url => URL.revokeObjectURL(url)), []);

  useEffect(() => () => clearTimeout(beatTimer.current), []);
  useEffect(() => {
    if (motion.beatTime == null || !tracking) return;
    clearTimeout(beatTimer.current);
    setBeatFlash(true);
    beatTimer.current = setTimeout(() => setBeatFlash(false), 180);
  }, [motion.beatTime, tracking]);

  useEffect(() => {
    if (mode !== "Virtual") return;
    if (!followTempo) { setRate(1); return; }
    if (tracking && motion.bpm > 0) {
      setRate(previous => previous + (tempoRate(motion.bpm, originalBpm) - previous) * 0.25);
    }
  }, [motion.bpm, motion.beatTime, tracking, originalBpm, followTempo, mode]);

  useEffect(() => {
    if (mode !== "Virtual" || !selected || !tracking || motion.dynamicIntensity < 0.06) return;
    const target = background + (1 - background) * motion.dynamicIntensity;
    setLevels(previous => ({ ...previous, [selected.id]: previous[selected.id] + (target - previous[selected.id]) * 0.35 }));
  }, [selected, tracking, motion.dynamicIntensity, background, mode]);

  useEffect(() => {
    if (!liveRunning || mode !== "Live" || !tracking || motion.beatTime == null) return;
    const key = source + ":" + motion.beatTime;
    if (lastLiveBeat.current === key) return;
    lastLiveBeat.current = key;
    setEvents(previous => [...previous, { time: Math.round(motion.beatTime - startTime.current), source,
      bpm: motion.bpm, intensity: motion.dynamicIntensity, cue: selected?.name || "", type: "detected" }]);
    setLiveSession(previous => ({
      beats: previous.beats + 1,
      tempoSum: previous.tempoSum + (motion.bpm || 0),
      tempoCount: previous.tempoCount + (motion.bpm > 0 ? 1 : 0)
    }));
  }, [liveRunning, mode, tracking, motion.beatTime, motion.bpm, motion.dynamicIntensity, selected?.name, source]);

  useEffect(() => {
    if (!recording || motion.beatTime == null || !tracking) return;
    const key = source + ":" + motion.beatTime;
    if (lastLoggedBeat.current === key) return;
    lastLoggedBeat.current = key;
    setRows(previous => [...previous, { time: motion.beatTime, source, bpm: motion.bpm, intensity: motion.dynamicIntensity, cue: selected?.name || "", type: "detected" }]);
  }, [recording, motion.beatTime, motion.bpm, motion.dynamicIntensity, source, selected?.name, tracking]);

  function chooseAudio(section, file) {
    if (!file) return;
    mixer.pause();
    const url = URL.createObjectURL(file);
    if (urls.current[section.id]) URL.revokeObjectURL(urls.current[section.id]);
    urls.current[section.id] = url;
    setSections(previous => previous.map(item => item.id === section.id ? { ...item, audioUrl: url, audioName: file.name } : item));
    mixer.seek(0);
  }

  function exportCsv(data = rows, filename = "maestro-trial.csv") {
    const csv = ["time_ms,source,bpm,intensity,section,event", ...data.map(row => [row.time, row.source, row.bpm, row.intensity, row.cue, row.type].join(","))].join("\n");
    const url = URL.createObjectURL(new Blob([csv], { type: "text/csv" }));
    const link = document.createElement("a");
    link.href = url;
    link.download = filename;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  const loaded = sections.filter(section => section.audioUrl).length;
  const resetMix = value => { setBackground(value); setLevels(initialLevels(value)); };
  const changeMode = view => {
    if (view === mode) return;
    if (view !== "Virtual") mixer.pause();
    if (liveRunning) toggleLiveSession();
    setRecording(false);
    setMode(view);
  };
  const liveBpm = tracking && motion.bpm > 0 ? Math.round(motion.bpm) : null;
  const deviation = liveBpm === null ? null : liveBpm - liveTarget;
  function toggleLiveSession() {
    if (liveRunning) {
      setDuration(Math.round(performance.now()-startTime.current));
      setLiveRunning(false);
      return;
    }
    setSessionTarget(liveTarget);
    setCues([]);
    wrist.reset();
    startTime.current = performance.now();
    setEvents([]);
    lastLiveBeat.current = motion.beatTime == null ? null : source + ":" + motion.beatTime;
    setLiveSession({ beats: 0, tempoSum: 0, tempoCount: 0 });
    setLiveRunning(true);
  }
  return (
    <main className={`maestro theme-${theme}`}>
      <header className="masthead">
        <a className="wordmark" href="#virtual" onClick={event => { event.preventDefault(); changeMode("Virtual"); }}>Maestro</a>
        <nav aria-label="Workspace views">
          {["Virtual", "Live", "Setup", "Research"].map(view => <button key={view} aria-current={mode === view ? "page" : undefined} onClick={() => changeMode(view)}>{view}</button>)}
        </nav>
        <button className="theme-button" onClick={() => setTheme(theme === "light" ? "dark" : "light")} aria-label="Change appearance">{theme === "light" ? "Dark mode" : "Light mode"}</button>
      </header>

      <div className="workspace">
        <section className="performance" hidden={mode !== "Virtual"}>
          <div className="page-heading performance-heading"><div className="performance-status"><span>{loaded} / 4 tracks</span><span>{selected?.name || "No cue"}</span></div><div className="tempo-display" aria-label="Orchestra playback tempo"><span className={beatFlash ? "pulse active" : "pulse"} /> <strong>{Math.round(originalBpm * rate)}</strong><span>BPM</span></div></div>
          <div className="orchestra-stage" aria-label="Orchestra section cueing area">
            {sections.map(section => <button key={section.id} disabled={!section.enabled} onClick={() => setManualCue(section.id)} className={`section-tile ${selected?.id === section.id ? "selected" : ""}`}>
              <img src={`/section-images/${section.name.toLowerCase()}.svg`} alt="" />
              <div className="section-caption"><div><h2>{section.name}</h2><span>{!section.enabled ? "Muted" : !section.audioUrl ? "No recording" : selected?.id === section.id ? "Cued" : "In the mix"}</span></div><strong>{Math.round(levels[section.id] * 100)}<small>%</small></strong></div>
              <div className="level-track"><span style={{ width: `${section.enabled && section.audioUrl ? levels[section.id] * 100 : 0}%` }} /></div>
            </button>)}
            {camera.status === "running" && camera.pointer && <span className="pointer" style={{ left: `${camera.pointer.x * 100}%`, top: `${camera.pointer.y * 100}%` }} />}
          </div>
          <div className="transport-panel">
            <button className="primary" onClick={mixer.play}>{mixer.playing || mixer.busy ? "Pause orchestra" : "Play orchestra"}</button>
            <span>{formatTime(mixer.position)}</span>
            <input type="range" aria-label="Music position" min="0" max={mixer.duration || 1} step=".01" value={Math.min(mixer.position, mixer.duration || 1)} disabled={!mixer.duration} onChange={event => mixer.seek(Number(event.target.value))} />
            <span>{formatTime(mixer.duration)}</span>
            <button onClick={() => mixer.seek(0)}>Restart</button>
          </div>
          {mixer.error && <p role="alert" className="error">{mixer.error}</p>}
          {!loaded && <p className="hint">Add recordings in <button className="text-button" onClick={() => changeMode("Setup")}>Setup</button> to begin.</p>}
        </section>

        <section className="live-view" hidden={mode !== "Live"}>
          <div className="page-heading live-heading">
            <div><h1>Live orchestra</h1><p>Monitor your conducting during rehearsal. Musicians follow your gestures as usual.</p></div>
            <button className="primary" disabled={!liveRunning && !ready} onClick={toggleLiveSession}>{liveRunning ? "End rehearsal" : "Start rehearsal"}</button>
          </div>
          <div className="live-meter">
            <div>
              <span className="live-label">Conducted tempo</span>
              <div className="live-tempo"><span className={beatFlash ? "pulse active" : "pulse"} /><strong>{liveBpm ?? "—"}</strong><span>BPM</span></div>
              <p>{deviation === null ? "Waiting for detected beats" : Math.abs(deviation) <= 3 ? "On target" : Math.abs(deviation) + " BPM " + (deviation > 0 ? "fast" : "slow")}</p>
            </div>
            <label className="live-target">Target BPM<input disabled={liveRunning} type="number" min="35" max="240" value={liveTarget} onChange={event => setLiveTarget(Math.max(35, Math.min(240, Number(event.target.value) || 96)))} /></label>
            <div className="live-intensity"><span className="live-label">Gesture intensity</span><strong>{tracking ? Math.round(motion.dynamicIntensity * 100) + "%" : "—"}</strong><div className="live-intensity-track"><span style={{width: (tracking ? motion.dynamicIntensity * 100 : 0) + "%"}} /></div></div>
          </div>
          <div className="live-cue-heading"><h2>Section cues</h2><span>{selected ? selected.name + " cued" : "No active cue"}</span></div>
          {!ready && <p className="hint">Start the camera, connect the left wrist IMU and calibrate each enabled section if using a photo.</p>}
          <Podium {...{setPending, setSections, photo, setPhoto, marks, setMarks, sections, pointer, selected}} locked={liveRunning}/>
          {!photo && <div className="live-sections" aria-label="Live orchestra section cueing area">
            {sections.map(section => <button key={section.id} disabled={!section.enabled} className={selected?.id === section.id ? "live-section selected" : "live-section"}><span>{section.name}</span><small>{!section.enabled ? "Not present" : selected?.id === section.id ? "Selected" : "Available"}</small></button>)}
            {camera.status === "running" && camera.pointer && <span className="pointer" style={{left: camera.pointer.x * 100 + "%", top: camera.pointer.y * 100 + "%"}} />}
          </div>}
          <div className="live-summary">
            <div><span>Rehearsal</span><strong>{liveRunning ? "In progress" : liveSession.beats ? "Ended" : "Ready"}</strong></div>
            <div><span>Detected beats</span><strong>{liveSession.beats}</strong></div>
            <div><span>Mean detected tempo</span><strong>{liveSession.tempoCount ? Math.round(liveSession.tempoSum / liveSession.tempoCount) + " BPM" : "—"}</strong></div>
          </div>
          {!liveRunning && duration > 0 && <div className="settings-card">
            <div className="button-row"><h2>Rehearsal report</h2><button onClick={() => exportCsv(events, "maestro-rehearsal.csv")}>Download beat log</button></div>
            <Rehearsal {...{events, cues, duration}} target={sessionTarget}/>
            <p>Detected beats by pointing target · mean wrist intensity. Starting another rehearsal replaces this report.</p>
            {[...names, ""].map(name => {
              const beats = events.filter(event => event.cue === name);
              return beats.length ? <div className="form-row" key={name}><strong>{name || "No clear target"}</strong>
                <span>{beats.length} beats · {Math.round(100 * beats.reduce((sum,b) => sum + b.intensity, 0) / beats.length)}%</span></div> : null;
            })}
          </div>}
          <p className="hint">Tempo and gesture intensity describe your movement. Maestro does not measure the musicians' timing or acoustic volume.</p>
        </section>

        <section className="settings" hidden={mode !== "Setup"}>
          <div className="page-heading"><h1>Setup</h1></div>
          <div className="settings-card"><h2>Orchestra sections and recordings</h2><p>Enable the sections present in your orchestra. Audio is only needed for Virtual mode; use stems from the same performance with matching start points and lengths.</p>
            {sections.map(section => <div key={section.id} className="track-row"><strong>{section.name}</strong><label className="file-picker">{section.audioName || "Choose audio"}<input type="file" accept="audio/*" aria-label={`Upload audio for ${section.name}`} onChange={event => chooseAudio(section, event.target.files?.[0])}/></label><label><input type="checkbox" checked={section.enabled} onChange={() => setSections(previous => previous.map(item => item.id === section.id ? {...item, enabled: !item.enabled} : item))}/> Enabled</label></div>)}
            <label className="form-row">Original recording tempo (BPM)<input type="number" min="35" max="240" value={originalBpm} onChange={event => setOriginalBpm(Math.max(35, Math.min(240, Number(event.target.value) || 96)))} /></label>
            <label className="form-row">Follow conducting tempo <input type="checkbox" checked={followTempo} onChange={event => setFollowTempo(event.target.checked)} /></label>
            <label className="form-row">Background volume <input type="range" min="0" max="1" step=".01" value={background} onChange={event => resetMix(Number(event.target.value))}/><span>{Math.round(background * 100)}%</span></label>
            <button onClick={() => resetMix(background)}>Reset section levels</button>
          </div>
          <div className="settings-card"><h2>Motion input</h2><p>Virtual and Live use the left wrist IMU for beats and intensity.</p>
            <p>Right-hand section cues always use the camera. USB firmware must stream seven comma-separated fields at 115200 baud.</p>
            <div className="button-row"><button onClick={wrist.connect}>Connect wrist sensor</button><button onClick={wrist.disconnect}>Disconnect</button><span role="status">{wrist.status}</span></div>
            <label className="form-row">Gyroscope axis <select value={wrist.axis} onChange={event => wrist.setAxis(Number(event.target.value))}>{["X","Y","Z"].map((axis,i) => <option key={axis} value={i}>{axis}</option>)}</select></label>
            <label className="form-row">Stroke direction <select value={wrist.direction} onChange={event => wrist.setDirection(Number(event.target.value))}><option value={1}>Positive then negative</option><option value={-1}>Negative then positive</option></select></label>
            <p>Choose the axis that reverses during a downstroke and rebound. USB detection thresholds are provisional until tested on hardware.</p>
          </div>
        </section>

        <section className="research" hidden={mode !== "Research"}>
          <div className="page-heading"><h1>Research</h1></div>
          <label className="form-row">Left hand <select disabled={recording} value={trialSource} onChange={e => setSource(e.target.value)}><option value="camera">Camera only</option><option value="sensor">Camera + USB wrist sensor</option></select></label>
          <div className="settings-card"><div className="button-row"><button className="primary" onClick={() => setRecording(!recording)}>{recording ? "Stop recording" : "Record trial"}</button><button disabled={!recording} onClick={() => setRows(previous => [...previous, {time: performance.now(), source, bpm: "", intensity: "", cue: "", type: "manual_reference"}])}>Mark reference beat</button><button disabled={!rows.length || recording} onClick={() => exportCsv()}>Export CSV</button><button disabled={recording} onClick={() => setRows([])}>Clear</button></div>
          <p>{rows.length} events · {source === "camera" ? "Camera only" : "Camera + USB sensor"} · Manual marks are approximate references.</p>
          <div className="research-table"><table><thead><tr><th>Time (ms)</th><th>Input</th><th>Event</th><th>BPM</th><th>Intensity</th></tr></thead><tbody>{rows.slice(-20).reverse().map((row,i) => <tr key={i}><td>{Math.round(row.time)}</td><td>{row.source}</td><td>{row.type}</td><td>{row.bpm === "" ? "—" : Math.round(row.bpm)}</td><td>{row.intensity === "" ? "—" : row.intensity.toFixed(2)}</td></tr>)}</tbody></table>{!rows.length && <p>No trial data yet.</p>}</div></div>
          <div className="settings-card"><h2>Input diagnostics</h2><dl className="diagnostics"><dt>Camera frames</dt><dd>{camera.analysis.frameCount}</dd><dt>Left hand visible</dt><dd>{camera.analysis.leftHandDetected ? "Yes" : "No"}</dd><dt>Right hand visible</dt><dd>{camera.analysis.rightHandDetected ? "Yes" : "No"}</dd><dt>Wrist samples</dt><dd>{wrist.data.count}</dd><dt>Latest IMU sample</dt><dd>{wrist.data.sample?.map(n => n.toFixed(2)).join(", ") || "—"}</dd></dl></div>
        </section>

        <aside className="sidebar">
          <div className="camera-card"><h2>Camera</h2><div className="camera-view"><video ref={camera.videoRef} autoPlay muted playsInline/><canvas ref={camera.canvasRef}/>{camera.status !== "running" && <span className="camera-message">{camera.status === "starting" ? "Starting camera…" : "Camera is off"}</span>}</div>
          <div className="button-row"><button onClick={camera.start} disabled={camera.status === "running" || camera.status === "starting"}>Start camera</button><button onClick={camera.stop} disabled={camera.status === "idle"}>Stop</button></div>{camera.error && <p role="alert" className="error">{camera.error}</p>}</div>
          <div className="reading-card"><h2>Conducting</h2>{sensorMode && <p className="hint">Left wrist · {wrist.status} {!tracking && <button className="text-button" onClick={wrist.connect}>Connect IMU</button>}</p>}<dl className="readings"><div><dt>Detected tempo</dt><dd>{tracking && motion.bpm ? Math.round(motion.bpm) + " BPM" : "—"}</dd></div><div><dt>Gesture intensity</dt><dd>{tracking ? Math.round(motion.dynamicIntensity * 100) + "%" : "—"}</dd></div>{mode === "Research" && <div><dt>Playback speed</dt><dd>{rate.toFixed(2)}×</dd></div>}</dl><button onClick={() => { camera.reset(); wrist.reset(); setRate(1); resetMix(background); setManualCue(null); }}>Reset conducting</button></div>
        </aside>
      </div>
      <div hidden>{sections.map(section => section.audioUrl && <audio key={section.id} ref={element => { if (element) mixer.audioRefs.current[section.id] = element; else delete mixer.audioRefs.current[section.id]; }} src={section.audioUrl} preload="auto"/>)}</div>
    </main>
  );
}
