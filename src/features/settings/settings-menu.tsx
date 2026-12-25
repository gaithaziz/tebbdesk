import { getTranslations } from "next-intl/server";
import { Menu } from "@/components/ui/menu";
import type { StaffOk } from "@/features/staff/staff-gate";
import { Link } from "@/i18n/navigation";
import { can } from "@/server/permissions/can";
import { settingsKeys, settingsText, type SettingsKey } from "./pages";

/** «صفحات الإعدادات» on every settings page: straight to another one, without going back to the index first. */
export async function SettingsMenu({ ctx, current }: { ctx: StaffOk; current: SettingsKey }) {
  // Someone who may only edit the message texts has no other settings page.
  if (!can(ctx.member, "settings.manage")) return null;
  const t = await getTranslations("Settings");
  return (
    <Menu label={t("menu")}>
      <nav aria-label={t("menu")}>
        {settingsKeys(Boolean(ctx.support)).map((key) => (
          <Link
            key={key}
            href={`/settings/${key}`}
            aria-current={key === current ? "page" : undefined}
            className="flex min-h-11 items-center rounded-control px-3 text-[15px] hover:bg-surface-2 aria-current:bg-surface-2 aria-current:font-medium sm:min-h-9"
          >
            {t(`${settingsText(key)}.title`)}
          </Link>
        ))}
      </nav>
    </Menu>
  );
}
