import { notFound } from "next/navigation";
import { Link } from "@/i18n/navigation";
import { getLocale, getTranslations } from "next-intl/server";
import { Suspense } from "react";
import { googleCalendarUrl } from "@/features/booking/ics";
import { ManageActions } from "@/features/booking/manage-actions";
import { PublicShell } from "@/features/booking/public-shell";
import { bookingByToken, loadPublicClinic } from "@/features/booking/service";
import type { Locale } from "@/i18n/routing";
import { formatDate, formatMoney, formatPhone, formatTime } from "@/lib/format";
import { withTenant } from "@/server/db";
import { getHostTarget } from "@/server/tenant";

export async function generateMetadata() {
  const t = await getTranslations("Book.manage");
  return { title: t("title"), robots: { index: false, follow: false } };
}

export default function ManagePage({ params }: PageProps<"/[locale]/book/manage/[token]">) {
  return (
    <Suspense fallback={<div className="min-h-screen bg-surface-3" />}>
      <Manage params={params} />
    </Suspense>
  );
}

async function Manage({ params }: Pick<PageProps<"/[locale]/book/manage/[token]">, "params">) {
  const { token } = await params;
  const target = await getHostTarget();
  if (target.kind !== "clinic") notFound();
  const clinic = await loadPublicClinic(target.slug);
  if (!clinic) notFound();
  const b = await withTenant(clinic.id, (tx) => bookingByToken(tx, clinic, token));
  if (!b) {
    // A wrong or old link: say so inside the clinic's own page and offer a fresh booking, not the staff login.
    const te = await getTranslations("Errors.notFound");
    return (
      <PublicShell clinic={clinic}>
        <section className="flex flex-col items-center gap-2 rounded-card border border-line bg-surface p-6 text-center">
          <h1 className="text-[20px] font-semibold">{te("title")}</h1>
          <p className="text-muted">{te("body")}</p>
          <Link
            href="/book"
            className="mt-3 inline-flex min-h-11 items-center rounded-button bg-brand px-5 font-medium text-white hover:bg-brand-hover"
          >
            {te("book")}
          </Link>
        </section>
      </PublicShell>
    );
  }
  const t = await getTranslations("Book.manage");
  const locale = (await getLocale()) as Locale;
  const cancelled = b.status === "cancelled";
  const state = cancelled ? "cancelled" : b.pending ? "pending" : "confirmed";
  const service = locale === "en" && b.serviceNameEn ? b.serviceNameEn : b.serviceNameAr;
  return (
    <PublicShell clinic={{ ...clinic, ...b.branch }}>
      <section className="flex flex-col gap-5 rounded-card border border-line bg-surface p-5">
        <div>
          <span
            className={`inline-flex rounded-chip px-3 py-1 text-[14px] font-medium ${cancelled ? "bg-surface-2 text-muted" : b.pending ? "bg-amber-bg text-amber-text" : "bg-surface-2 text-good-text"}`}
          >
            {t(`state.${state}`)}
          </span>
          <h2 className="mt-3 text-[20px] font-semibold">{t(`heading.${state}`)}</h2>
          <p className="mt-1 text-[15px] text-muted">{t(`note.${state}`)}</p>
        </div>
        <dl className="grid grid-cols-[7rem_1fr] gap-x-3 gap-y-2 text-[16px]">
          <dt className="text-muted">{t("service")}</dt>
          <dd className="font-medium">{service}</dd>
          <dt className="text-muted">{t("when")}</dt>
          <dd className="num font-medium">
            <span className="block">{formatDate(b.startsAt, locale, { weekday: true })}</span>
            <span className="block">{formatTime(b.startsAt, locale, { suffix: true })}</span>
          </dd>
          <dt className="text-muted">{t("doctor")}</dt>
          <dd>{b.practitionerName}</dd>
          {b.priceFils !== null && (
            <>
              <dt className="text-muted">{t("price")}</dt>
              <dd className="num">{formatMoney(b.priceFils, locale)}</dd>
            </>
          )}
          {b.branch.address && (
            <>
              <dt className="text-muted">{t("where")}</dt>
              <dd>
                {b.branch.address}
                {b.branch.mapUrl && (
                  <>
                    {" "}
                    <a
                      href={b.branch.mapUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="text-brand underline"
                    >
                      {t("map")}
                    </a>
                  </>
                )}
              </dd>
            </>
          )}
          {b.branch.phone && (
            <>
              <dt className="text-muted">{t("phone")}</dt>
              <dd dir="ltr" className="num text-start">
                <a href={`tel:${b.branch.phone}`} className="text-brand">
                  {formatPhone(b.branch.phone)}
                </a>
              </dd>
            </>
          )}
        </dl>
        {!cancelled && !b.pending && (
          // Two ways, because phones differ: iPhone opens the .ics file in Calendar; Android's Calendar app doesn't
          // open .ics files, so it gets a Google Calendar link (opens the app, or the website) with the visit filled in.
          <details>
            <summary className="cursor-pointer py-3">{t("addToCalendar")}</summary>
            <div className="flex flex-wrap gap-2">
              <a
                href={googleCalendarUrl({
                  start: b.startsAt,
                  end: b.endsAt,
                  title: `${clinic.nameAr} · ${b.serviceNameAr}`,
                  location: b.branch.address,
                  description: b.practitionerName,
                })}
                target="_blank"
                rel="noopener"
                className="inline-flex min-h-11 items-center rounded-button border border-line-strong px-4 font-medium hover:bg-surface-2"
              >
                {t("calendarGoogle")}
              </a>
              <a
                href={`/api/book/ics?t=${encodeURIComponent(token)}`}
                className="inline-flex min-h-11 items-center rounded-button border border-line-strong px-4 font-medium hover:bg-surface-2"
              >
                {t("calendarApple")}
              </a>
            </div>
          </details>
        )}
        {b.canChange ? (
          <ManageActions
            current={b.startsAt.toISOString()}
            branchId={b.branch.branchId}
            token={token}
            serviceId={b.serviceId}
            extraServiceIds={b.extraServiceIds}
            bundleId={b.bundleId}
            practitionerId={b.practitionerId}
          />
        ) : (
          !cancelled && <p className="text-[14px] text-muted">{t("tooLate")}</p>
        )}
      </section>
    </PublicShell>
  );
}
