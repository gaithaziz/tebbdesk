"use client";

import { useEffect, useRef, type ReactNode } from "react";
import { Link, useRouter } from "@/i18n/navigation";

const FOCUSABLE =
  'a[href],button:not(:disabled),input:not(:disabled):not([type="hidden"]),select:not(:disabled),textarea:not(:disabled),summary,[tabindex]:not([tabindex="-1"])';

/**
 * The patient panel's frame. Focus moves in, stays in and goes back to the row it came from; Escape and a click outside
 * close it. A window opened on top of the panel gets Escape first, and so does a field being typed in.
 */
export function PanelShell({
  closeHref,
  labelledBy,
  children,
}: {
  closeHref: string;
  labelledBy: string;
  children: ReactNode;
}) {
  const panel = useRef<HTMLDivElement>(null);
  const router = useRouter();
  // The list stays where it was scrolled; another screen starts at its top.
  const scroll = !closeHref.startsWith("/patients");

  useEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    panel.current?.focus({ preventScroll: true });
    return () => {
      if (before?.isConnected) before.focus({ preventScroll: true });
    };
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const el = panel.current;
      if (!el || e.defaultPrevented) return;
      const onTop = [...document.querySelectorAll('dialog[open],[role="dialog"],:popover-open')].some(
        (d) => d !== el,
      );
      if (onTop) return;
      if (e.key === "Escape") {
        const target = e.target as HTMLElement;
        if (target.matches("input,select,textarea")) return target.blur();
        router.push(closeHref, { scroll });
      }
      if (e.key === "Tab") {
        const items = [...el.querySelectorAll<HTMLElement>(FOCUSABLE)].filter((x) => x.offsetParent !== null);
        const [first, last] = [items[0], items.at(-1)];
        const at = document.activeElement;
        if (e.shiftKey ? at === first || at === el || !el.contains(at) : at === last || !el.contains(at)) {
          e.preventDefault();
          (e.shiftKey ? last : first)?.focus();
        }
      }
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [closeHref, router, scroll]);

  return (
    <div className="fixed inset-0 z-40">
      <Link
        href={closeHref}
        scroll={scroll}
        tabIndex={-1}
        aria-hidden="true"
        className="absolute inset-0 bg-black/30"
      />
      <div
        ref={panel}
        tabIndex={-1}
        role="dialog"
        aria-modal="true"
        aria-labelledby={labelledBy}
        className="absolute inset-y-0 end-0 flex w-full max-w-md flex-col overflow-y-auto border-s border-line bg-surface shadow-[0_24px_60px_rgba(0,0,0,.18)] outline-none!"
      >
        {children}
      </div>
    </div>
  );
}
