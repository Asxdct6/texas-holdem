import { tapBuzz } from "../utils/attention";

/** iPhone, or iPad (iPadOS reports itself as a Mac with a touch screen). */
const IS_IOS =
  typeof navigator !== "undefined" &&
  (/iPad|iPhone|iPod/.test(navigator.userAgent) ||
    (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1));

// `switch` is not in React's attribute types yet.
const SWITCH = { switch: "" } as Record<string, string>;

/**
 * A light tap of the phone's own haptics when the button it sits in is pressed. Put it as the
 * last child of a `relative` button.
 *
 * iOS Safari has no vibration API. What it does have is the haptic tick of a switch control
 * (`<input type="checkbox" switch>`, iOS 18+), and it plays it only for a real tap. So the button
 * is covered by a transparent label for a hidden switch: the finger lands on the label, Safari
 * forwards that tap to the switch as a trusted click, and the system plays its (light) tick. The
 * label's own click bubbles to the button as usual; the forwarded copy is stopped, so the button
 * still gets exactly one click. (Same technique as the ios-haptics package.)
 *
 * Elsewhere: a 10 ms `navigator.vibrate` on Android, nothing on desktops.
 */
export function Haptic() {
  if (IS_IOS) {
    return (
      <label
        data-haptic
        aria-hidden="true"
        className="absolute inset-0 z-[1] rounded-[inherit] [-webkit-tap-highlight-color:transparent] [touch-action:manipulation]"
      >
        <input
          type="checkbox"
          tabIndex={-1}
          {...SWITCH}
          // Never under the finger: WebKit treats a touch on it as handled and cancels scrolling.
          className="pointer-events-none invisible absolute m-0 h-px w-px"
          onClick={(e) => e.stopPropagation()}
        />
      </label>
    );
  }
  return (
    <span
      data-haptic
      aria-hidden="true"
      className="absolute inset-0 z-[1] rounded-[inherit]"
      onClick={tapBuzz}
    />
  );
}
