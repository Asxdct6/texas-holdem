import { useRef, useState, type CSSProperties } from "react";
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

function VolumeIcon({ s }: { s: SoundSettings }) {
  const Icon = s.muted || s.volume === 0 ? VolumeX : s.volume < 0.5 ? Volume1 : Volume2;
  return <Icon className="h-4 w-4" />;
}

/** Mute toggle + volume slider, in the ⋯ menu; `bare`, without the figure, among the column's keys. */
export function VolumeSlider({ s, bare = false }: { s: SoundSettings; bare?: boolean }) {
  const pct = Math.round((s.muted ? 0 : s.volume) * 100);
  return (
    <div className={`flex items-center ${bare ? "gap-1 pr-1" : "gap-2.5"}`}>
      <button
        type="button"
        onClick={s.toggleMute}
        aria-label={s.muted ? "开启音效" : "静音"}
        title={s.muted ? "开启音效" : "静音"}
        className="btn btn-icon p-1.5"
      >
        <VolumeIcon s={s} />
      </button>
      <input
        type="range"
        min={0}
        max={100}
        step={5}
        value={pct}
        onChange={(e) => s.setVolume(Number(e.target.value) / 100)}
        // Dragged, it does not keep the focus: ↑ and ↓ go on changing the bet.
        onPointerUp={(e) => e.currentTarget.blur()}
        aria-label="音量"
        style={{ "--fill": `${pct}%` } as CSSProperties}
        className="range min-w-0 flex-1 cursor-pointer"
      />
      {!bare && <span className="w-9 text-right text-xs tabular-nums text-muted">{pct}%</span>}
    </div>
  );
}
