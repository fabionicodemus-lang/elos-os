import type { ReportSpec } from '../spec.mjs';
import type { ModelResult } from '../../commercial/feasibility-model.mjs';
export function buildFeasibilityModelSpec(input: { result: ModelResult; status?: string; today: string }): ReportSpec;
