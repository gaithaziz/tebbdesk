import { BrandMark } from "@/components/brand";
import { LanguageSwitch } from "@/components/language-switch";
import { ThemeToggle } from "@/components/theme-toggle";
import { getTranslations } from "next-intl/server";
import type { CSSProperties, ReactNode } from "react";
import { SignOutButton } from "@/features/auth/sign-out-button";
import { Icon } from "@/components/ui/icons";
import { Link } from "@/i18n/navigation";
import type { AdminContext } from "@/server/admin-session";

type Ok = Extract<AdminContext, { kind: "ok" }>;

/**
 * The super-admin console's shell: TebbDesk's own identity in ink, no clinic colour (DESIGN › Screen index,
 * super-admin). Same structure as the staff shell so the product feels like one thing.
 */
export async function AdminShell({
  ctx,
  children,
  active = "clinics",
}: {
  ctx: Ok;
  children: ReactNode;
  active?: "clinics" | "reports" | "settings";
}) {
  const t = await getTranslations("Admin");
  const tShell = await getTranslations("Shell");
  return (
    <div
      className="min-h-screen bg-surface-3 md:flex"
      style={{ "--brand": "var(--solid)", "--brand-hover": "var(--solid-hover)" } as CSSProperties}
    >
      <aside className="sticky top-0 hidden h-screen w-64 shrink-0 flex-col border-e border-line bg-surface md:flex">
        <div className="flex items-center gap-3 px-5 py-5">
          <BrandMark height={30} />
          <span className="leading-tight">
            <span className="block text-[16px] font-semibold">{t("brand")}</span>
            <span className="block text-[13px] text-muted">{t("title")}</span>
          </span>
        </div>
        <nav aria-label={tShell("navLabel")} className="flex flex-1 flex-col gap-0.5 px-3">
          {(
            [
              { key: "clinics", href: "/", icon: "today", label: t("clinics") },
              { key: "reports", href: "/reports", icon: "finance", label: t("reports.title") },
              { key: "settings", href: "/account", icon: "settings", label: t("settings") },
            ] as const
          ).map((item) => (
            <Link
              key={item.key}
              href={item.href}
              aria-current={item.key === active ? "page" : undefined}
              className={`flex h-10 items-center gap-3 rounded-control px-3 text-[15px] transition-colors ${
                item.key === active
                  ? "bg-surface-2 font-medium shadow-[inset_0_0_0_1px_var(--line)]"
                  : "text-muted hover:bg-surface-3 hover:text-ink"
              }`}
            >
              <Icon name={item.icon} className={item.key === active ? "text-ink" : "text-muted"} />
              {item.label}
            </Link>
          ))}
        </nav>
        <div className="border-t border-line-soft p-4">
          <p className="truncate text-[14px] font-medium">{ctx.user.name}</p>
          <p className="truncate text-[13px] text-muted">{t("role")}</p>
          <LanguageSwitch
            icon={<Icon name="language" size={16} />}
            className="mt-3 flex h-9 items-center gap-3 rounded-control px-3 text-[14px] text-muted hover:bg-surface-3 hover:text-ink"
          />
          <ThemeToggle
            label={tShell("darkMode")}
            icon={<Icon name="theme" size={16} />}
            className="flex h-9 w-full items-center gap-3 rounded-control px-3 text-start text-[14px] text-muted hover:bg-surface-3 hover:text-ink aria-pressed:text-ink"
          />
          <SignOutButton
            label={tShell("signOut")}
            icon={<Icon name="logout" size={16} />}
            className="flex h-9 w-full items-center gap-3 rounded-control px-3 text-[14px] text-muted hover:bg-surface-3 hover:text-ink"
          />
        </div>
      </aside>
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="flex items-center gap-3 border-b border-line bg-surface px-4 py-3 md:hidden">
          <BrandMark height={26} />
          <span className="flex-1 text-[16px] font-semibold">{t("title")}</span>
          <LanguageSwitch className="inline-flex h-10 items-center px-2 text-[14px] text-ink-2 hover:text-ink" />
          <ThemeToggle
            label=""
            icon={
              <>
                <Icon name="theme" size={18} />
                <span className="sr-only">{tShell("darkMode")}</span>
              </>
            }
            className="inline-flex size-11 items-center justify-center"
          />
          <Link
            href="/account"
            aria-label={t("settings")}
            className="inline-flex size-11 items-center justify-center"
          >
            <Icon name="settings" size={18} />
          </Link>
          <SignOutButton
            label=""
            icon={
              <>
                <Icon name="logout" size={18} />
                <span className="sr-only">{tShell("signOut")}</span>
              </>
            }
            className="inline-flex size-11 items-center justify-center"
          />
        </header>
        {children}
      </div>
    </div>
  );
}

/** Shown on admin.<domain> to a signed-in account that isn't a platform admin, or when the platform DB isn't configured. */
export async function AdminMessage({ reason }: { reason: "not_admin" | "unavailable" }) {
  const t = await getTranslations("Admin");
  const tShell = await getTranslations("Shell");
  return (
    <main className="flex min-h-screen items-center justify-center bg-surface-3 px-4">
      <div className="w-full max-w-sm rounded-dialog border border-line bg-surface p-7">
        <h1 className="text-[18px] font-semibold">{t(`${reason}.title`)}</h1>
        <p className="mt-1 text-muted">{t(`${reason}.body`)}</p>
        <SignOutButton
          label={tShell("signOut")}
          className="mt-5 rounded-button border border-line-strong px-4 py-2 font-medium hover:bg-surface-2"
        />
      </div>
    </main>
  );
}
