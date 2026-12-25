"use client";

import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { Icon } from "./icons";

/** A quiet button that opens a short list under it. Escape, a click outside and choosing a link close it. */
export function Menu({
  label,
  align = "end",
  children,
}: {
  label: string;
  /** Which edge of the button the list lines up with. */
  align?: "start" | "end";
  children: ReactNode;
}) {
  const id = useId();
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!open) return;
    const outside = (e: PointerEvent) => !root.current?.contains(e.target as Node) && setOpen(false);
    document.addEventListener("pointerdown", outside);
    return () => document.removeEventListener("pointerdown", outside);
  }, [open]);
  return (
    <div
      ref={root}
      className="relative print:hidden"
      onKeyDown={(e) => {
        if (e.key !== "Escape" || !open) return;
        e.preventDefault();
        setOpen(false);
        button.current?.focus();
      }}
    >
      <button
        ref={button}
        type="button"
        aria-expanded={open}
        aria-controls={id}
        onClick={() => setOpen(!open)}
        className="inline-flex min-h-9 items-center gap-1 rounded-control px-2.5 text-[14px] text-muted hover:bg-surface-2 hover:text-ink"
      >
        {label}
        <Icon name="chevronDown" size={16} />
      </button>
      <div
        id={id}
        hidden={!open}
        onClick={(e) => (e.target as Element).closest("a") && setOpen(false)}
        className={`absolute top-full z-20 mt-1 max-h-[60dvh] w-64 max-w-[80vw] overflow-y-auto rounded-card border border-line bg-surface p-1.5 shadow-[0_12px_32px_rgba(0,0,0,.12)] ${align === "end" ? "end-0" : "start-0"}`}
      >
        {children}
      </div>
    </div>
  );
}
