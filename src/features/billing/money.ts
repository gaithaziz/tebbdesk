/**
 * Pure money rules. Everything is integer fils (1 JD = 1000 fils); no floats leave this file.
 */

/** Percentage of an amount, rounded half up to a whole fils: 15% of 35 000 = 5 250. */
export function discountFor(amountFils: number, percent: number): number {
  if (!Number.isInteger(amountFils) || amountFils < 0)
    throw new RangeError("amount must be a non-negative integer");
  if (!Number.isInteger(percent) || percent < 0 || percent > 100)
    throw new RangeError("percent must be an integer 0–100");
  return Math.floor((amountFils * percent + 50) / 100);
}

export const invoiceTotal = (subtotalFils: number, discountFils: number) => subtotalFils - discountFils;
export const outstanding = (totalFils: number, paidFils: number) => totalFils - paidFils;

/** Cash handed back: received − amount, never negative. */
export function changeDue(receivedFils: number, amountFils: number): number {
  return Math.max(0, receivedFils - amountFils);
}

export type Allocation = { id: string; amountFils: number };

/**
 * Spreads a payment over invoices in the order given (oldest first). Returns null when the
 * amount is not positive or exceeds what is owed.
 */
export function allocate(
  owed: { id: string; outstandingFils: number }[],
  amountFils: number,
): Allocation[] | null {
  const totalOwed = owed.reduce((s, o) => s + o.outstandingFils, 0);
  if (!Number.isInteger(amountFils) || amountFils <= 0 || amountFils > totalOwed) return null;
  let left = amountFils;
  const out: Allocation[] = [];
  for (const o of owed) {
    if (left === 0) break;
    const take = Math.min(left, o.outstandingFils);
    if (take > 0) out.push({ id: o.id, amountFils: take });
    left -= take;
  }
  return out;
}

export function statusAfterPayment(
  totalFils: number,
  paidFils: number,
): "paid" | "partially_paid" | "issued" {
  if (paidFils >= totalFils) return "paid";
  return paidFils > 0 ? "partially_paid" : "issued";
}

/** The latest visit's lines on an invoice (see visitShare). */
export function visitLines<T extends { appointmentId: string | null }>(items: T[]): T[] {
  // Lines with a negative price are what was taken back when a bundle ended: never part of a visit.
  const charged = items.filter((i) => ((i as { unitPriceFils?: number }).unitPriceFils ?? 0) >= 0);
  const last = charged.at(-1);
  if (!last) return [];
  return last.appointmentId ? charged.filter((i) => i.appointmentId === last.appointmentId) : [last];
}

/**
 * Deleting a receipt together with its bill (docs/DOMAIN.md › Deleting a receipt) is safe only when the receipt is the
 * only money on every live bill it paid: otherwise the bill's other receipts would be left paying nothing. A bill that
 * is already void has nothing to void again.
 */
export function receiptIsOnlyMoney(
  bills: { status: string; paidFils: number; receiptFils: number }[],
): boolean {
  return bills.every((b) => b.status === "void" || b.paidFils === b.receiptFils);
}
