"use client";

import { useTranslations } from "next-intl";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { HoverCard } from "@/components/ui/hover-card";
import { Link } from "@/i18n/navigation";

/**
 * A month cell that opens a small window with that day's appointments instead of leaving the month.
 * The window has one way on ("Open the day") and one way out; Escape and a click outside also close it.
 * Used only for days that have appointments: an empty day is a plain link, since there is nothing to preview.
 */
export function DayPeek({
  href,
  label,
  ariaLabel,
  className,
  content,
  children,
}: {
  /** The day's own page. */
  href: string;
  /** The window's name for screen readers (the date). */
  label: string;
  ariaLabel: string;
  className: string;
  content: ReactNode;
  children: ReactNode;
}) {
  const t = useTranslations("Calendar");
  const [open, setOpen] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [open]);

  function close() {
    setOpen(false);
    trigger.current?.focus();
  }

  return (
    <>
      {/* Pointing at the cell shows the same list as a card; it steps aside once the window is open. */}
      <HoverCard content={content} suppressed={open}>
        <button
          ref={trigger}
          type="button"
          aria-haspopup="dialog"
          aria-label={ariaLabel}
          onClick={() => setOpen(true)}
          className={`w-full text-start ${className}`}
        >
          {children}
        </button>
      </HoverCard>
      {open &&
        createPortal(
          <div
            className="fixed inset-0 z-[60] flex items-end justify-center bg-black/30 p-4 sm:items-center"
            onClick={(e) => e.target === e.currentTarget && close()}
          >
            <div
              role="dialog"
              aria-modal="true"
              aria-label={label}
              className="w-full max-w-sm rounded-dialog border border-line bg-surface shadow-[0_24px_60px_rgba(0,0,0,.18)]"
            >
              <div className="max-h-[60vh] overflow-y-auto p-5">{content}</div>
              <div className="flex items-center gap-2 border-t border-line p-3">
                <Link
                  href={href}
                  autoFocus
                  className="inline-flex min-h-9 items-center rounded-button bg-brand px-4 text-[14px] font-medium text-white hover:bg-brand-hover"
                >
                  {t("openDay")}
                </Link>
                <button
                  type="button"
                  onClick={close}
                  className="inline-flex min-h-9 items-center rounded-button border border-line-strong px-4 text-[14px] font-medium hover:bg-surface-2"
                >
                  {t("close")}
                </button>
              </div>
            </div>
          </div>,
          document.body,
        )}
    </>
  );
}
