import { get, set, del } from "idb-keyval";
import { useEffect, useRef, useState } from "react";

const setupKey = "maestro-podium-v1";
const position = point => ({ left: point.x * 100 + "%", top: point.y * 100 + "%" });

export function matchPoint(pointer, marks, sections) {
  if (!pointer) return null;
  const candidates = sections.filter(s => s.enabled && marks[s.id]?.aim).map(({id}) => {
    const aim = marks[id].aim;
    return { id, distance: Math.hypot(pointer.x - aim.x, pointer.y - aim.y) };
  }).sort((a,b) => a.distance - b.distance);
  const [first, second] = candidates;
  if (!first || first.distance > .16 || (second && second.distance - first.distance < .025)) return null;
  return first.id;
}

export function useStableCue(candidate) {
  const [stable, setStable] = useState(null);
  useEffect(() => {
    setStable(null);
    if (!candidate) return;
    const timer = setTimeout(() => setStable(candidate), 150);
    return () => clearTimeout(timer);
  }, [candidate]);
  return stable === candidate ? stable : null;
}

export default function Podium({photo, setPhoto, marks, setMarks, sections, setSections, pointer, selected, locked, setPending}) {
  const [editing, edit] = useState(null);
  const [aiming, aim] = useState(null);
  const [message, tell] = useState("");
  const samples = useRef([]);
  const board = useRef(null);
  const drag = useRef(null);
  const [preview, show] = useState(null);
  const [busy, setBusy] = useState(false);
  const movable = !locked && !busy && !aiming;
  function place(id, point) {
    edit(id);
    setMarks(old => ({ ...old, [id]: point }));
    tell("Record your pointing gesture.");
  }
  function location(event) {
    const box = board.current.getBoundingClientRect();
    const x = (event.clientX-box.left)/box.width;
    const y = (event.clientY-box.top)/box.height;
    return x>=0 && x<=1 && y>=0 && y<=1 ? {x,y} : null;
  }
  function handlers(id) {
    if (!movable) return {};
    return {
      onPointerDown(e) {
        if (e.button !== 0 || !e.isPrimary) return;
        e.currentTarget.setPointerCapture(e.pointerId);
        drag.current = {id, x:e.clientX, y:e.clientY, pointer:e.pointerId};
      },
      onPointerMove(e) {
        if (drag.current?.pointer !== e.pointerId) return;
        const point = location(e);
        show(point ? {id, point} : null);
      },
      onPointerUp(e) {
        const start = drag.current;
        if (start?.pointer !== e.pointerId) return;
        const point = location(e);
        if (point && Math.hypot(e.clientX-start.x,e.clientY-start.y)>4) place(id, point);
        drag.current = null;
        show(null);
      },
      onLostPointerCapture() { drag.current = null; show(null); }
    };
  }
  const [saved, setSaved] = useState(false);
  useEffect(() => {
    let active = true;
    Promise.resolve().then(() => get(setupKey)).then(value => { if (active && value) setSaved(true); })
      .catch(() => { if (active) tell("Browser storage unavailable."); });
    return () => { active = false; };
  }, []);
  async function run(task, failure) {
    setBusy(true);
    setPending(true);
    try { await task(); }
    catch { tell(failure); }
    finally { setBusy(false); setPending(false); }
  }
  function save() {
    run(async () => {
      const image = photo ? await (await fetch(photo)).blob() : null;
      await set(setupKey, {image, marks, enabled: sections.filter(s => s.enabled).map(s => s.id)});
      setSaved(true);
      tell("Setup saved in this browser.");
    }, "Could not save. Check browser storage space and permissions.");
  }
  function load() {
    run(async () => {
      const setup = await get(setupKey);
      if (!setup) { setSaved(false); tell("No saved setup found."); return; }
      replace(setup.image);
      setMarks(setup.marks);
      setSections(old => old.map(s => ({...s, enabled:setup.enabled.includes(s.id)})));
      tell("Setup loaded. Check your points if the camera has moved.");
    }, "Could not load the saved setup.");
  }
  function upload(file) {
    run(async () => {
      tell("Opening photo…");
      let image = file;
      if (/\.(heic|heif)$/i.test(file.name) || /^image\/hei[cf]/i.test(file.type)) {
        const { heicTo } = await import("heic-to");
        image = await heicTo({blob:file, type:"image/jpeg", quality:.92});
      }
      const url = URL.createObjectURL(image);
      try {
        const check = new Image();
        check.src = url;
        await check.decode();
      } finally { URL.revokeObjectURL(url); }
      replace(image);
    }, "Could not open this photo. Try a JPEG or PNG.");
  }
  useEffect(() => {
    if (aiming && pointer) samples.current.push({ ...pointer, time: performance.now() });
  }, [pointer, aiming]);
  useEffect(() => {
    if (!aiming) return;
    const timer = setTimeout(() => {
      const recent = samples.current.filter(p => performance.now() - p.time < 650);
      aim(null);
      if (recent.length < 3) return tell("Right hand not visible long enough. Try again.");
      const mean = key => recent.reduce((sum,p) => sum + p[key], 0) / recent.length;
      const point = { x: mean("x"), y: mean("y") };
      if (recent.some(p => Math.hypot(p.x-point.x,p.y-point.y) > .07))
        return tell("Hold your pointing hand steady and try again.");
      if (sections.some(s => s.enabled && s.id !== aiming && marks[s.id]?.aim &&
        Math.hypot(point.x-marks[s.id].aim.x,point.y-marks[s.id].aim.y) < .08))
        return tell("Too close to another gesture. Point farther apart.");
      setMarks(old => ({ ...old, [aiming]: { ...old[aiming], aim: point } }));
      tell("Point recorded. Save setup to keep it for next time.");
    }, 3000);
    return () => clearTimeout(timer);
  }, [aiming, marks, sections, setMarks]);

  function replace(file) {
    setPhoto(file ? URL.createObjectURL(file) : null);
    setMarks({});
    edit(null);
    tell("");
  }
  return <>
    {!locked && <div className="button-row">
      <label className="file-picker">{photo ? "Replace photo" : "Add podium photo"}
        <input type="file" accept="image/*,.heic,.heif,image/heic,image/heif" aria-label="Add podium photo" disabled={busy || !!aiming}
          onChange={e => { if (e.target.files[0]) upload(e.target.files[0]); e.target.value = ""; }}/>
      </label>
      {photo && <button disabled={!movable} onClick={() => replace(null)}>Use quadrants</button>}
      <button disabled={!movable} onClick={save}>{saved ? "Update saved setup" : "Save setup"}</button>
      {saved && <>
        <button disabled={!movable} onClick={load}>Load setup</button>
        <button disabled={!movable} onClick={() => {
          if (window.confirm("Delete the saved setup from this browser?")) run(async () => {
            await del(setupKey); setSaved(false); tell("Saved copy deleted. Current layout unchanged.");
          }, "Could not delete saved setup.");
        }}>Forget setup</button>
      </>}
    </div>}
    {!locked && <p role="status" className="hint">{message || "Save one setup on this device, including the photo, enabled sections and pointing gestures."}</p>}
    {photo && <>
      {!locked && <>
        <p className="hint">Drag each label onto the photo, or select it and tap its location. Then record each pointing gesture with the webcam facing you. Moving a label resets its gesture.</p>
        <div className="button-row">{sections.filter(s => s.enabled).map(s =>
          <button className="section-tag" {...handlers(s.id)} key={s.id} disabled={!movable} aria-pressed={editing === s.id} onClick={() => { edit(s.id); tell(marks[s.id] ? "Record or reposition " + s.name + "." : "Click the location of " + s.name + "."); }}>
            {s.name}{marks[s.id]?.aim ? " ✓" : ""}
          </button>)}</div>
        <div className="button-row">
          {editing && marks[editing] && <button disabled={!movable} onClick={() => {
            samples.current = []; aim(editing); tell("Point now and hold for three seconds…");
          }}>Record point: {sections.find(s => s.id === editing)?.name}</button>}

        </div>
      </>}
      <div ref={board} className="podium" onClick={e => {
        if (!editing || !movable) return;
        const point = location(e);
        if (point) place(editing,point);
      }}>
        <img draggable={false} src={photo} alt="Orchestra from the podium" onError={() => { replace(null); tell("Unreadable image"); }}/>
        {sections.filter(s => s.enabled && marks[s.id]).map(s =>
          <span key={s.id} {...handlers(s.id)} onClick={e => { e.stopPropagation(); if (movable) edit(s.id); }}
            className={selected?.id === s.id ? "section-tag lit" : "section-tag"} style={position(marks[s.id])}>{s.name}</span>)}
        {preview && <span className="lit" style={position(preview.point)}>{sections.find(s => s.id === preview.id)?.name}</span>}
      </div>

    </>}
  </>;
}
