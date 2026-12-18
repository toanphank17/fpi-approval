/**
 * Mirror of the database routing rules, used ONLY for previewing a route in the form and for unit tests.
 * The authoritative route is always computed by the database (app.resolve_route) at submission.
 */
export type Classification = "steel" | "carton" | "subcontract_sewing" | "other";
export type Route = "S" | "A" | "B";
export const SPECIAL_CLASSIFICATIONS: Classification[] = ["steel", "carton", "subcontract_sewing"];
export const ROUTINE_THRESHOLD_VND = BigInt(50_000_000);

export function previewRoute(classification: Classification, totalPayableVnd: bigint): Route {
  if (SPECIAL_CLASSIFICATIONS.includes(classification)) return "S";
  return totalPayableVnd >= ROUTINE_THRESHOLD_VND ? "B" : "A";
}

export function requiredQuotationCount(totalPayableVnd: bigint): number {
  return totalPayableVnd >= ROUTINE_THRESHOLD_VND ? 3 : 2;
}
