export function documentCoverage(
  documents: Array<{
    items: Array<{ serviceId: string | null; amount: number }>;
    payableIds: string[];
  }>,
  financialRows: Array<{
    payableId: string;
    serviceId: string | null;
    principal: number;
  }>,
): Map<string | null, number>;
