import { getTranslations } from "next-intl/server";
import { Card } from "@/components/ui/card";
import { Page, PageHeader } from "@/components/ui/page";
import { Link } from "@/i18n/navigation";
import type { Locale } from "@/i18n/routing";
import { formatDate, formatNumber } from "@/lib/format";
import type { ClinicStatus } from "@/server/db/schema";
import { coverageEnd } from "./rules";
import type { ClinicRow } from "./service";

const TONE: Record<ClinicStatus, string> = {
  trial: "bg-surface-2 text-muted",
  active: "bg-surface-2 text-good-text",
  past_due: "bg-amber-bg text-amber-text",
  read_only: "bg-amber-bg text-amber-text",
  suspended: "bg-red-bg text-red-text",
  archived: "bg-surface-2 text-faint",
};

export async function StatusBadge({ status }: { status: ClinicStatus }) {
  const t = await getTranslations("Admin.status");
  return (
    <span className={`inline-flex rounded-chip px-2.5 py-0.5 text-[13px] font-medium ${TONE[status]}`}>
      {t(status)}
    </span>
  );
}

/** The dashboard tile counts paid periods ending within this many days. */
const RENEWAL_WINDOW_DAYS = 14;

export async function ClinicsView({
  rows: all,
  locale,
  archived: showArchived = false,
}: {
  rows: ClinicRow[];
  locale: Locale;
  /** Show the archived clinics instead of the live ones (`?show=archived`). */
  archived?: boolean;
}) {
  const t = await getTranslations("Admin");
  const live = all.filter((r) => r.status !== "archived");
  const archivedCount = all.length - live.length;
  const priority = (r: ClinicRow) => Number(["past_due", "read_only"].includes(r.status));
  const rows = showArchived
    ? all.filter((r) => r.status === "archived")
    : [...live].sort(
        (a, b) =>
          priority(b) - priority(a) ||
          (coverageEnd(a)?.getTime() ?? Infinity) - (coverageEnd(b)?.getTime() ?? Infinity),
      );
  const count = (s: ClinicStatus[]) => live.filter((r) => s.includes(r.status)).length;
  const now = new Date();
  const soon = new Date(now.getTime() + RENEWAL_WINDOW_DAYS * 86_400_000);
  const tiles: { label: string; value: number; warn?: boolean; note?: string }[] = [
    { label: t("tiles.active"), value: count(["active"]) },
    {
      // Who the owner has to collect from soon; clinics with no payment yet are noted under it.
      label: t("tiles.renewals"),
      value: live.filter((r) => r.paidUntil && r.paidUntil >= now && r.paidUntil <= soon).length,
      note: t("tiles.unpaidNote", {
        count: formatNumber(live.filter((r) => r.status === "active" && !r.paidUntil).length, locale),
      }),
    },
    { label: t("tiles.overdue"), value: count(["past_due", "read_only"]), warn: true },
    { label: t("tiles.suspended"), value: count(["suspended"]), warn: true },
  ];
  return (
    <Page>
      <PageHeader
        title={t("clinics")}
        meta={formatNumber(rows.length, locale)}
        actions={
          <Link
            href="/clinics/new"
            className="rounded-button bg-brand px-4 py-2 font-medium text-white hover:bg-brand-hover"
          >
            {t("create.title")}
          </Link>
        }
      />
      <div className="mb-6 grid grid-cols-2 overflow-hidden rounded-card border border-line bg-surface max-lg:[&>*:nth-child(n+3)]:border-t max-lg:[&>*:nth-child(even)]:border-s max-lg:[&>*]:border-line lg:grid-cols-4 lg:[&>*+*]:border-s lg:[&>*+*]:border-line">
        {tiles.map((x) => (
          <div key={x.label} className="px-5 py-4">
            <p className="text-[14px] text-muted">{x.label}</p>
            <p className={`mt-1 text-[28px] font-semibold ${x.warn && x.value > 0 ? "text-amber-text" : ""}`}>
              <span className="num">{formatNumber(x.value, locale)}</span>
            </p>
            {x.note && <p className="num text-[13px] text-muted">{x.note}</p>}
          </div>
        ))}
      </div>
      <nav className="mb-3 flex gap-4 text-[14px]" aria-label={t("filter.label")}>
        <Link
          href="/"
          aria-current={showArchived ? undefined : "page"}
          className={showArchived ? "text-muted hover:underline" : "font-medium text-ink"}
        >
          {t("filter.live")}
        </Link>
        <Link
          href="/?show=archived"
          aria-current={showArchived ? "page" : undefined}
          className={showArchived ? "font-medium text-ink" : "text-muted hover:underline"}
        >
          {t("filter.archived")} <span className="num">({formatNumber(archivedCount, locale)})</span>
        </Link>
      </nav>
      <Card>
        {rows.length === 0 ? (
          <p className="px-6 py-10 text-center text-muted">{t(showArchived ? "filter.none" : "empty")}</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[820px] text-[15px]">
              <thead>
                <tr className="border-b border-line-soft text-start text-[13px] text-muted">
                  {["clinic", "plan", "status", "activity", "renewal"].map((k) => (
                    <th key={k} className="px-4 py-3 text-start font-medium">
                      {t(`cols.${k}`)}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => {
                  const end = coverageEnd(r);
                  return (
                    <tr key={r.id} className="border-b border-line-soft last:border-0 hover:bg-surface-2">
                      <td className="px-4 py-3">
                        <Link href={`/clinics/${r.id}`} className="font-medium hover:underline">
                          {r.nameAr}
                        </Link>
                        <p dir="ltr" className="text-start text-[13px] text-muted">
                          {r.slug}
                        </p>
                      </td>
                      <td className="px-4 py-3">{t(`create.plans.${r.plan}`)}</td>
                      <td className="px-4 py-3">
                        <StatusBadge status={r.status} />
                      </td>
                      <td className="num px-4 py-3 text-muted">
                        {r.lastActivity ? formatDate(r.lastActivity, locale) : "—"}
                      </td>
                      <td className="num px-4 py-3 text-muted">{end ? formatDate(end, locale) : "—"}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </Page>
  );
}
