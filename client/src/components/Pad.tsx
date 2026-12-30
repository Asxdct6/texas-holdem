import { useState, type ButtonHTMLAttributes, type ReactNode } from "react";
import type { LucideIcon } from "lucide-react";

/** Something to do besides playing the hand: a line in the ⋯ menu, a key in the column. */
export interface MenuItem {
  key: string;
  icon: LucideIcon;
  /** In full: the line in the menu, the key's title. */
  label: string;
  /** The name on the key. */
  short: string;
  run: () => unknown;
  /** A choice that stays on. */
  on?: boolean;
  danger?: boolean;
  /** Why it cannot be done now. The menu leaves it out; its key turns grey, so that no key moves. */
  off?: string | false;
}

/**
 * Computers: a button in the column, an icon (or `face`) over a short name. Grey until the server
 * has answered: on a slow line a second click would add a second Bot.
 */
export function Key({
  item,
  tone,
  big = false,
  face,
  ...rest
}: { item: MenuItem; tone: string; big?: boolean; face?: ReactNode } & ButtonHTMLAttributes<HTMLButtonElement>) {
  const [busy, setBusy] = useState(false);
  const press = () => {
    const answer = item.run();
    if (!(answer instanceof Promise)) return;
    setBusy(true);
    void answer.finally(() => setBusy(false));
  };
  return (
    <button
      type="button"
      title={item.off || item.label}
      disabled={Boolean(item.off) || busy}
      aria-pressed={item.on}
      onClick={press}
      className={`btn ${tone} flex-col px-0 ${
        big
          ? "h-[4.25rem] gap-1 leading-4 low:h-14 low:gap-0.5"
          : "btn-sm h-[3.25rem] gap-0.5 text-xs low:h-11 low:gap-0 low:leading-3.5"
      }`}
      {...rest}
    >
      {face || <item.icon aria-hidden className={big ? "h-5 w-5 low:h-4 low:w-4" : "h-4 w-4"} />}
      {item.short}
    </button>
  );
}

/** Computers: a block of keys in the column; `aside` goes at the end of the last row. */
export function Pad({ name, rows, aside }: { name: string; rows: MenuItem[][]; aside?: ReactNode }) {
  return (
    <div role="group" aria-label={name} className="tile grid gap-1.5 p-2 low:gap-1 low:p-1.5">
      {rows.map((row, i) => (
        <div key={row[0].key} className="grid auto-cols-fr grid-flow-col gap-1.5 low:gap-1">
          {row.map((item) => (
            <Key key={item.key} item={item} tone={item.danger ? "btn-plain text-loss" : "btn-plain"} />
          ))}
          {aside && i === rows.length - 1 && <div className="col-span-2 self-center">{aside}</div>}
        </div>
      ))}
    </div>
  );
}
