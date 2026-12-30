import { useEffect, useRef, type ReactNode } from "react";
import { X } from "lucide-react";

/**
 * The frame every dialog shares: a title, a body that scrolls and, if it has buttons, a footer.
 * Never taller than the screen, so the close button and the footer stay in reach on a landscape
 * phone. Esc closes the one on top; a tap beside it only does with `backdropCloses` (nothing typed
 * is lost).
 */
export function Dialog({
  title,
  subtitle,
  icon,
  tools,
  footer,
  width = "max-w-lg",
  backdropCloses = false,
  onClose,
  children,
}: {
  title: string;
  subtitle?: ReactNode;
  icon?: ReactNode;
  /** Buttons in the title bar, before the close button. */
  tools?: ReactNode;
  /** The dialog's own buttons, right-aligned; the main one last. */
  footer?: ReactNode;
  /** A Tailwind max-width. */
  width?: string;
  backdropCloses?: boolean;
  onClose: () => void;
  children: ReactNode;
}) {
  const box = useRef<HTMLDivElement>(null);
  const close = useRef(onClose);
  close.current = onClose;
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      // 229: in Safari the Esc that drops an input-method candidate comes when composing is over.
      if (e.key !== "Escape" || e.isComposing || e.keyCode === 229 || e.defaultPrevented) return;
      const open = document.querySelectorAll('[aria-modal="true"]');
      if (open[open.length - 1] !== box.current) return;
      e.preventDefault();
      close.current();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/65 p-3 sm:p-4"
      onClick={backdropCloses ? onClose : undefined}
    >
      <div
        ref={box}
        role="dialog"
        aria-modal="true"
        aria-label={title}
        onClick={(e) => e.stopPropagation()}
        className={`panel fx-fade-up flex max-h-full w-full flex-col overflow-hidden sm:max-h-[min(100%,46rem)] ${width}`}
      >
        {/* What scrolls fades out under the title and the footer: a shadow in the panel's own tone. */}
        <div className="relative z-10 flex shrink-0 items-center gap-2 pb-1 pl-5 pr-3 pt-3.5 shadow-[0_6px_10px_var(--color-panel)] short:pt-2">
          {icon && <span className="shrink-0 text-gold-light">{icon}</span>}
          <div className="min-w-0 flex-1">
            <h2 className="disp truncate text-2xl leading-8 max-[350px]:text-xl short:text-xl short:leading-7">{title}</h2>
            {subtitle && <p className="truncate text-xs text-muted">{subtitle}</p>}
          </div>
          {tools}
          <button type="button" onClick={onClose} aria-label="关闭" className="btn btn-icon self-start">
            <X className="h-5 w-5" />
          </button>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto px-5 pb-5 pt-3 text-sm">{children}</div>
        {footer && (
          <div className="relative z-10 flex shrink-0 flex-wrap items-center justify-end gap-2.5 px-5 pb-5 pt-1 shadow-[0_-6px_10px_var(--color-panel)] short:pb-3">
            {footer}
          </div>
        )}
      </div>
    </div>
  );
}
