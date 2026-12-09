// The dashboard, KPIs and report share one scoped query and physical calculation.
// Keeping a second loader here caused the chart and cards to disagree.
export { default } from "./model-dashboard";
