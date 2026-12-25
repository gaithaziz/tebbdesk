export const FINANCE_TABS = ["overview", "expenses", "debts", "discounts", "reports", "shares"] as const;
export type FinanceTab = (typeof FINANCE_TABS)[number];
