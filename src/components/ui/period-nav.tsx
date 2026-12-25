import { Icon } from "@/components/ui/icons";
import { Link } from "@/i18n/navigation";

const step =
  "inline-flex size-11 items-center sm:size-9 [@media(pointer:coarse)]:size-11 justify-center rounded-control text-muted hover:bg-surface-2 hover:text-ink";

/**
 * The one way to move between periods (a day, a week, a month) on every staff screen: previous, the period, next,
 * and a jump back to the current one when you are elsewhere. Time runs left to right in both languages, like the
 * charts: the earlier arrow is on the left pointing left, the later one on the right pointing right, also in Arabic
 * (the owner found mirrored arrows backwards). Labels a screen reader can say. `next: null` stops at the current
 * period (money screens: the future has no data).
 */
export function PeriodNav({
  label,
  navLabel,
  prev,
  next,
  current,
}: {
  /** The period shown, already formatted (numeric dates only). */
  label?: string;
  navLabel: string;
  prev: { href: string; label: string };
  next: { href: string; label: string } | null;
  /** The jump back to today / this month; omit while already there. */
  current?: { href: string; label: string } | null;
}) {
  return (
    <nav aria-label={navLabel} className="flex items-center gap-1 text-[15px]">
      {/* Only the arrows and the period are laid out left to right; the jump link follows the page's direction. */}
      <span dir="ltr" className="flex items-center gap-1">
        <Link href={prev.href} aria-label={prev.label} title={prev.label} className={step}>
          <Icon name="earlier" size={18} />
        </Link>
        {label && (
          <span dir="auto" className="num min-w-[5.5rem] px-1 text-center font-medium">
            {label}
          </span>
        )}
        {next ? (
          <Link href={next.href} aria-label={next.label} title={next.label} className={step}>
            <Icon name="later" size={18} />
          </Link>
        ) : (
          <span aria-hidden className={`${step} pointer-events-none opacity-30`}>
            <Icon name="later" size={18} />
          </span>
        )}
      </span>
      {current && (
        <Link
          href={current.href}
          className="inline-flex min-h-11 items-center rounded-control px-2.5 sm:min-h-9 text-[14px] text-muted hover:bg-surface-2 hover:text-ink"
        >
          {current.label}
        </Link>
      )}
    </nav>
  );
}
