type TeamTask = { planned_start: string; planned_finish: string; team_count: number | string | null };
const format = new Intl.NumberFormat("pt-BR", { maximumFractionDigits: 4 });
export const formatTeams = (count: number) => format.format(count);

// team_count tem quatro casas no banco. Some unidades inteiras para que frações
// de equipe não criem diferenças artificiais entre dias com o mesmo efetivo.
const precision = 10_000;
const dayMs = 86_400_000;
export function teamPeaks(tasks: TeamTask[], weeks: Date[] = []) {
  const changes = new Map<number, number>();
  for (const task of tasks) {
    const first = Date.parse(task.planned_start.slice(0, 10)) / dayMs;
    const after = Date.parse(task.planned_finish.slice(0, 10)) / dayMs + 1;
    const units = Math.round((Number(task.team_count) || 1) * precision);
    changes.set(first, (changes.get(first) ?? 0) + units);
    changes.set(after, (changes.get(after) ?? 0) - units);
  }
  const events = [...changes].sort(([a], [b]) => a - b);
  let current = 0, peak = 0, index = 0;
  const advance = () => {
    current += events[index++][1];
    peak = Math.max(peak, current);
  };
  const weekly = weeks.map(week => {
    const start = Math.floor(week.getTime() / dayMs);
    while (index < events.length && events[index][0] <= start) advance();
    let high = current;
    while (index < events.length && events[index][0] < start + 7) {
      advance();
      high = Math.max(high, current);
    }
    return high / precision;
  });
  while (index < events.length) advance();
  return { peak: peak / precision, weekly };
}
