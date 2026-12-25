import { LanguageSwitch } from "@/components/language-switch";
import { ThemeToggle } from "@/components/theme-toggle";
import { BookingLink } from "@/features/booking/booking-link";
import { bookingSettings } from "@/features/booking/settings";
import { clinicOrigin } from "@/lib/host";
import { getEnv } from "@/server/env";
import { BrandWordmark } from "@/components/brand";
import { BranchSwitcher } from "@/features/branches/branch-switcher";
import { branchChoices } from "@/features/branches/service";
import { currentBranch } from "@/server/branch";
import { brandStyle } from "@/lib/brand";
import { getNow, getTranslations } from "next-intl/server";
import type { ReactNode } from "react";
import { NewAppointment } from "@/features/appointments/new-appointment";
import { ClinicMark } from "@/features/settings/clinic-mark";
import { Icon } from "@/components/ui/icons";
import { Toaster } from "@/components/ui/toast";
import { PhoneSearch, QuickSearch, SearchShortcut } from "@/features/patients/quick-search";
import { destinationsFor, NAV_HREF } from "./destinations";
import { SignOutButton } from "@/features/auth/sign-out-button";
import { SupportExpiry } from "./support-expiry";
import { Pwa } from "./pwa";
import { Link } from "@/i18n/navigation";
import { can, navFor, type NavKey } from "@/server/permissions/can";
import type { StaffContext } from "@/server/session";
import { and, gt, isNull } from "drizzle-orm";
import type { Locale } from "@/i18n/routing";
import { formatDate, formatTime } from "@/lib/format";
import { GRACE_DAYS, coverageEnd } from "@/features/admin/rules";
import { withTenant } from "@/server/db";
import { supportGrants } from "@/server/db/schema";

type Ok = Extract<StaffContext, { kind: "ok" }>;

const BUILT = new Set<NavKey>(["today", "calendar", "patients", "cashbox", "finance", "settings"]);

/**
 * The app shell (docs/DESIGN.md › Layout): on desktop a fixed sidebar at the start edge with the clinic, the
 * primary action, the role-based menu and the signed-in person; on phones a slim top bar and a bottom tab bar.
 * On phones, identity and settings live in the account menu.
 */
export async function StaffShell({
  ctx,
  locale,
  active,
  ownSearch = false,
  children,
}: {
  ctx: Ok;
  locale: string;
  active?: NavKey;
  /** The page has a search box of its own (the patients list), so the shell leaves its one out. */
  ownSearch?: boolean;
  children: ReactNode;
}) {
  const t = await getTranslations("Shell");
  const tNav = await getTranslations("Nav");
  const tRoles = await getTranslations("Roles");
  // A clinic-made role shows its own name (phase 5).
  const roleLabel = ctx.member.customRoleName
    ? locale === "en" && ctx.member.customRoleName.en
      ? ctx.member.customRoleName.en
      : ctx.member.customRoleName.ar
    : tRoles(ctx.member.role);
  const tNew = await getTranslations("Appointments.new");
  // Only screens that exist get a menu entry.
  const nav = navFor(ctx.member).filter((key) => BUILT.has(key));
  const tabs = nav.filter((key) => key !== "settings");
  // Support access is never silent: the support person sees what they may do, everyone else sees who's in and how.
  const supportNow = ctx.support
    ? ctx.support
    : await withTenant(ctx.clinic.id, async (tx) => {
        const rows = await tx
          .select({ expiresAt: supportGrants.expiresAt, mode: supportGrants.mode })
          .from(supportGrants)
          .where(and(isNull(supportGrants.endedAt), gt(supportGrants.expiresAt, new Date())));
        if (rows.length === 0) return null;
        // An edit grant outranks a view one; show the latest end time.
        return {
          mode: rows.some((r) => r.mode === "edit") ? ("edit" as const) : ("view" as const),
          expiresAt: new Date(Math.max(...rows.map((r) => r.expiresAt.getTime()))),
        };
      });
  // More than one branch (Pro, phase 6): a switcher; the choice scopes the day, rooms, hours and cash box.
  const branchInfo = await withTenant(ctx.clinic.id, async (tx) => ({
    choices: await branchChoices(tx),
    current: (await currentBranch(tx))?.id ?? null,
  }));
  const switcher =
    branchInfo.choices.length > 1 ? (
      <BranchSwitcher branches={branchInfo.choices} currentId={branchInfo.current} />
    ) : null;
  const renewalNotice = renewalMessage(ctx.clinic, locale as Locale, t);
  const clinicName = locale === "en" && ctx.clinic.nameEn ? ctx.clinic.nameEn : ctx.clinic.nameAr;
  const personInitial = ctx.user.name.replace(/^د\.\s*/, "").charAt(0);
  const canBook = can(ctx.member, "appointments.view_book", { mode: "write", ownedByMember: true });
  const search = {
    patients: can(ctx.member, "appointments.view_book", { ownedByMember: true }),
    destinations: await destinationsFor(ctx.member, Boolean(ctx.support)),
  };
  // Online booking on: everyone at the desk can copy the public link (it used to live only in owner settings).
  const bookingLink = bookingSettings(ctx.clinic.settings).enabled
    ? `${clinicOrigin(ctx.clinic.slug, getEnv().APP_BASE_DOMAIN)}/book`
    : null;
  const mark = <ClinicMark slug={ctx.clinic.slug} logoKey={ctx.clinic.logoKey} nameAr={ctx.clinic.nameAr} />;

  return (
    <div className="min-h-screen bg-surface-3 md:flex" style={brandStyle(ctx.clinic.brandColor)}>
      {ctx.support && (
        <SupportExpiry expiresAt={ctx.support.expiresAt.getTime()} serverTime={(await getNow()).getTime()} />
      )}
      <Toaster closeLabel={t("close")} />
      {/* Desktop sidebar */}
      <aside className="sticky top-0 hidden h-screen overflow-y-auto w-64 print:hidden shrink-0 flex-col border-e border-line bg-surface md:flex">
        <div className="flex items-center gap-3 px-5 py-5">
          {mark}
          <span className="min-w-0 text-[16px] font-semibold leading-snug">{clinicName}</span>
        </div>
        {switcher && <div className="px-4 pb-4">{switcher}</div>}
        {canBook && (
          <div className="px-4 pb-4">
            <NewAppointment className="inline-flex min-h-11 w-full items-center justify-center gap-2 rounded-button bg-brand px-4 font-medium text-white hover:bg-brand-hover">
              <Icon name="plus" size={18} />
              {tNew("button")}
              <kbd className="ms-1 rounded-chip bg-white/20 px-1.5 text-[12px]">N</kbd>
            </NewAppointment>
          </div>
        )}
        {!ownSearch && (
          <div className="px-4 pb-3">
            <SearchShortcut selector="[data-quick-search]" />
            <QuickSearch {...search} />
          </div>
        )}
        <nav aria-label={t("navLabel")} className="flex flex-1 shrink-0 flex-col gap-0.5 px-3">
          {nav.map((key) => (
            <Link
              key={key}
              href={NAV_HREF[key]}
              aria-current={key === active ? "page" : undefined}
              className={`flex h-10 items-center gap-3 rounded-control px-3 text-[15px] ${
                key === active
                  ? "bg-surface-2 font-medium text-ink shadow-[inset_0_0_0_1px_var(--line)]"
                  : "text-ink-2 hover:bg-surface-3 hover:text-ink"
              }`}
            >
              <Icon name={key} className={key === active ? "text-brand" : "text-muted"} />
              {tNav(key)}
            </Link>
          ))}
          {bookingLink && <BookingLink link={bookingLink} className="mx-1 mt-4" />}
        </nav>
        <div className="border-t border-line-soft p-4">
          <div className="flex items-center gap-3">
            <span className="inline-flex size-9 shrink-0 items-center justify-center rounded-full bg-surface-2 text-[14px] font-semibold">
              {personInitial}
            </span>
            <div className="min-w-0 leading-tight">
              <p className="truncate text-[14px] font-medium">{ctx.user.name}</p>
              <p className="text-[13px] text-muted">{roleLabel}</p>
            </div>
          </div>
          <div className="mt-3 flex flex-col gap-0.5">
            <SignOutButton
              label={t("signOut")}
              icon={<Icon name="logout" size={16} />}
              className="flex h-9 items-center gap-3 rounded-control px-3 text-[14px] text-muted hover:bg-surface-3 hover:text-ink"
            />
            <details>
              <summary className="cursor-pointer px-3 py-2 text-sm">{t("account")}</summary>{" "}
              <Link
                href="/account/security"
                className="flex h-9 items-center gap-3 rounded-control px-3 text-[14px] text-muted hover:bg-surface-3 hover:text-ink"
              >
                <Icon name="shield" size={16} />
                {t("security")}
              </Link>
              <LanguageSwitch
                icon={<Icon name="language" size={16} />}
                className="flex h-9 items-center gap-3 rounded-control px-3 text-[14px] text-muted hover:bg-surface-3 hover:text-ink"
              />
              <ThemeToggle
                label={t("darkMode")}
                icon={<Icon name="theme" size={16} />}
                className="flex h-9 items-center gap-3 rounded-control px-3 text-start text-[14px] text-muted hover:bg-surface-3 hover:text-ink aria-pressed:text-ink"
              />
              <Pwa />
            </details>
          </div>
          <div className="mt-3 flex justify-center border-t border-line-soft pt-3 opacity-80">
            <BrandWordmark height={22} />
          </div>
        </div>
      </aside>

      <div className="flex min-w-0 flex-1 flex-col">
        {/* Phone top bar */}
        <header className="sticky top-0 z-30 border-b border-line bg-surface px-4 pt-[max(env(safe-area-inset-top),0.625rem)] pb-2.5 md:hidden print:hidden">
          <div className="flex items-center gap-2">
            <div className="min-w-0 flex-1">
              <p className="truncate font-semibold">{clinicName}</p>
              {switcher}
            </div>
            {!ownSearch && <PhoneSearch {...search} />}
            {canBook && (
              <NewAppointment className="inline-flex size-11 items-center justify-center rounded-button bg-brand text-white">
                <Icon name="plus" size={20} />
                <span className="sr-only">{tNew("button")}</span>
              </NewAppointment>
            )}
            <button
              popoverTarget="staff-account"
              aria-label={t("account")}
              className={`size-11 rounded-full bg-surface-2 font-semibold ${active === "settings" ? "ring-2 ring-brand" : ""}`}
            >
              {personInitial}
            </button>
            <div
              popover="auto"
              id="staff-account"
              className="fixed inset-auto end-3 top-[max(4rem,env(safe-area-inset-top))] max-h-[70dvh] w-72 max-w-[92vw] overflow-auto rounded-card border border-line bg-surface p-4 text-ink shadow-lg"
            >
              <p className="wrap-anywhere font-medium">
                {ctx.user.name} · {roleLabel}
              </p>
              <SignOutButton
                label={t("signOut")}
                icon={<Icon name="logout" />}
                className="flex min-h-11 items-center gap-3"
              />
              {nav.includes("settings") && (
                <Link
                  href="/settings"
                  aria-current={active === "settings" ? "page" : undefined}
                  className="flex min-h-11 items-center gap-3 aria-current:font-medium aria-current:text-brand"
                >
                  <Icon name="settings" />
                  {tNav("settings")}
                </Link>
              )}
              <Link
                href="/account/security"
                className="flex min-h-11 items-center gap-3 rounded-control px-3 text-[14px] text-muted hover:bg-surface-3 hover:text-ink"
              >
                <Icon name="shield" size={16} />
                {t("security")}
              </Link>
              <LanguageSwitch
                icon={<Icon name="language" size={16} />}
                className="flex min-h-11 items-center gap-3 rounded-control px-3 text-[14px] text-muted hover:bg-surface-3 hover:text-ink"
              />
              <ThemeToggle
                label={t("darkMode")}
                icon={<Icon name="theme" size={16} />}
                className="flex min-h-11 items-center gap-3 rounded-control px-3 text-start text-[14px] text-muted hover:bg-surface-3 hover:text-ink aria-pressed:text-ink"
              />
              <Pwa />
              {bookingLink && <BookingLink link={bookingLink} />}
            </div>
          </div>
        </header>

        {supportNow && (
          <p
            role="status"
            className={`border-b px-4 py-2 text-[14px] sm:px-8 ${supportNow.mode === "edit" ? "border-red-fill bg-red-bg text-red-text" : "border-amber-line bg-amber-bg text-amber-text"}`}
          >
            {t(
              ctx.support
                ? supportNow.mode === "edit"
                  ? "editing"
                  : "viewing"
                : supportNow.mode === "edit"
                  ? "bannerEdit"
                  : "banner",
              { time: formatTime(supportNow.expiresAt, locale as Locale) },
            )}
          </p>
        )}
        {renewalNotice && (
          <p
            role="status"
            className="border-b border-amber-line bg-amber-bg px-4 py-2 text-[14px] text-amber-text sm:px-8"
          >
            {renewalNotice}
          </p>
        )}
        {ctx.clinic.status === "read_only" && (
          <p
            role="status"
            className="border-b border-red-fill bg-red-bg px-4 py-2 text-[14px] text-red-text sm:px-8"
          >
            {t("readOnly")}
          </p>
        )}
        <div className="flex-1 pb-[var(--tabbar)] md:pb-0">{children}</div>

        {/* Phone tab bar */}
        <nav
          aria-label={t("navLabel")}
          className="fixed inset-x-0 bottom-0 z-30 grid border-t border-line bg-surface px-2 pt-1 pb-[var(--safe-bottom)] shadow-[0_-4px_16px_rgba(0,0,0,.06)] md:hidden print:hidden"
          style={{ gridTemplateColumns: `repeat(${tabs.length}, minmax(0, 1fr))` }}
        >
          {tabs.map((key) => (
            <Link
              key={key}
              href={NAV_HREF[key]}
              aria-current={key === active ? "page" : undefined}
              className={`flex min-h-14 wrap-anywhere text-center flex-col items-center justify-center gap-1 rounded-control text-[13px] ${key === active ? "bg-brand-tint font-medium text-brand" : "text-muted"}`}
            >
              <Icon name={key} size={22} />
              {tNav(key)}
            </Link>
          ))}
        </nav>
      </div>
    </div>
  );
}

/** Shown when someone is signed in but can't use this clinic. */
export async function AccessMessage({ reason }: { reason: "not_member" | "clinic_closed" }) {
  const t = await getTranslations("Access");
  return (
    <main className="flex min-h-screen items-center justify-center bg-surface-3 px-4">
      <div className="w-full max-w-sm rounded-dialog border border-line bg-surface p-7">
        <h1 className="text-[18px] font-semibold">{t(`${reason}.title`)}</h1>
        <p className="mt-1 text-muted">{t(`${reason}.body`)}</p>
        <SignOutButton
          label={t("signOut")}
          className="mt-5 rounded-button border border-line-strong px-4 py-2 font-medium hover:bg-surface-2"
        />
      </div>
    </main>
  );
}

const TRIAL_WARNING_DAYS = 7;

/** Tells everyone what's coming: the trial ending soon, or an overdue renewal and the day read-only mode starts. */
function renewalMessage(
  clinic: { status: string; trialEndsAt: Date | null; paidUntil: Date | null },
  locale: Locale,
  t: (key: "trialEnding" | "pastDue", values: { date: string }) => string,
): string | null {
  const end = coverageEnd(clinic);
  if (!end) return null;
  if (clinic.status === "past_due") {
    return t("pastDue", { date: formatDate(new Date(end.getTime() + GRACE_DAYS * 86_400_000), locale) });
  }
  const daysLeft = (end.getTime() - Date.now()) / 86_400_000;
  if (
    (clinic.status === "trial" || clinic.status === "active") &&
    daysLeft >= 0 &&
    daysLeft <= TRIAL_WARNING_DAYS
  ) {
    return t("trialEnding", { date: formatDate(end, locale) });
  }
  return null;
}
