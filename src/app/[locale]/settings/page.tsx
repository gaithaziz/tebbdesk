import { Icon } from "@/components/ui/icons";
import { Page, PageHeader, PageSkeleton } from "@/components/ui/page";
import { getTranslations } from "next-intl/server";
import { Suspense } from "react";
import { StaffGate } from "@/features/staff/staff-gate";
import { Link } from "@/i18n/navigation";
import { can } from "@/server/permissions/can";

const GROUPS = [
  { group: "daily", keys: ["hours", "services", "team", "booking"] },
  { group: "clinic", keys: ["clinic", "branches", "calendar", "files", "reminders"] },
  { group: "admin", keys: ["roles", "plan", "export"] },
] as const;

export async function generateMetadata() {
  const t = await getTranslations("Settings");
  return { title: t("title") };
}

export default function SettingsPage() {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <StaffGate active="settings" allowed={(ctx) => can(ctx.member, "settings.manage")}>
        {async (ctx) => {
          const t = await getTranslations("Settings");
          return (
            <Page narrow="lg">
              <PageHeader
                title={t("title")}
                actions={
                  <Link className="text-brand underline" href="/settings/setup">
                    {t("setup.start")}
                  </Link>
                }
              />
              <div className="flex flex-col gap-8">
                {GROUPS.map(({ group, keys }) => (
                  <section key={group} aria-labelledby={`settings-${group}`}>
                    <h2 id={`settings-${group}`} className="mb-2 text-[14px] font-medium text-muted">
                      {t(`groups.${group}`)}
                    </h2>
                    <ul className="divide-y divide-line-soft rounded-card border border-line bg-surface">
                      {keys
                        .filter((k) => k !== "export" || !ctx.support)
                        .map((key) => (
                          <li key={key}>
                            <Link
                              href={`/settings/${key}`}
                              className="flex min-h-16 items-center justify-between gap-4 px-4 py-3 hover:bg-surface-3"
                            >
                              <span>
                                <span className="block text-[16px] font-medium">
                                  {t(`${key === "clinic" ? "clinicCard" : key}.title`)}
                                </span>
                                <span className="block text-[14px] text-muted">
                                  {t(`${key === "clinic" ? "clinicCard" : key}.hint`)}
                                </span>
                              </span>
                              <Icon name="forward" size={18} className="text-muted" />
                            </Link>
                          </li>
                        ))}
                    </ul>
                  </section>
                ))}
              </div>
            </Page>
          );
        }}
      </StaffGate>
    </Suspense>
  );
}
