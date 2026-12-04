import type { ReportSpec } from '../spec.mjs';
/* eslint-disable @typescript-eslint/no-explicit-any */
export function buildDailyLogSpec(input: { scopeLabel: string; today: string; log: any; weather: any[]; workforce: any[]; services: any[]; occurrences: any[]; photos: { file_name: string; caption: string | null; signed_url: string | null }[] }): ReportSpec;
export function buildDailyLogMonthSpec(input: { scopeLabel: string; today: string; month: string; logs: any[]; weatherMap: Map<string, any[]>; workforceMap: Map<string, any[]>; servicesMap: Map<string, any[]>; occurrencesMap: Map<string, any[]>; photosMap: Map<string, any[]> }): ReportSpec;
