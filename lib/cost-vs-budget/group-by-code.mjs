const normalizeSegment = (value) => value.replace(/^0+(?=\d)/, "");

/** Keep an explicit budget group; otherwise use the service's main numeric code. */
export function resolveCostGroup(code, groupId, groups) {
  const assigned = groups.find((group) => group.id === groupId);
  if (assigned) return assigned;
  const value = String(code ?? "").trim();
  if (!/^\d+(?:\.\d+)+$/.test(value)) return null;
  const root = normalizeSegment(value.split(".")[0]);
  const matches = groups.filter((group) => {
    const groupCode = group.code.trim();
    return /^\d+$/.test(groupCode) && normalizeSegment(groupCode) === root;
  });
  return matches.length === 1 ? matches[0] : null;
}
