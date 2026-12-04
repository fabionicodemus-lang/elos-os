import type { ReportSpec } from '../spec.mjs';
/* eslint-disable @typescript-eslint/no-explicit-any */
export function buildAssistanceSpec(input: { scopeLabel: string; today: string; summary: any; tickets: any[]; filtersLabel: string }): ReportSpec;
export function buildInspectionsSpec(input: { scopeLabel: string; today: string; summary: any; inspections: any[]; filtersLabel: string }): ReportSpec;
export function buildWarrantiesSpec(input: { scopeLabel: string; today: string; summary: any; assets: any[]; maintenance: any[]; pendingClaims: any[]; filtersLabel: string }): ReportSpec;
