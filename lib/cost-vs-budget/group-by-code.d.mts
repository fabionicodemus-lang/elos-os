export function resolveCostGroup<T extends { id: string; code: string }>(
  code: string | null | undefined,
  groupId: string | null | undefined,
  groups: T[],
): T | null;
