import { useRef, useState } from "react";
import { Volume1, Volume2, VolumeX } from "lucide-react";
import { sfx } from "../utils/sound";

export interface SoundSettings {
  volume: number;
  muted: boolean;
  setVolume(v: number): void;
  toggleMute(): void;
}

/** Volume and mute, kept in the sound engine (and remembered across visits). */
export function useSoundSettings(): SoundSettings {
  const [volume, setVolumeState] = useState(sfx.volume);
  const [muted, setMutedState] = useState(sfx.muted);
  const lastPreview = useRef(0);
  return {
    volume,
    muted,
    setVolume: (v) => {
      sfx.setVolume(v);
      setVolumeState(sfx.volume);
      setMutedState(sfx.muted);
      // Let the player hear the new level, without a machine-gun while dragging.
      const now = performance.now();
      if (now - lastPreview.current > 180) {
        lastPreview.current = now;
        sfx.play("chips", { intensity: 0.3 });
      }
    },
    toggleMute: () => {
      sfx.setMuted(!sfx.muted);
      setMutedState(sfx.muted);
      if (!sfx.muted) sfx.play("chips", { intensity: 0.3 });
    },
  };
}

export function VolumeIcon({ s, className }: { s: SoundSettings; className?: string }) {
  if (s.muted || s.volume === 0) return <VolumeX className={`${className} text-[#FF2A54]`} />;
  if (s.volume < 0.5) return <Volume1 className={`${className} text-[#00E5FF]`} />;
  return <Volume2 className={`${className} text-[#00E5FF]`} />;
}

/** Mute toggle + volume slider (used in the header popover and the phone menu). */
export function VolumeSlider({ s }: { s: SoundSettings }) {
  const pct = Math.round((s.muted ? 0 : s.volume) * 100);
  return (
    <div className="flex items-center gap-2.5">
      <button
        type="button"
        onClick={s.toggleMute}
        aria-label={s.muted ? "开启音效" : "静音"}
        title={s.muted ? "开启音效" : "静音"}
        className="rounded-[2px] border border-transparent p-1.5 hover:border-[#00E5FF]/40 hover:bg-[#0b1a36]"
      >
        <VolumeIcon s={s} className="h-4 w-4" />
      </button>
      <input
        type="range"
        min={0}
        max={100}
        step={5}
        value={pct}
        onChange={(e) => s.setVolume(Number(e.target.value) / 100)}
        aria-label="音量"
        className="p3r-slider min-w-0 flex-1 cursor-pointer"
      />
      <span className="p3r-num w-9 text-right font-mono text-xs tabular-nums text-[#7FA1C3]">{pct}%</span>
    </div>
  );
}
