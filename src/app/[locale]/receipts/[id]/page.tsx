import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { Suspense } from "react";
import { z } from "zod";
import { ClinicMark } from "@/features/settings/clinic-mark";
import { Page, PageSkeleton } from "@/components/ui/page";
import { BookNextButton } from "@/features/appointments/book-next";
import { DeleteReceiptButton } from "@/features/billing/delete-receipt-button";
import { PrintButton } from "@/features/billing/print-button";
import { getReceipt } from "@/features/billing/service";
import { StaffGate } from "@/features/staff/staff-gate";
import { Link } from "@/i18n/navigation";
import { formatDate, formatFileNo, formatMoney, formatPhone, formatTime } from "@/lib/format";
import { withTenant } from "@/server/db";
import { can } from "@/server/permissions/can";
import { whatsappLink } from "@/features/reminders/template";

export async function generateMetadata() {
  const t = await getTranslations("Receipt");
  return { title: t("title") };
}

export default function ReceiptPage({ params }: PageProps<"/[locale]/receipts/[id]">) {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <Receipt params={params} />
    </Suspense>
  );
}

async function Receipt({ params }: Pick<PageProps<"/[locale]/receipts/[id]">, "params">) {
  const id = z.uuid().safeParse((await params).id);
  if (!id.success) notFound();
  return (
    <StaffGate active="cashbox" allowed={(ctx) => can(ctx.member, "payments.collect", { mode: "read" })}>
      {async (ctx, locale) => {
        const t = await getTranslations("Receipt");
        const ta = await getTranslations({ locale: "ar", namespace: "Receipt" });
        const tb = await getTranslations("Billing");
        const actor = {
          clinicId: ctx.clinic.id,
          userId: ctx.user.id,
          memberId: ctx.member.id,
          role: ctx.member.role,
          discountLimitPct: ctx.member.discountLimitPct,
        };
        const r = await withTenant(ctx.clinic.id, (tx) => getReceipt(tx, actor, id.data));
        if (!r) notFound();
        const m = (n: number) => formatMoney(n, locale);
        const remaining = r.remainingFils;
        const invoiceNos = r.invoiceNumbers.map((n) => formatFileNo(n, locale)).join("، ");
        const clinicName = locale === "en" && ctx.clinic.nameEn ? ctx.clinic.nameEn : ctx.clinic.nameAr;
        const patientName = locale === "en" && r.patient.nameEn ? r.patient.nameEn : r.patient.nameAr;
        const message = ta("whatsapp", {
          patient: r.patient.nameAr,
          clinic: ctx.clinic.nameAr,
          amount: formatMoney(r.amountFils, "ar"),
          date: formatDate(r.receivedAt, "ar"),
          invoice: r.invoiceNumbers.map((n) => formatFileNo(n, "ar")).join("، "),
        });
        return (
          <Page>
            <article
              aria-label={t("title")}
              className="mx-auto max-w-md rounded-card border border-line bg-surface p-6 print:border-0 print:p-0"
            >
              <header className="flex flex-col items-center border-b border-line-soft pb-4 text-center">
                {ctx.clinic.logoKey && (
                  <ClinicMark
                    slug={ctx.clinic.slug}
                    logoKey={ctx.clinic.logoKey}
                    nameAr={ctx.clinic.nameAr}
                    size={56}
                    className="mb-2"
                  />
                )}
                <p className="text-[18px] font-semibold">{clinicName}</p>
                <h1 className="mt-1 text-[15px] text-muted">{t("title")}</h1>
              </header>
              <dl className="mt-4 grid grid-cols-[auto_1fr] gap-x-6 gap-y-2 text-[15px]">
                <dt className="text-muted">{t("invoice")}</dt>
                <dd className="num text-end">{invoiceNos}</dd>
                <dt className="text-muted">{t("date")}</dt>
                <dd className="num text-end">
                  {formatDate(r.receivedAt, locale)} · {formatTime(r.receivedAt, locale)}
                </dd>
                <dt className="text-muted">{t("patient")}</dt>
                <dd className="text-end">{patientName}</dd>
                <dt className="text-muted">{t("phone")}</dt>
                <dd dir="ltr" className="num text-end">
                  {formatPhone(r.patient.phone)}
                </dd>
              </dl>
              <ul className="mt-4 divide-y divide-line-soft border-y border-line-soft text-[15px]">
                {r.items.map((it, i) => (
                  <li key={i} className="flex justify-between py-2">
                    <span>{it.description}</span>
                    <span className="num">{m(it.qty * it.unitPriceFils)}</span>
                  </li>
                ))}
                {r.discountFils > 0 && (
                  <li className="flex justify-between py-2 text-good-text">
                    <span>{t("discount")}</span>
                    <span className="num">−{m(r.discountFils)}</span>
                  </li>
                )}
                {r.paidBeforeFils > 0 && (
                  <li className="flex justify-between py-2 text-muted">
                    <span>{t("paidBefore")}</span>
                    <span className="num">−{m(r.paidBeforeFils)}</span>
                  </li>
                )}
              </ul>
              <div className="mt-4 flex items-baseline justify-between">
                <span className="text-[15px] text-muted">
                  {t("paid")} · {tb(`methods.${r.method === "bank" ? "card" : r.method}`)}
                </span>
                <span className="num text-[26px] font-semibold">{m(r.amountFils)}</span>
              </div>
              {remaining > 0 && (
                <p className="mt-2 flex justify-between text-[15px] text-amber-text">
                  <span>{t("remaining")}</span>
                  <span className="num">{m(remaining)}</span>
                </p>
              )}
              <p className="mt-4 text-center text-[13px] text-muted">
                {t("receivedBy", { name: r.receivedByName })}
              </p>
            </article>
            <div className="mx-auto mt-5 flex max-w-md flex-wrap justify-center gap-3 print:hidden">
              <PrintButton
                label={t("print")}
                className="rounded-button bg-solid px-5 py-2.5 font-medium text-white hover:bg-solid-hover"
              />
              {r.patient.whatsappOptIn && (
                <a
                  href={whatsappLink(r.patient.phone, message)}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center rounded-button border border-wa-line bg-wa-bg px-5 py-2.5 font-medium text-wa-text"
                >
                  {t("sendWhatsapp")}
                </a>
              )}
              {can(ctx.member, "appointments.view_book", { mode: "write", ownedByMember: true }) && (
                <BookNextButton
                  patient={r.patient}
                  className="inline-flex items-center rounded-button border border-line-strong px-5 py-2.5 font-medium hover:bg-surface-2"
                />
              )}
              <Link
                href="/"
                className="inline-flex items-center rounded-button border border-line-strong px-5 py-2.5 font-medium hover:bg-surface-2"
              >
                {t("done")}
              </Link>
            </div>
            {r.canDelete && (
              <details className="mx-auto mt-4 max-w-md text-center print:hidden">
                <summary className="cursor-pointer py-3">{t("actionsMenu")}</summary>
                <DeleteReceiptButton
                  paymentId={r.paymentId}
                  canDeleteWithBill={r.canDeleteWithBill}
                  afterHref={
                    can(ctx.member, "patients.manage", { mode: "read" })
                      ? `/patients?p=${r.patient.id}`
                      : "/cashbox"
                  }
                  className="rounded-button border border-line-strong px-5 py-2.5 font-medium text-red-text-2 hover:bg-red-bg"
                />
              </details>
            )}
          </Page>
        );
      }}
    </StaffGate>
  );
}
