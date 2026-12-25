import type { ReactNode } from "react";
import { Link } from "@/i18n/navigation";

/**
 * One content container for every staff screen, so the left and right edges stay put when you move
 * between pages and line up with the top bar (docs/DESIGN.md › Layout). Reading pages (forms, lists)
 * pass `narrow` to keep a comfortable line length; the column sits at the start edge, never floating
 * in the middle of a wide screen.
 */
export const PAGE_CLASS = "mx-auto w-full max-w-7xl px-4 py-6 sm:px-8 sm:py-8";

export function Page({ children, narrow }: { children: ReactNode; narrow?: "md" | "lg" | "xl" }) {
  const width =
    narrow === "md" ? "max-w-3xl" : narrow === "lg" ? "max-w-4xl" : narrow === "xl" ? "max-w-5xl" : "";
  return (
    <main className={PAGE_CLASS}>
      <div className={width}>{children}</div>
    </main>
  );
}

/**
 * The same page header everywhere: title and quiet context on the start side, the page's actions on the
 * end side. 22px title, 24px below it.
 */
export function PageHeader({
  title,
  meta,
  actions,
  back,
  nav,
}: {
  title: ReactNode;
  meta?: ReactNode;
  actions?: ReactNode;
  /** A sub-page's way back: always above the title, always the same style. */
  back?: { href: string; label: ReactNode };
  /** Beside the way back: a menu to the sibling pages. */
  nav?: ReactNode;
}) {
  return (
    <header className="mb-6">
      {back && (
        <div className="mb-2 flex items-center justify-between gap-3">
          <Link
            href={back.href}
            className="inline-flex min-h-11 items-center text-[14px] text-muted hover:text-ink sm:min-h-9"
          >
            ‹ {back.label}
          </Link>
          {nav}
        </div>
      )}
      <div className="flex flex-wrap items-center gap-x-4 gap-y-3 border-b border-line pb-4">
        <div className="flex min-w-0 flex-wrap items-baseline gap-x-3 gap-y-1">
          <h1 className="text-[22px] font-semibold leading-tight">{title}</h1>
          {meta && <p className="num text-[15px] text-muted">{meta}</p>}
        </div>
        {actions && <div className="ms-auto flex flex-wrap items-center gap-3">{actions}</div>}
      </div>
    </header>
  );
}

/**
 * What shows while a staff page loads: the shape of the shell and a few blocks, so nothing jumps when the
 * real content arrives (ui-ux-pro-max: reserve space for async content). Static, no shimmer.
 */
export function PageSkeleton() {
  return (
    <div aria-hidden className="min-h-screen bg-surface-3 md:flex">
      <div className="hidden w-64 shrink-0 border-e border-line bg-surface md:block" />
      <div className="flex-1 px-4 py-6 sm:px-8 sm:py-8">
        <div className="mb-6 h-8 w-48 rounded-control bg-surface-2" />
        <div className="grid gap-4 lg:grid-cols-12">
          <div className="h-32 rounded-card border border-line bg-surface lg:col-span-6" />
          <div className="h-32 rounded-card border border-line bg-surface lg:col-span-3" />
          <div className="h-32 rounded-card border border-line bg-surface lg:col-span-3" />
          <div className="h-72 rounded-card border border-line bg-surface lg:col-span-8" />
          <div className="h-72 rounded-card border border-line bg-surface lg:col-span-4" />
        </div>
      </div>
    </div>
  );
}
