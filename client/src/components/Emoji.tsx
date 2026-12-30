/**
 * An emoji in the middle of a small disc (a flex box). Drawn at twice its size, then halved as a layer
 * of its own: Chrome on a Mac puts small emoji up to 2px left of the middle.
 */
export function Emoji({ children, double = "text-[2em]" }: { children: string; double?: string }) {
  return <span className={`scale-50 will-change-transform ${double}`}>{children}</span>;
}
