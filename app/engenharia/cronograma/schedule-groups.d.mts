import type { ScheduleWorkbenchActivity as Task } from "./schedule-workbench";
export type Level = "stage" | "front" | "service";
export type Bar = Task & {
  members: Task[]; series: string | null; color: string; tag: string; label: string; done: number; level: Level;
};
export function frontOf(a: Task): {key: string; tag: string; label: string; stage: string; color: string};
export function frontKey(a: Task): string;
export function groupBars(tasks: Task[], level: Level): Bar[];

export function packageVisual(name: string): { tag: string; stage: string; color: string };
