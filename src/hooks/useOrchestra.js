import { useCallback, useEffect, useRef, useState } from "react";

export const limit = (value, low, high) => Math.max(low, Math.min(high, value));

export function tempoRate(bpm, originalBpm) {
  return limit(bpm / originalBpm, 0.5, 2);
}

export function useOrchestra(sections, levels, rate) {
  const audioRefs = useRef({});
  const generation = useRef(0);
  const [playing, setPlaying] = useState(false);
  const [busy, setBusy] = useState(false);
  const [position, setPosition] = useState(0);
  const [duration, setDuration] = useState(0);
  const [error, setError] = useState("");
  const tracks = useCallback(() => Object.values(audioRefs.current).filter(Boolean), []);

  const pause = useCallback(() => {
    generation.current++;
    tracks().forEach(audio => audio.pause());
    setPlaying(false);
    setBusy(false);
  }, [tracks]);

  const seek = useCallback(time => {
    tracks().forEach(audio => {
      if (Number.isFinite(audio.duration)) audio.currentTime = limit(time, 0, audio.duration);
    });
    setPosition(time);
  }, [tracks]);

  useEffect(() => {
    sections.forEach(section => {
      const audio = audioRefs.current[section.id];
      if (!audio) return;
      audio.volume = levels[section.id];
      audio.muted = !section.enabled;
      audio.preservesPitch = true;
      audio.playbackRate = rate;
    });
  }, [sections, levels, rate]);

  useEffect(() => {
    const timer = setInterval(() => {
      const list = tracks().filter(audio => Number.isFinite(audio.duration) && audio.duration > 0);
      if (!list.length) { setDuration(0); return; }
      const lead = list[0];
      setDuration(Math.min(...list.map(audio => audio.duration)));
      setPosition(lead.currentTime);
      if (playing) {
        if (list.some(audio => audio.ended || audio.currentTime >= audio.duration)) {
          pause();
          return;
        }
        list.slice(1).forEach(audio => {
          if (!audio.seeking && Math.abs(audio.currentTime - lead.currentTime) > 0.12) {
            audio.currentTime = Math.min(lead.currentTime, audio.duration);
          }
        });
      }
    }, 150);
    return () => clearInterval(timer);
  }, [tracks, playing, pause]);

  const play = async () => {
    if (playing || busy) { pause(); return; }
    const list = tracks();
    if (!list.length) { setError("Load at least one recording in Setup."); return; }
    const token = ++generation.current;
    setBusy(true);
    setError("");
    const start = duration && position >= duration - 0.05 ? 0 : position;
    seek(start);
    const results = await Promise.allSettled(list.map(audio => audio.play()));
    if (generation.current !== token) return;
    setBusy(false);
    if (results.some(result => result.status === "rejected")) {
      pause();
      setError("Playback failed. Check that all recordings can be played by this browser.");
    } else {
      setPlaying(true);
    }
  };

  return { audioRefs, playing, busy, position, duration, error, play, pause, seek };
}
