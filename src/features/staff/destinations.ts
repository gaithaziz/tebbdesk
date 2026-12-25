import { getTranslations } from "next-intl/server";
import { FINANCE_TABS } from "@/features/finance/tabs";
import { settingsKeys, settingsText } from "@/features/settings/pages";
import { can, grantOf, navFor, type MemberForPermissions, type NavKey } from "@/server/permissions/can";

export type Destination = { href: string; label: string; hint?: string };

export const NAV_HREF: Record<NavKey, string> = {
  today: "/",
  calendar: "/calendar",
  patients: "/patients",
  cashbox: "/cashbox",
  finance: "/finance",
  settings: "/settings",
};

/** The screens this person can open, for the search. The pages check permissions themselves; this only avoids dead ends. */
export async function destinationsFor(
  member: MemberForPermissions,
  support: boolean,
): Promise<Destination[]> {
  const tNav = await getTranslations("Nav");
  const tf = await getTranslations("Finance");
  const ts = await getTranslations("Settings");
  const nav = navFor(member);
  const fullFinance = grantOf(member, "finance.view")?.level === "full";
  return [
    ...nav.map((key) => ({ href: NAV_HREF[key], label: tNav(key) })),
    ...(fullFinance
      ? [
          { href: "/finance/debts", label: tf("debtsList"), hint: tNav("finance") },
          ...FINANCE_TABS.filter((k) => k !== "overview").map((k) => ({
            href: `/finance?tab=${k}`,
            label: tf(`tabs.${k}`),
            hint: tNav("finance"),
          })),
        ]
      : []),
    ...(nav.includes("settings")
      ? settingsKeys(support).map((k) => ({
          href: `/settings/${k}`,
          label: ts(`${settingsText(k)}.title`),
          hint: ts(`${settingsText(k)}.hint`),
        }))
      : can(member, "messages.templates")
        ? [{ href: "/settings/reminders", label: ts("reminders.title"), hint: ts("reminders.hint") }]
        : []),
  ];
}
