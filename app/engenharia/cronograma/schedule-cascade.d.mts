export type CalendarException = { exception_date: string; exception_type: "working" | "non_working"; name: string };

export type CascadeActivity = {
  code?: string;
  location_id?: string | null;
  id: string;
  planned_start: string;
  planned_finish: string;
  duration_days: number;
};

export type CascadeDependency = {
  predecessor_id: string;
  successor_id: string;
  relation_type: "FS" | "SS" | "FF" | "SF";
  lag_days: number;
};

export type CascadeResultActivity = {
  id: string;
  plannedStart: string;
  plannedFinish: string;
  durationDays: number;
};

export type CascadeResult = {
  activities: CascadeResultActivity[];
  changed: string[];
};

export function finishFromStart(start: string | Date, duration: number, saturday: boolean, exceptions?: CalendarException[]): Date;
export function workdayCount(start: string, finish: string, saturday: boolean, exceptions?: CalendarException[]): number;

export function rescheduleFromMove(input: {
  activities: CascadeActivity[];
  dependencies?: CascadeDependency[];
  movedId: string;
  memberIds?: string[];
  newStart: string;
  newDuration?: number;
  exceptions?: CalendarException[];
  workOnSaturday?: boolean;
  cascade?: boolean;
}): CascadeResult;
