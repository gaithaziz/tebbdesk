import { getTranslations } from "next-intl/server";
import { Card } from "@/components/ui/card";
import { ScrollRow } from "@/components/ui/scroll-row";
import { clinicTexts } from "@/features/reminders/clinic-texts";
import { ReminderTextForm } from "@/features/reminders/reminder-text-form";
import { buildTemplate } from "@/features/messaging/templates";
import { Page, PageHeader } from "@/components/ui/page";
import { Link } from "@/i18n/navigation";
import type { Locale } from "@/i18n/routing";
import { paymentPeriod } from "./rules";
import { formatDate, formatMoney, formatNumber, formatTime } from "@/lib/format";
import { StatusBadge } from "./clinics-view";
import {
  CopyButton,
  ContactForm,
  LifecycleControls,
  LimitsForm,
  MemberActions,
  PaymentForm,
  StatusForm,
  OpenClinicButton,
  SupportControls,
  WhatsAppControls,
} from "./controls";
import type { ClinicUsage } from "./reports";
import { formatPhone } from "@/lib/format";
import { PlanCard } from "@/features/subscription/plan-card";
import { PlanUsageList } from "@/features/subscription/plan-usage";
import { branchLimit, practitionerLimit, storageLimitBytes } from "@/features/subscription/catalog";
import { coverageEnd, suggestedAmountFils } from "./rules";
import type { getClinic, WhatsAppState } from "./service";

type Data = NonNullable<Awaited<ReturnType<typeof getClinic>>>;

/** Links to the blocks of this long page, in the page's order. */
const SECTIONS = [
  ["subscription", "detail.subscription"],
  ["support", "support.title"],
  ["payment", "payment.title"],
  ["history", "payment.history"],
  ["contact", "contact.title"],
  ["usage", "usage30.title"],
  ["plan", "planCard.title"],
  ["limits", "limits.title"],
  ["whatsapp", "whatsapp.title"],
  ["team", "member.title"],
  ["texts", "whatsapp.texts.title"],
] as const;

export async function ClinicDetail({
  data,
  usage30,
  whatsapp,
  fakeProviderAllowed,
  locale,
  now,
}: {
  data: Data;
  usage30: ClinicUsage;
  whatsapp: WhatsAppState;
  fakeProviderAllowed: boolean;
  locale: Locale;
  now: Date;
}) {
  const t = await getTranslations("Admin");
  const { clinic, team, payments, grants, usage } = data;
  const tt = await getTranslations("ReminderText");
  const { texts, sample } = await clinicTexts(clinic);
  const owner =
    team.find((m) => m.role === "owner" && m.status === "active") ?? team.find((m) => m.role === "owner");
  const planUsage = {
    practitioners: {
      used: team.filter((m) => m.status === "active" && m.isPractitioner).length,
      limit: practitionerLimit(clinic.plan, clinic.extraPractitioners),
    },
    branches: { used: usage.branches, limit: branchLimit(clinic.plan, clinic.extraBranches) },
    storage: { used: usage.storageBytes, limit: storageLimitBytes(clinic.plan, clinic.storageLimitGb) },
  };
  const end = coverageEnd(clinic);
  const activeGrant = grants.find((g) => !g.endedAt && g.expiresAt > now);
  const suggestions: Record<number, string> = {};
  for (const m of [1, 3, 6, 12]) {
    const fils = suggestedAmountFils(clinic.plan, m, clinic.extraPractitioners, clinic.extraBranches);
    if (fils !== null) suggestions[m] = String(fils / 1000);
  }
  const paymentRow = (p: (typeof payments)[number]) => (
    <li
      key={p.id}
      className="flex flex-wrap items-baseline gap-x-4 gap-y-1 border-b border-line-soft px-5 py-3 last:border-0"
    >
      <span className="num font-medium">{formatMoney(p.amountFils, locale)}</span>
      <span className="text-muted">{t(`payment.methods.${p.method}`)}</span>
      <span className="num text-[14px] text-muted">
        {formatDate(new Date(`${p.periodStart}T12:00:00Z`), locale)} →{" "}
        {formatDate(new Date(`${p.periodEnd}T12:00:00Z`), locale)}
      </span>
      {p.note && <span className="w-full text-[14px] text-muted">{p.note}</span>}
    </li>
  );
  return (
    <Page>
      <PageHeader
        title={clinic.nameAr}
        meta={clinic.slug}
        actions={
          <Link href="/" className="text-muted hover:underline">
            {t("back")}
          </Link>
        }
      />
      <ScrollRow label={t("detail.sections")} current="" className="mb-4 gap-1 max-sm:-mx-4 max-sm:px-4">
        {SECTIONS.map(([id, key]) => (
          <a
            key={id}
            href={`#${id}`}
            className="inline-flex min-h-11 shrink-0 items-center rounded-control px-3 text-[14px] whitespace-nowrap text-muted hover:bg-surface-2 hover:text-ink sm:min-h-9"
          >
            {t(key)}
          </a>
        ))}
      </ScrollRow>
      <div className="grid gap-4 lg:grid-cols-12">
        <Card
          id="subscription"
          title={t("detail.subscription")}
          className="lg:col-span-8"
          bodyClassName="p-5"
        >
          <dl className="grid grid-cols-2 gap-x-6 gap-y-3 sm:grid-cols-4">
            <div>
              <dt className="text-[13px] text-muted">{t("cols.status")}</dt>
              <dd className="mt-1">
                <StatusBadge status={clinic.status} />
              </dd>
            </div>
            <div>
              <dt className="text-[13px] text-muted">{t("cols.plan")}</dt>
              <dd className="mt-1">{t(`create.plans.${clinic.plan}`)}</dd>
            </div>
            <div>
              <dt className="text-[13px] text-muted">{t("detail.paidUntil")}</dt>
              <dd className="num mt-1">{end ? formatDate(end, locale) : "—"}</dd>
            </div>
            <div>
              <dt className="text-[13px] text-muted">{t("detail.created")}</dt>
              <dd className="num mt-1">{formatDate(clinic.createdAt, locale)}</dd>
            </div>
          </dl>
          <div className="mt-4 flex flex-col gap-3 border-t border-line-soft pt-4">
            <LifecycleControls clinicId={clinic.id} status={clinic.status} />
            <StatusForm clinicId={clinic.id} status={clinic.status} />
          </div>
        </Card>
        <Card
          id="support"
          title={t("support.title")}
          className="lg:col-span-4"
          bodyClassName="flex flex-col gap-3 p-5"
        >
          <p className="text-[14px] text-muted">{t("support.body")}</p>
          {activeGrant && (
            <p className="text-[14px] font-medium text-amber-text">
              {t(activeGrant.mode === "edit" ? "support.activeEditUntil" : "support.activeUntil", {
                time: formatTime(activeGrant.expiresAt, locale),
              })}
            </p>
          )}
          <SupportControls clinicId={clinic.id} active={Boolean(activeGrant)} />
          {activeGrant && <OpenClinicButton clinicId={clinic.id} />}
        </Card>

        <Card id="payment" title={t("payment.title")} className="lg:col-span-5">
          <PaymentForm
            clinicId={clinic.id}
            suggestions={suggestions}
            renewals={Object.fromEntries(
              [1, 3, 6, 12].map((m) => [m, formatDate(paymentPeriod(clinic, m, now).paidUntil, locale)]),
            )}
          />
        </Card>
        <Card
          id="history"
          title={t("payment.history")}
          count={formatNumber(payments.length, locale)}
          className="lg:col-span-7"
        >
          {payments.length === 0 ? (
            <p className="px-5 py-6 text-muted">{t("payment.none")}</p>
          ) : (
            <>
              <ul>{payments.slice(0, 3).map(paymentRow)}</ul>
              {payments.length > 3 && (
                <details>
                  <summary className="cursor-pointer px-5 py-3">
                    {t("payment.older")} · {formatNumber(payments.length - 3, locale)}
                  </summary>
                  <ul>{payments.slice(3).map(paymentRow)}</ul>
                </details>
              )}
            </>
          )}
        </Card>

        <Card
          id="contact"
          title={t("contact.title")}
          className="lg:col-span-4"
          bodyClassName="flex flex-col gap-4 p-5"
        >
          {owner && (
            <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-2 text-[14px]">
              <dt className="text-muted">{t("contact.owner")}</dt>
              <dd>
                <bdi>{owner.name}</bdi>
              </dd>
              <dt className="text-muted">{t("contact.email")}</dt>
              <dd>
                <bdi>{owner.email}</bdi>
              </dd>
              {clinic.contactPhone && (
                <>
                  <dt className="text-muted">{t("contact.phone")}</dt>
                  <dd>
                    <a
                      href={`https://wa.me/${clinic.contactPhone.replace("+", "")}`}
                      target="_blank"
                      rel="noopener noreferrer"
                      dir="ltr"
                      className="num text-brand hover:underline"
                    >
                      {formatPhone(clinic.contactPhone)}
                    </a>
                  </dd>
                </>
              )}
            </dl>
          )}
          <details>
            <summary className="cursor-pointer">{t("contact.phone")}</summary>
            <ContactForm clinicId={clinic.id} contactPhone={clinic.contactPhone} />
          </details>
        </Card>
        <Card id="usage" title={t("usage30.title")} className="lg:col-span-8" bodyClassName="p-5">
          <dl className="grid grid-cols-2 gap-x-6 gap-y-4 sm:grid-cols-3">
            {(
              [
                ["appointments", usage30.appointments],
                ["online", usage30.online],
                ["reminders", usage30.reminders],
                ["newPatients", usage30.newPatients],
                ["activeStaff", team.filter((m) => m.status === "active").length],
              ] as const
            ).map(([k, v]) => (
              <div key={k}>
                <dt className="text-[13px] text-muted">{t(`usage30.${k}`)}</dt>
                <dd className="num mt-1 text-[20px] font-semibold">{formatNumber(v, locale)}</dd>
              </div>
            ))}
            <div>
              <dt className="text-[13px] text-muted">{t("usage30.lastActivity")}</dt>
              <dd className="num mt-1 text-[15px]">
                {usage.lastActivity ? formatDate(usage.lastActivity, locale) : "—"}
              </dd>
            </div>
          </dl>
        </Card>
        <Card
          id="plan"
          title={t("planCard.title")}
          className="lg:col-span-8"
          bodyClassName="grid gap-6 p-5 md:grid-cols-2"
        >
          <PlanCard plan={clinic.plan} current />
          <PlanUsageList usage={planUsage} locale={locale} />
        </Card>
        <Card id="limits" title={t("limits.title")} className="lg:col-span-4">
          <details>
            <summary className="cursor-pointer py-2">{t("limits.edit")}</summary>
            <LimitsForm
              clinicId={clinic.id}
              plan={clinic.plan}
              extraPractitioners={clinic.extraPractitioners}
              extraBranches={clinic.extraBranches}
              storageLimitGb={clinic.storageLimitGb}
            />
          </details>
        </Card>
        <Card id="whatsapp" title={t("whatsapp.title")} className="lg:col-span-4" bodyClassName="p-5">
          {whatsapp.mode === "automatic" && (
            <p className="mb-4 text-[14px] text-amber-text">
              {whatsapp.connection?.provider === "mersal" ? t("whatsapp.needTemplates") : ""}
              {whatsapp.connection?.status === "error" ? t("whatsapp.error") : ""}
            </p>
          )}
          <WhatsAppControls
            clinicId={clinic.id}
            mode={whatsapp.mode}
            hasKey={whatsapp.connection !== null}
            keyHint={whatsapp.connection?.keyHint ?? null}
            provider={whatsapp.connection?.provider ?? null}
            fakeAllowed={fakeProviderAllowed}
          />
          <details className="mt-4 border-t border-line-soft pt-3">
            <summary className="cursor-pointer py-1 text-[14px] font-medium">
              {t("whatsapp.templates.title")}
            </summary>
            <p className="mt-2 text-[13px] text-muted">{t("whatsapp.templates.hint")}</p>
            {(["reminder", "followup"] as const).map((kind) => {
              const template = buildTemplate(kind);
              return (
                <div key={kind} className="mt-4 flex flex-col gap-2">
                  <p className="text-[14px] font-semibold">{t(`whatsapp.templates.${kind}`)}</p>
                  <div className="flex items-center justify-between gap-3">
                    <code dir="ltr" className="text-[13px] break-all">
                      {template.name}
                    </code>
                    <CopyButton
                      value={template.name}
                      label={t("whatsapp.templates.copyName", { name: template.name })}
                    />
                  </div>
                  <div className="flex items-center justify-between gap-3 rounded-button bg-surface-2 p-3">
                    <p dir="rtl" lang="ar" className="text-[14px]">
                      {template.body}
                    </p>
                    <CopyButton
                      value={template.body}
                      label={t("whatsapp.templates.copyText", { name: template.name })}
                    />
                  </div>
                  <p className="text-[13px] text-muted">{t(`whatsapp.templates.${kind}Examples`)}</p>
                </div>
              );
            })}
            <a
              href="https://admin.mersalapp.com/whatsapp-management/whatsapp-content-builder"
              target="_blank"
              rel="noopener noreferrer"
              className="mt-4 inline-block text-[14px] font-medium underline"
            >
              {t("whatsapp.templates.open")}
            </a>
          </details>
        </Card>
        <Card
          id="team"
          title={t("member.title")}
          count={formatNumber(team.length, locale)}
          className="lg:col-span-8"
        >
          <ul>
            {team.map((m) => (
              <li
                key={m.memberId}
                className="flex flex-col gap-2 border-b border-line-soft px-5 py-3 last:border-0"
              >
                <div className="flex flex-wrap items-baseline gap-x-3">
                  <span className="font-medium">{m.name}</span>
                  <span dir="ltr" className="text-[14px] text-muted">
                    {m.email}
                  </span>
                  <span className="text-[14px] text-muted">{t(`member.roles.${m.role}`)}</span>
                  <span className="text-[13px] text-muted">
                    {m.twoFactorEnabled ? t("member.twoFactorOn") : t("member.twoFactorOff")}
                  </span>
                </div>
                <details>
                  <summary className="cursor-pointer py-2">{t("member.recovery")}</summary>
                  <MemberActions clinicId={clinic.id} userId={m.userId} email={m.email} />
                </details>
              </li>
            ))}
          </ul>
        </Card>
        <Card id="texts" title={t("whatsapp.texts.title")} className="lg:col-span-12">
          <p className="border-b border-line-soft px-5 py-3 text-[14px] text-muted">
            {t("whatsapp.texts.hint")}
          </p>
          {texts.map(({ field, saved, defaultText }) => (
            <details key={field} className="border-b border-line-soft last:border-b-0">
              <summary className="min-h-12 cursor-pointer px-5 py-3 font-medium">
                {tt(`fields.${field}`)}
              </summary>
              <div className="px-5 pb-5">
                <ReminderTextForm
                  clinicId={clinic.id}
                  field={field}
                  label={tt(`fields.${field}`)}
                  initial={saved ?? ""}
                  defaultText={defaultText}
                  sample={sample}
                />
              </div>
            </details>
          ))}
        </Card>
      </div>
    </Page>
  );
}
