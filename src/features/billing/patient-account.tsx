import { getTranslations } from "next-intl/server";
import { Link } from "@/i18n/navigation";
import type { Locale } from "@/i18n/routing";
import { formatDate, formatFileNo, formatMoney, formatNumber, formatTime } from "@/lib/format";
import { DeleteReceiptButton } from "./delete-receipt-button";
import type { PatientAccount } from "./service";

/**
 * A patient's money at a glance (docs/DESIGN.md › PatientAccount): billed, discounts, paid and still owed; then what is
 * still owed and for which visit; then every payment with its day, amount, method, what it paid for and who took it.
 * Used in the patient panel (reception) and as the record's «الحساب» tab (owner, accountant).
 */
export async function PatientAccountView({ account, locale }: { account: PatientAccount; locale: Locale }) {
  const t = await getTranslations("Account");
  const tb = await getTranslations("Billing");
  const m = (n: number) => formatMoney(n, locale);
  const tiles = [
    ["billed", account.billedFils],
    ["discounts", account.discountFils],
    ["paid", account.paidFils],
    ["owed", account.owedFils],
  ] as const;

  return (
    <div className="@container flex flex-col gap-5">
      <details>
        <summary className="cursor-pointer py-2">
          {t("tiles.owed")} · <strong className="num">{m(account.owedFils)}</strong> · {t("lifetime")}
        </summary>
        <dl className="grid grid-cols-2 overflow-hidden rounded-card border border-line @lg:grid-cols-4 [&>div]:border-line-soft">
          {tiles.map(([k, v], i) => (
            <div
              key={k}
              className={`px-4 py-3 ${i % 2 ? "border-s" : ""} ${i > 1 ? "@max-lg:border-t" : ""} ${i > 0 ? "@lg:border-s" : ""} ${k === "owed" && v > 0 ? "bg-amber-bg" : ""}`}
            >
              <dt className="text-[13px] text-muted">{t(`tiles.${k}`)}</dt>
              <dd
                className={`num mt-0.5 whitespace-nowrap text-[18px] font-semibold ${k === "owed" && v > 0 ? "text-amber-text" : ""}`}
              >
                {m(v)}
              </dd>
            </div>
          ))}
        </dl>
      </details>

      <section aria-labelledby="account-owing">
        <h3 id="account-owing" className="text-[15px] font-semibold">
          {t("owingTitle")}
        </h3>
        {account.owing.length === 0 ? (
          <p className="mt-1.5 text-[14px] text-muted">{t("owingEmpty")}</p>
        ) : (
          <ul className="mt-2 flex flex-col gap-2">
            {account.owing.map((inv) => (
              <li key={inv.id}>
                <details className="group rounded-card border border-amber-line">
                  <summary className="flex cursor-pointer list-none flex-wrap items-baseline justify-between gap-2 px-3 py-2 text-[14px] hover:bg-surface-2">
                    <span className="text-muted">
                      {t("invoice")} <span className="num">{formatFileNo(inv.number, locale)}</span> ·{" "}
                      <span className="num">{formatDate(inv.issuedAt, locale)}</span>
                    </span>
                    <span className="flex items-baseline gap-2">
                      <span className="num font-semibold text-amber-text">{m(inv.outstandingFils)}</span>
                      <Chevron />
                    </span>
                  </summary>
                  <ul className="divide-y divide-line-soft border-t border-line-soft text-[14px]">
                    {inv.items.map((it, k) => (
                      <li key={k} className="flex items-baseline gap-3 px-3 py-1.5">
                        <span className="num w-20 shrink-0 text-muted">{formatDate(it.date, locale)}</span>
                        <span className="min-w-0 flex-1 truncate">{it.description}</span>
                        <span className="num shrink-0 text-end">
                          {m(it.leftFils)}
                          {it.leftFils < it.amountFils && (
                            <span className="block text-[12px] text-muted">
                              {t("ofPrice", { amount: m(it.amountFils) })}
                            </span>
                          )}
                        </span>
                      </li>
                    ))}
                  </ul>
                </details>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section aria-labelledby="account-paid">
        <h3 id="account-paid" className="text-[15px] font-semibold">
          {t("paidTitle")}
        </h3>
        {account.collections.length === 0 ? (
          <p className="mt-1.5 text-[14px] text-muted">{t("paidEmpty")}</p>
        ) : (
          <ul className="mt-2 divide-y divide-line-soft rounded-card border border-line">
            {account.collections.map((c) => (
              <li key={c.receiptId}>
                <details className="group">
                  <summary className="flex cursor-pointer list-none flex-wrap items-baseline gap-x-3 px-3 py-2.5 text-[14px] hover:bg-surface-2">
                    <span className="num text-muted">
                      {formatDate(c.receivedAt, locale)} · {formatTime(c.receivedAt, locale)}
                    </span>
                    <span className="rounded-chip bg-surface-2 px-2 py-0.5 text-[12px] text-muted">
                      {tb(`methods.${c.method === "bank" ? "card" : c.method}`)}
                    </span>
                    {c.amountFils < 0 && <span className="font-medium text-red-text-2">{t("refund")}</span>}
                    <span className="num ms-auto flex items-baseline gap-2 text-[16px] font-semibold">
                      {m(c.amountFils)}
                      <Chevron />
                    </span>
                  </summary>
                  <div className="flex flex-col gap-1 px-3 pb-3 text-[14px]">
                    <p>{t("for", { items: c.forItems.join("، ") })}</p>
                    <div className="flex flex-wrap items-baseline gap-x-3 text-[13px] text-muted">
                      <span>{t("by", { name: c.receivedByName })}</span>
                      {c.amountFils > 0 && (
                        <Link
                          href={`/receipts/${c.receiptId}`}
                          className="font-medium text-brand hover:underline"
                        >
                          {t("receipt")}
                        </Link>
                      )}
                      {account.canDelete && c.amountFils > 0 && (
                        <DeleteReceiptButton
                          paymentId={c.receiptId}
                          canDeleteWithBill={c.canDeleteWithBill}
                        />
                      )}
                    </div>
                  </div>
                </details>
              </li>
            ))}
          </ul>
        )}
        {account.voidedCount > 0 && (
          <p className="mt-2 text-[13px] text-muted">
            {t("voided", { count: account.voidedCount, shown: formatNumber(account.voidedCount, locale) })}
          </p>
        )}
      </section>
    </div>
  );
}

function Chevron() {
  return (
    <span aria-hidden className="text-muted transition-transform group-open:rotate-180">
      ⌄
    </span>
  );
}
