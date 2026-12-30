/** The house's mark: a thick red chip with a spade in the middle (also the tab icon, see index.html). */
export function BrandMark({ className }: { className?: string }) {
  return (
    <svg viewBox="-1 -1 66 72" aria-hidden className={className}>
      {/* Its side, then its face; each with eight edge spots: a dashed ring, 16 equal pieces around */}
      <circle cx="32" cy="38" r="32" fill="#772a20" />
      <Spots cy={38} color="#a89f8a" />
      <circle cx="32" cy="32" r="32" fill="#bd4839" />
      <Spots cy={32} color="#f4efe3" />
      <circle cx="32" cy="32" r="21" fill="#a03a2d" />
      <path
        transform="translate(16.6 16) scale(0.48)"
        fill="#f4efe3"
        d="M32 6C21 18 10 27 10 38c0 7.5 5.8 13 12.8 13 3.8 0 6.8-1.8 8.4-4.4-.5 5.5-2.6 9.5-7.2 11.4h16c-4.6-1.9-6.7-5.9-7.2-11.4 1.6 2.6 4.6 4.4 8.4 4.4C48.2 51 54 45.5 54 38 54 27 43 18 32 6z"
      />
    </svg>
  );
}

function Spots({ cy, color }: { cy: number; color: string }) {
  return (
    <circle
      cx="32"
      cy={cy}
      r="27"
      fill="none"
      stroke={color}
      strokeWidth="10"
      strokeDasharray="10.6"
      strokeDashoffset="5.3"
    />
  );
}

/** The mark with the name under it, for the top of the lobby and the sign-in screens. */
export function Brand({ note }: { note?: string }) {
  return (
    <div className="flex flex-col items-center text-center">
      <BrandMark className="h-16 w-auto short:h-14" />
      <h1 className="disp mt-3 flex flex-col items-center">
        <span className="text-sm tracking-[0.4em] text-gold-light [text-indent:0.4em]">第二届</span>
        <span className="text-[2.75rem] leading-[1.15] [text-shadow:0_3px_0_rgb(0_0_0/0.36)] short:text-[2rem]">
          Clown Major
        </span>
      </h1>
      {note && <p className="mt-1.5 text-pretty text-xs text-muted">{note}</p>}
    </div>
  );
}
