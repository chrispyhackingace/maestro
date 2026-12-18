import { useCallback, useEffect, useRef, useState } from "react";
import { useMediaPipeConducting } from "../hooks/useMediaPipeConducting";
import "./ConductingCoach.css";

const SECTION_NAMES = ["Strings", "Woodwinds", "Brass", "Percussion"];

function useSectionMedia() {
  const [sections, setSections] = useState(() =>
    SECTION_NAMES.map((name, index) => ({
      id: index + 1,
      name,
      enabled: true,
      imageUrl: `/section-images/${name.toLowerCase()}.svg`,
      audioUrl: null,
      audioName: "",
    })),
  );
  const urlsRef = useRef([]);

  const chooseAudio = useCallback((id, file) => {
    if (!file || !file.type.startsWith("audio/")) return;
    const audioUrl = URL.createObjectURL(file);
    setSections((current) => current.map((section) => {
      if (section.id !== id) return section;
      if (section.audioUrl) URL.revokeObjectURL(section.audioUrl);
      return { ...section, audioUrl, audioName: file.name };
    }));
  }, []);

  useEffect(() => {
    urlsRef.current = sections.map((section) => section.audioUrl).filter(Boolean);
  }, [sections]);

  useEffect(() => () => urlsRef.current.forEach((url) => URL.revokeObjectURL(url)), []);
  const toggleSection = useCallback((id) => {
    setSections((current) => current.map((section) =>
      section.id === id ? { ...section, enabled: !section.enabled } : section,
    ));
  }, []);

  return { sections, chooseAudio, toggleSection };
}

function FloatingWindow({ title, icon, children, initial, className = "", onClose }) {
  const [position, setPosition] = useState(initial);
  const dragRef = useRef(null);

  const beginDrag = (event) => {
    if (event.target.closest("button, input, label")) return;
    dragRef.current = { x: event.clientX, y: event.clientY, left: position.x, top: position.y };
    event.currentTarget.setPointerCapture(event.pointerId);
  };
  const moveDrag = (event) => {
    if (!dragRef.current) return;
    const width = event.currentTarget.parentElement?.offsetWidth || 300;
    const height = event.currentTarget.parentElement?.offsetHeight || 200;
    setPosition({
      x: Math.max(8, Math.min(window.innerWidth - width - 8, dragRef.current.left + event.clientX - dragRef.current.x)),
      y: Math.max(8, Math.min(window.innerHeight - height - 8, dragRef.current.top + event.clientY - dragRef.current.y)),
    });
  };

  return (
    <section className={`floating-window ${className}`} style={{ left: position.x, top: position.y }}>
      <header className="window-titlebar" onPointerDown={beginDrag} onPointerMove={moveDrag} onPointerUp={() => { dragRef.current = null; }}>
        <span><span className="window-icon">{icon}</span>{title}</span>
        {onClose && <button type="button" className="window-close" onClick={onClose} aria-label={`Close ${title}`}>×</button>}
      </header>
      <div className="window-content">{children}</div>
    </section>
  );
}

function Metric({ label, value, accent }) {
  return <div className="metric"><span>{label}</span><strong className={accent ? "metric-accent" : ""}>{value}</strong></div>;
}

function formatTime(seconds) {
  if (!Number.isFinite(seconds)) return "0:00";
  return `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, "0")}`;
}

export default function ConductingCoach() {
  const [targetBpm, setTargetBpm] = useState(96);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [workspaceOpen, setWorkspaceOpen] = useState(true);
  const [theme, setTheme] = useState("dark");
  const { sections, chooseAudio, toggleSection } = useSectionMedia();
  const [orchestraPlaying, setOrchestraPlaying] = useState(false);
  const orchestraPlayingRef = useRef(false);
  const [audioError, setAudioError] = useState("");
  const [backgroundVolume, setBackgroundVolume] = useState(0.3);
  const [playhead, setPlayhead] = useState(0);
  const [duration, setDuration] = useState(0);
  const audioRefs = useRef({});
  const { videoRef, canvasRef, status, error, analysis, pointer, hoveredQuadrant, activeQuadrant, start, stop, reset } =
    useMediaPipeConducting({ targetBpm });

  const running = status === "running";
  const starting = status === "starting";
  const pointedSection = sections[activeQuadrant - 1];
  const activeSection = pointedSection?.enabled ? pointedSection : null;
  const trackVolume = useCallback((section) => !section.enabled ? 0 : activeSection?.id === section.id
    ? Math.min(1, backgroundVolume + analysis.dynamicIntensity * (1 - backgroundVolume))
    : backgroundVolume, [activeSection?.id, analysis.dynamicIntensity, backgroundVolume]);

  useEffect(() => {
    sections.forEach((section) => {
      const audio = audioRefs.current[section.id];
      if (!audio) return;
      audio.muted = !section.enabled;
      audio.volume = trackVolume(section);
      if (orchestraPlayingRef.current && audio.paused) {
        audio.play().catch(() => setAudioError("Press Play orchestra again to allow browser audio playback."));
      }
    });
  }, [orchestraPlaying, sections, trackVolume]);

  useEffect(() => {
    const timer = window.setInterval(() => {
      const tracks = Object.values(audioRefs.current).filter(Boolean);
      const lead = tracks.find((audio) => Number.isFinite(audio.duration) && audio.duration > 0);
      if (!lead) return;
      setPlayhead(lead.currentTime);
      setDuration(Math.max(...tracks.map((audio) => Number.isFinite(audio.duration) ? audio.duration : 0)));
    }, 150);
    return () => window.clearInterval(timer);
  }, []);

  const seekOrchestra = (nextTime) => {
    Object.values(audioRefs.current).filter(Boolean).forEach((audio) => {
      if (Number.isFinite(audio.duration) && audio.duration > 0) {
        audio.currentTime = Math.min(nextTime, Math.max(0, audio.duration - 0.01));
      }
    });
    setPlayhead(nextTime);
  };

  const toggleOrchestra = async () => {
    const tracks = Object.values(audioRefs.current).filter(Boolean);
    if (!tracks.length) {
      setAudioError("Upload at least one section audio track first.");
      return;
    }
    setAudioError("");
    if (orchestraPlayingRef.current) {
      orchestraPlayingRef.current = false;
      tracks.forEach((audio) => audio.pause());
      setOrchestraPlaying(false);
      return;
    }
    const results = await Promise.allSettled(tracks.map((audio) => audio.play()));
    if (results.some((result) => result.status === "rejected")) {
      orchestraPlayingRef.current = false;
      setAudioError("The browser blocked playback. Press Play orchestra again.");
    } else {
      orchestraPlayingRef.current = true;
      setOrchestraPlaying(true);
    }
  };

  return (
    <main className={`coach-shell theme-${theme}`}>
      <div className="quadrant-stage" aria-label="Orchestra section cueing area">
        {sections.map((section) => (
          <div key={section.id} className={`quadrant quadrant-${section.id} ${activeSection?.id === section.id ? "is-active" : ""} ${hoveredQuadrant === section.id ? "is-hovered" : ""} ${!section.enabled ? "is-disabled" : ""}`}>
            {section.imageUrl && <img src={section.imageUrl} alt="" />}
            <div className="quadrant-shade" />
            <div className="track-level">
              <strong>{section.name}</strong>
              <span>{!section.enabled ? "Off" : section.audioUrl ? `${Math.round(trackVolume(section) * 100)}%` : "No audio"}</span>
              {section.audioUrl && <i><b style={{ width: `${trackVolume(section) * 100}%` }} /></i>}
            </div>
            {activeSection?.id === section.id && <div className="cue-pill">CUE ACTIVE</div>}
            {!section.enabled && <div className="disabled-pill">SECTION OFF</div>}
          </div>
        ))}
        <div className="crosshair crosshair-v" /><div className="crosshair crosshair-h" />
        {pointer && <div className="cue-pointer" style={{ left: `${pointer.x * 100}%`, top: `${pointer.y * 100}%` }}><span /></div>}
        <h1 className="brand"><strong>Maestro</strong><small>Conductor’s practice room</small></h1>
        <div className="top-actions">
          {!workspaceOpen && <button type="button" onClick={() => setWorkspaceOpen(true)}>Open workspace</button>}
          <button type="button" onClick={() => setSettingsOpen((open) => !open)}>Settings</button>
        </div>
      </div>

      <FloatingWindow title="Conductor Camera" icon="◉" initial={{ x: 26, y: 104 }} className="camera-window">
        <div className="camera-view">
          <video ref={videoRef} autoPlay muted playsInline />
          <canvas ref={canvasRef} />
          {!running && <div className="camera-placeholder"><span>◎</span>{starting ? "Initializing tracking…" : "Camera offline"}</div>}
          <div className={`beat-light ${analysis.beatDetected ? "active" : ""}`} />
          {running && <span className="live-badge">● LIVE</span>}
        </div>
        <div className="camera-toolbar">
          <button className="primary-button" type="button" onClick={start} disabled={running || starting}>{starting ? "Starting…" : "Start camera"}</button>
          <button type="button" onClick={stop} disabled={!running && !starting}>Stop</button>
          <button type="button" onClick={reset}>Reset</button>
        </div>
        {error && <div className="error">{error}</div>}
      </FloatingWindow>

      {workspaceOpen && <FloatingWindow title="Conductor Workspace" icon="⌁" initial={{ x: Math.max(470, window.innerWidth - 450), y: 104 }} className="workspace-window" onClose={() => setWorkspaceOpen(false)}>
        <div className="active-readout">
          <span>Current cue</span>
          <strong>{activeSection?.name ?? "No section selected"}</strong>
          {!activeSection && <small>Point with your right index finger to cue a section.</small>}
        </div>
        <div className="metrics-grid">
          <Metric label="Tempo" value={analysis.bpm ? `${Math.round(analysis.bpm)}` : "—"} accent />
          <Metric label="Stability" value={`${Math.round(analysis.consistency * 100)}%`} />
          <Metric label="Dynamics" value={analysis.dynamicLabel.toUpperCase()} />
          <Metric label="Confidence" value={`${Math.round(analysis.beatConfidence * 100)}%`} />
        </div>
        <div className="feedback"><span>COACH FEEDBACK</span><strong>{analysis.feedback}</strong><small>{analysis.messages[1] || "Start with a clear downward stroke and rebound."}</small></div>
        <div className="orchestra-controls">
          <button type="button" className={orchestraPlaying ? "is-playing" : ""} onClick={toggleOrchestra}>{orchestraPlaying ? "Pause orchestra" : "Play orchestra"}</button>
          {!sections.some((section) => section.audioUrl) && <small>Add a section track to hear the orchestra.</small>}
        </div>
        <label className="background-volume">
          <span>Background volume</span>
          <input aria-label="Background volume" type="range" min="0" max="100" step="1" value={Math.round(backgroundVolume * 100)} onChange={(event) => setBackgroundVolume(Number(event.target.value) / 100)} />
          <strong>{Math.round(backgroundVolume * 100)}%</strong>
        </label>
        <div className="transport">
          <span>{formatTime(playhead)}</span>
          <input aria-label="Music position" type="range" min="0" max={duration || 1} step="0.05" value={Math.min(playhead, duration || 1)} onChange={(event) => seekOrchestra(Number(event.target.value))} disabled={!duration} />
          <span>{formatTime(duration)}</span>
        </div>
        {audioError && <div className="error">{audioError}</div>}
        <div className="upload-heading"><span>Section tracks</span></div>
        <div className="uploads">
          {sections.map((section) => <div className="section-media" key={section.id}>
            <strong>{section.name}</strong>
            <label className={section.audioUrl ? "has-file" : ""}>
              <small title={section.audioName}>{section.audioName || "Add audio"}</small>
              <input aria-label={`Upload audio for ${section.name}`} type="file" accept="audio/*" onChange={(event) => chooseAudio(section.id, event.target.files?.[0])} />
            </label>
            <button type="button" className={`section-toggle ${section.enabled ? "enabled" : ""}`} onClick={() => toggleSection(section.id)} aria-label={`Enable ${section.name}`} aria-pressed={section.enabled}>{section.enabled ? "On" : "Off"}</button>
            {section.audioUrl && <audio ref={(element) => { if (element) audioRefs.current[section.id] = element; else delete audioRefs.current[section.id]; }} src={section.audioUrl} loop preload="auto" />}
          </div>)}
        </div>
      </FloatingWindow>}

      {settingsOpen && <FloatingWindow title="Settings" icon="⚙" initial={{ x: Math.max(320, window.innerWidth / 2 - 180), y: 140 }} className="settings-window" onClose={() => setSettingsOpen(false)}>
        <label className="setting" htmlFor="target-tempo"><span><strong>Target tempo</strong><small>Tempo used for coaching feedback</small></span><b>{targetBpm} BPM</b></label>
        <input id="target-tempo" className="tempo-slider" type="range" min="40" max="220" value={targetBpm} onChange={(event) => setTargetBpm(Number(event.target.value))} />
        <div className="hand-roles"><strong>Hand roles</strong><span>Right hand: section selection</span><span>Left hand: tempo and dynamics</span></div>
        <fieldset><legend>Appearance</legend><label><input type="radio" checked={theme === "dark"} onChange={() => setTheme("dark")} /> Dark</label><label><input type="radio" checked={theme === "light"} onChange={() => setTheme("light")} /> Light</label></fieldset>
      </FloatingWindow>}
    </main>
  );
}
