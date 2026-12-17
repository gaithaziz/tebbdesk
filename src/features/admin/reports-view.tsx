import { getTranslations } from "next-intl/server";
import { Card } from "@/components/ui/card";
import { Page, PageHeader } from "@/components/ui/page";
import { Link } from "@/i18n/navigation";
import type { Locale } from "@/i18n/routing";
import { formatDate, formatMoney, formatNumber } from "@/lib/format";
import type { ClinicUsage, MonthRow } from "./reports";
import type { ClinicRow } from "./service";

const DAY = 86_400_000;

type Props = {
  rows: ClinicRow[];
  months: MonthRow[];
  mrrFils: number;
  usage: Map<string, ClinicUsage>;
  locale: Locale;
  now: Date;
};

/** Super-admin reports: money, clinics that need attention, and use across clinics. Counts only, no patient data. */
export async function ReportsView({ rows, months, mrrFils, usage, locale, now }: Props) {
  const t = await getTranslations("Admin.reports");
  const ts = await getTranslations("Admin.status");
  const tp = await getTranslations("Plans.names");
  const n = (x: number) => formatNumber(x, locale);
  const money = (f: number) => formatMoney(f, locale);
  const thisMonth = months.at(-1)!;
  const in30 = now.getTime() + 30 * DAY;
  const live = rows.filter((r) => r.status !== "archived");

  // Clinics start active (no trial); these have no payment recorded yet, so nothing will lapse them.
  const unpaid = live
    .filter((r) => r.status === "active" && !r.paidUntil)
    .sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime());
  const renewals = live
    .filter((r) => r.status === "active" && r.paidUntil && r.paidUntil.getTime() <= in30)
    .sort((a, b) => a.paidUntil!.getTime() - b.paidUntil!.getTime());
  const behind = live.filter(
    (r) => r.status === "past_due" || r.status === "read_only" || r.status === "suspended",
  );
  const quiet = live.filter(
    (r) =>
      r.status === "active" &&
      now.getTime() - r.createdAt.getTime() > 14 * DAY &&
      (!r.lastActivity || now.getTime() - r.lastActivity.getTime() > 14 * DAY),
  );

  const totals = [...usage.values()].reduce(
    (s, u) => ({
      appointments: s.appointments + u.appointments,
      online: s.online + u.online,
      reminders: s.reminders + u.reminders,
      newPatients: s.newPatients + u.newPatients,
    }),
    { appointments: 0, online: 0, reminders: 0, newPatients: 0 },
  );
  const byPlan = (["basic", "pro", "custom"] as const).map((p) => ({
    plan: p,
    n: live.filter((r) => r.plan === p).length,
  }));
  const max = Math.max(1, ...months.map((m) => m.fils));

  const tiles = [
    { label: t("mrr"), value: money(mrrFils), hint: t("mrrHint") },
    {
      label: t("collectedThisMonth"),
      value: money(thisMonth.fils),
      hint: t("payments", { n: n(thisMonth.payments) }),
    },
    { label: t("activeClinics"), value: n(live.filter((r) => r.status === "active").length) },
    { label: t("unpaid"), value: n(unpaid.length) },
  ];

  const list = (items: ClinicRow[], date: (r: ClinicRow) => Date | null, empty: string) =>
    items.length === 0 ? (
      <p className="px-5 py-4 text-[14px] text-muted">{empty}</p>
    ) : (
      <ul>
        {items.map((r) => {
          const d = date(r);
          return (
            <li
              key={r.id}
              className="flex items-center justify-between gap-3 border-b border-line-soft px-5 py-3 last:border-0"
            >
              <Link href={`/clinics/${r.id}`} className="min-w-0 truncate font-medium hover:underline">
                {locale === "en" && r.nameEn ? r.nameEn : r.nameAr}
              </Link>
              <span className="num shrink-0 text-[14px] text-muted">
                {d ? formatDate(d, locale) : ts(r.status)}
              </span>
            </li>
          );
        })}
      </ul>
    );

  return (
    <Page>
      <PageHeader
        title={t("title")}
        actions={
          <a
            href={`/api/admin/clinics-csv`}
            download
            className="inline-flex h-10 items-center rounded-button border border-line-strong px-4 text-[14px] font-medium hover:bg-surface-3"
          >
            {t("csv")}
          </a>
        }
      />
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {tiles.map((tile) => (
          <section key={tile.label} className="rounded-card border border-line bg-surface p-5">
            <p className="text-[14px] text-muted">{tile.label}</p>
            <p className="num mt-2 text-[26px] font-semibold">{tile.value}</p>
            {tile.hint && <p className="mt-1 text-[13px] text-muted">{tile.hint}</p>}
          </section>
        ))}
      </div>

      <Card title={t("byMonth")} className="mt-4" bodyClassName="p-5">
        <ol className="flex h-48 items-end gap-2" aria-label={t("byMonth")}>
          {months.map((m) => (
            <li key={m.month} className="flex h-full min-w-0 flex-1 flex-col justify-end gap-2">
              <span className="num truncate text-center text-[12px] text-muted">
                {m.fils ? money(m.fils) : ""}
              </span>
              <span
                className={`block w-full rounded-t-[4px] ${m === thisMonth ? "bg-ink" : "bg-done"}`}
                style={{ height: `${Math.max(m.fils ? 4 : 1, Math.round((m.fils / max) * 100))}%` }}
                title={`${m.month}: ${money(m.fils)}`}
              />
              <span className="num text-center text-[12px] text-muted">
                {formatNumber(Number(m.month.slice(5)), locale)}/
                {formatNumber(Number(m.month.slice(2, 4)), locale)}
              </span>
            </li>
          ))}
        </ol>
        <p className="mt-4 text-[13px] text-muted">
          {t("newClinics", { n: n(months.reduce((s, m) => s + m.newClinics, 0)) })}
        </p>
      </Card>

      <div className="mt-4 grid gap-4 lg:grid-cols-2">
        <Card title={t("unpaidList")} count={n(unpaid.length)}>
          {list(unpaid, (r) => r.createdAt, t("none"))}
        </Card>
        <Card title={t("renewals")} count={n(renewals.length)}>
          {list(renewals, (r) => r.paidUntil, t("none"))}
        </Card>
        <Card title={t("behind")} count={n(behind.length)}>
          {list(behind, () => null, t("none"))}
        </Card>
        <Card title={t("quiet")} count={n(quiet.length)}>
          {list(quiet, (r) => r.lastActivity, t("none"))}
        </Card>
      </div>

      <details className="mt-4 rounded-card border border-line bg-surface p-5">
        <summary className="cursor-pointer font-semibold">{t("usageTitle")}</summary>
        <div className="mt-4 grid gap-6 md:grid-cols-2">
          <dl className="grid grid-cols-[1fr_auto] gap-x-6 gap-y-3 text-[15px]">
            <dt className="text-muted">{t("appointments")}</dt>
            <dd className="num">{n(totals.appointments)}</dd>
            <dt className="text-muted">{t("online")}</dt>
            <dd className="num">{n(totals.online)}</dd>
            <dt className="text-muted">{t("reminders")}</dt>
            <dd className="num">{n(totals.reminders)}</dd>
            <dt className="text-muted">{t("newPatients")}</dt>
            <dd className="num">{n(totals.newPatients)}</dd>
            <dt className="text-muted">{t("storage")}</dt>
            <dd className="num">
              {t("gb", {
                n: formatNumber(
                  Math.round((live.reduce((s, r) => s + r.storageBytes, 0) / 1024 ** 3) * 10) / 10,
                  locale,
                ),
              })}
            </dd>
          </dl>
          <dl className="grid grid-cols-[1fr_auto] gap-x-6 gap-y-3 text-[15px]">
            {byPlan.map((p) => (
              <div key={p.plan} className="contents">
                <dt className="text-muted">{tp(p.plan)}</dt>
                <dd className="num">{n(p.n)}</dd>
              </div>
            ))}
          </dl>
        </div>
      </details>
    </Page>
  );
}
