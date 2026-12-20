const mean = values => values.reduce((a,b) => a+b,0)/values.length;
function spread(values) {
  if (values.length < 2) return null;
  const center = mean(values);
  return Math.sqrt(mean(values.map(n => (n-center)**2)));
}

export function stats(events) {
  const gaps = events.slice(1).map((e,i) => e.time-events[i].time).filter(n => n>0);
  const jitter = spread(gaps);
  const variability = spread(events.map(e => e.intensity));
  return {
    cv: jitter == null ? null : 100*jitter/mean(gaps),
    variability: variability == null ? null : variability*100
  };
}

const clock = time => Math.floor(time/60000)+":"+String(Math.floor(time/1000)%60).padStart(2,"0");
export default function Rehearsal({events, cues, duration, target}) {
  const {cv, variability} = stats(events);
  const points = events.filter(e => e.bpm>0);
  const range = points.reduce((max,e) => Math.max(max,Math.abs(e.bpm-target)),10);
  const end = Math.max(duration, events[events.length-1]?.time || 0,1);
  const x = time => time/end*1000;
  const y = bpm => 60-(bpm-target)*52/range;
  const spans = cues.map((cue,i) => ({...cue, end:cues[i+1]?.time ?? end})).filter(c => c.name);
  return <div className="recap">
    <div className="live-summary">
      <div><span>Duration</span><strong>{clock(end)}</strong></div>
      <div><span>Beat interval CV</span><strong>{cv == null ? "—" : cv.toFixed(1)+"%"}</strong></div>
      <div><span>Intensity SD</span><strong>{variability == null ? "—" : variability.toFixed(1)+" pp"}</strong></div>
    </div>
    <p>Lower interval variation means steadier beat spacing. Intensity spread is in percentage points. Both include intentional changes and tracking gaps.</p>
    <h3>Tempo drift · target {target} BPM</h3>
    {points.length ? <>
      <small>+{range.toFixed(1)} BPM</small>
      <svg viewBox="0 0 1000 120" preserveAspectRatio="none" role="img" aria-label="Detected tempo relative to target over time">
        <path d="M0 60H1000" stroke="currentColor" strokeDasharray="5 5"/>
        <path d={points.map((e,i) => (i && e.time-points[i-1].time<2500 ? "L":"M")+x(e.time)+" "+y(e.bpm)).join(" ")} fill="none" stroke="var(--accent)" strokeWidth="2"/>
        {points.map((e,i) => <circle key={i} cx={x(e.time)} cy={y(e.bpm)} r="3" fill="var(--accent)"><title>{clock(e.time)} · {e.bpm.toFixed(1)} BPM</title></circle>)}
      </svg>
      <small>−{range.toFixed(1)} BPM</small>
      <div className="time-axis"><span>0:00</span><span>{clock(end)}</span></div>
    </> : <p>Not enough beats to estimate tempo.</p>}
    <h3>Pointing timeline</h3>
    <div className="cue-strip">{spans.map((c,i) => <span key={i} style={{left:x(c.time)/10+"%",width:x(c.end-c.time)/10+"%"}} title={c.name}/>)}</div>
    <div className="research-table">{spans.map((c,i) => <div className="time-axis" key={i}><span>{clock(c.time)} – {clock(c.end)}</span><strong>{c.name}</strong><span>{((c.end-c.time)/1000).toFixed(1)} s</span></div>)}</div>
    {!spans.length && <p>No stable pointing targets detected.</p>}
  </div>;
}
