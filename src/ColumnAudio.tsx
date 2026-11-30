import { useEffect, useRef, useState } from "react";
import { Pause, Volume2 } from "lucide-react";
import type { ColumnClip } from "../shared/columns";

export default function ColumnAudio({
  clips,
  concealText = false,
}: {
  clips: ColumnClip[];
  concealText?: boolean;
}) {
  const player = useRef<HTMLAudioElement>(null);
  const [active, setActive] = useState<number | null>(null);
  const [slow, setSlow] = useState(false);
  const [error, setError] = useState("");
  const pending = useRef(0);
  useEffect(() => {
    const audio = player.current;
    return () => {
      pending.current++;
      audio?.pause();
    };
  }, []);
  async function play(index: number) {
    const audio = player.current;
    if (!audio) return;
    if (active === index && !audio.paused) {
      audio.pause();
      setActive(null);
      return;
    }
    const operation = ++pending.current;
    audio.pause();
    setError("");
    audio.src = clips[index].src;
    audio.playbackRate = slow ? 0.8 : 1;
    try {
      await audio.play();
      if (operation === pending.current) setActive(index);
    } catch {
      if (operation === pending.current) {
        setActive(null);
        setError("声音暂时没播出，请再点一次。");
      }
    }
  }
  return (
    <div className="column-audio">
      <div className="audio-toolbar">
        <span>听一听，再跟读</span>
        <button
          aria-pressed={slow}
          onClick={() => {
            const next = !slow;
            setSlow(next);
            if (player.current) player.current.playbackRate = next ? 0.8 : 1;
          }}
        >
          {slow ? "慢速播放" : "正常速度"}
        </button>
      </div>
      <div className="audio-clip-list">
        {clips.map((clip, index) => (
          <button
            key={`${clip.src}-${index}`}
            className={`audio-clip ${active === index ? "playing" : ""}`}
            onClick={() => void play(index)}
            aria-label={
              concealText ? "播放练习声音" : `播放${clip.text}：${clip.label}`
            }
            aria-pressed={active === index}
          >
            <span className="audio-clip-icon">
              {active === index ? <Pause size={21} /> : <Volume2 size={21} />}
            </span>
            <span className="audio-clip-word">
              <strong lang={concealText ? "zh" : "en"}>
                {concealText ? "听声音" : clip.text}
              </strong>
              <span>
                {concealText ? "听完再试一试" : clip.meaning || clip.label}
              </span>
            </span>
            <span className="audio-clip-action">
              {active === index ? "暂停" : "听音"}
            </span>
          </button>
        ))}
      </div>
      <audio
        ref={player}
        preload="none"
        onEnded={() => setActive(null)}
        onError={() => {
          setActive(null);
          setError("声音暂时没播出，请再点一次。");
        }}
      />
      {error && (
        <p className="column-inline-error" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}
