import { titleFinancialValues } from "../finance/title-balances.mjs";
import { allocateByWeight } from "./native-allocation.mjs";

// Use original principal for allocation ratios, but the ledger for money paid/open.
export function allocateTitleValues(payable, allocations) {
  const values = titleFinancialValues(payable);
  const original = Math.max(0, values.original);
  const amounts = allocations.map((a) =>
    Math.max(0, Number(a.allocation_amount) || 0),
  );
  const allocated = amounts.reduce((a, b) => a + b, 0);
  if (!original || allocated > original + 0.02)
    return {
      rows: allocations.map(() => ({ principal: 0, paid: 0, open: 0 })),
      unallocated: values.paid + values.remaining,
    };
  const weights = [...amounts, Math.max(0, original - allocated)].map(
    (current_amount) => ({ current_amount }),
  );
  const paid = allocateByWeight(values.paid, weights),
    open = allocateByWeight(values.remaining, weights);
  return {
    rows: amounts.map((principal, i) => ({
      principal,
      paid: paid[i],
      open: open[i],
    })),
    unallocated: paid.at(-1) + open.at(-1),
  };
}
