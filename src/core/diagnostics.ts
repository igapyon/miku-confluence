import type { Diagnostic } from "./types.js";

export function operationNotImplementedDiagnostic(operation: string): Diagnostic {
  return {
    severity: "error",
    code: "OPERATION_NOT_IMPLEMENTED",
    message: "The operation is not implemented in this release.",
    operation,
  };
}
