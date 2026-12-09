export function allocateTitleValues(
  payable: {
    amount: number;
    adjusted_amount?: number | null;
    paid_amount?: number | null;
    status: string;
  },
  allocations: Array<{ allocation_amount: number }>,
): {
  rows: Array<{ principal: number; paid: number; open: number }>;
  unallocated: number;
};
