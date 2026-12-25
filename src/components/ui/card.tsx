import type { ReactNode } from "react";

/**
 * The one container for dashboard blocks: white on the warm page, hairline border, 14px radius.
 * Header = title, an optional count and optional end-side content. No shadows (docs/DESIGN.md).
 */
export function Card({
  title,
  count,
  aside,
  children,
  className = "",
  bodyClassName = "",
  label,
  id,
}: {
  title?: ReactNode;
  count?: ReactNode;
  aside?: ReactNode;
  children: ReactNode;
  className?: string;
  bodyClassName?: string;
  label?: string;
  /** For links to this block within the page. */
  id?: string;
}) {
  return (
    <section
      id={id}
      aria-label={label}
      className={`rounded-card border border-line bg-surface ${id ? "scroll-mt-20" : ""} ${className}`}
    >
      {title && (
        <header className="flex min-h-14 items-center gap-3 border-b border-line-soft px-5 py-3">
          <h2 className="text-[16px] font-semibold">{title}</h2>
          {count !== undefined && <span className="num text-[14px] text-muted">{count}</span>}
          {aside && <div className="ms-auto text-[14px]">{aside}</div>}
        </header>
      )}
      <div className={bodyClassName}>{children}</div>
    </section>
  );
}
