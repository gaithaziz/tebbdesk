import { getTranslations } from "next-intl/server";
import { ScrollRow } from "@/components/ui/scroll-row";
import { Link } from "@/i18n/navigation";
import { FINANCE_TABS, type FinanceTab } from "./tabs";

/** The finance sections in one row, always in sight. Patient balances sit second: they are what people come for. */
export async function FinanceTabs({ current, query }: { current: FinanceTab | "balances"; query: string }) {
  const t = await getTranslations("Finance");
  const [first, ...rest] = FINANCE_TABS;
  const with_ = (path: string, tab?: string) => {
    const qs = [query, tab && `tab=${tab}`].filter(Boolean).join("&");
    return qs ? `${path}?${qs}` : path;
  };
  const items = [
    { key: first, href: with_("/finance"), label: t(`tabs.${first}`) },
    { key: "balances", href: with_("/finance/debts"), label: t("debtsList") },
    ...rest.map((k) => ({ key: k, href: with_("/finance", k), label: t(`tabs.${k}`) })),
  ];
  return (
    <ScrollRow
      label={t("tabs.tabsLabel")}
      current={current}
      className="mb-6 gap-1 border-b border-line max-sm:-mx-4 max-sm:px-4"
    >
      {items.map(({ key, href, label }) => (
        <Link
          key={key}
          href={href}
          aria-current={current === key ? "page" : undefined}
          className={`inline-flex min-h-11 shrink-0 items-center border-b-2 px-3 text-[15px] whitespace-nowrap lg:px-4 ${current === key ? "border-brand font-medium text-ink" : "border-transparent text-muted hover:text-ink"}`}
        >
          {label}
        </Link>
      ))}
    </ScrollRow>
  );
}
