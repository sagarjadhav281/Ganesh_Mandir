// Monetary donations: INR 1.00 through INR 10,000,000.00, at most two decimal places.
// Convert decimal text to integer paise before comparisons or allocation arithmetic.
export function toPaise(value: unknown, minimumRupees = 1): number | null {
  if (typeof value !== 'string' && typeof value !== 'number') return null;
  const text = String(value).trim();
  if (!/^[0-9]+(?:\.[0-9]{1,2})?$/.test(text)) return null;
  const [whole, fraction = ''] = text.split('.');
  const paise = Number(whole) * 100 + Number(fraction.padEnd(2, '0'));
  return Number.isSafeInteger(paise) && paise >= minimumRupees * 100 && paise <= 1_000_000_000 ? paise : null;
}

export function validAllocations(amount: unknown, allocations: unknown[]): boolean {
  const expected = toPaise(amount);
  const parts = allocations.map((value) => toPaise(value, 0));
  return expected !== null && parts.every((part) => part !== null) &&
    parts.reduce<number>((sum, part) => sum + (part ?? 0), 0) === expected;
}
