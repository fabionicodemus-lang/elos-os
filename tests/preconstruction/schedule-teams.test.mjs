import { test } from "node:test";
import assert from "node:assert/strict";
import { formatTeams, teamPeaks } from "../../app/engenharia/cronograma/schedule-teams.ts";

const weeks = [4, 11, 18].map(day => new Date(Date.UTC(2027, 0, day, 12)));
const task = (from, to, teams) => ({
  planned_start: "2027-01-" + String(from).padStart(2, "0"),
  planned_finish: "2027-01-" + String(to).padStart(2, "0"),
  team_count: teams,
});

test("pico simultâneo da semana não soma picos de dias diferentes", () => {
  const tasks = [task(4, 5, 2), task(6, 7, 3), task(7, 10, 1)];
  assert.deepEqual(teamPeaks(tasks, weeks), { peak: 4, weekly: [4, 0, 0] });
  assert.equal(teamPeaks(tasks).peak, 4);
});

test("mantém a precisão do cadastro e mostra frações em português", () => {
  const tasks = [...Array(290).fill(task(5, 11, "0.1000")), task(17, 18, 1.0625)];
  const result = teamPeaks(tasks, weeks);
  assert.deepEqual(result.weekly, [29, 29, 1.0625]);
  assert.equal(formatTeams(result.peak), "29");
  assert.equal(formatTeams(result.weekly[2]), "1,0625");
  assert.equal(teamPeaks([]).peak, 0);
});
