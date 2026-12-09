/**
 * Group locations of the same scheduled service without collapsing distinct
 * services into their shared budget parent. Keep every stage, including 0%.
 * @template {{id: string, service_id: string|null, code: string, name: string, sort_order: number, record_status: string}} T
 * @param {T[]} activities
 * @param {{id: string, code: string, description: string}[]} services
 * @returns {{key: string, label: string, activities: T[]}[]}
 */
export function groupDashboardStages(activities, services) {
  const serviceMap = new Map(services.map(service => [service.id, service]));
  const grouped = new Map();
  const ordered = activities.filter(activity => activity.record_status === 'active')
    .sort((a, b) => a.sort_order - b.sort_order || a.code.localeCompare(b.code, 'pt-BR', { numeric: true }) || a.id.localeCompare(b.id));
  for (const activity of ordered) {
    const service = serviceMap.get(activity.service_id);
    const key = activity.service_id ? `service:${activity.service_id}` : `activity:${activity.id}`;
    if (!grouped.has(key)) {
      const code = service?.code || activity.code;
      const name = service?.description || activity.name;
      grouped.set(key, { key, label: [code, name].filter(Boolean).join(' · '), activities: [] });
    }
    grouped.get(key).activities.push(activity);
  }
  return [...grouped.values()];
}
