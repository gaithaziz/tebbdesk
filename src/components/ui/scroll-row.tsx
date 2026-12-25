"use client";

import { useEffect, useRef, type ReactNode } from "react";

/** A menu in one row that scrolls sideways when it doesn't fit, starting with the open item in view. */
export function ScrollRow({
  label,
  current,
  className = "",
  children,
}: {
  label: string;
  current: string;
  className?: string;
  children: ReactNode;
}) {
  const row = useRef<HTMLElement>(null);
  useEffect(() => {
    const nav = row.current;
    const item = nav?.querySelector<HTMLElement>('[aria-current="page"]');
    if (!nav || !item) return;
    // Only sideways: `scrollIntoView` could move the page too.
    const a = nav.getBoundingClientRect();
    const b = item.getBoundingClientRect();
    nav.scrollLeft += b.left + b.width / 2 - (a.left + a.width / 2);
  }, [current]);
  return (
    <nav ref={row} aria-label={label} className={`flex overflow-x-auto [scrollbar-width:none] ${className}`}>
      {children}
    </nav>
  );
}
