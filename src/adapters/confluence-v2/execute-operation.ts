import type { ConfluenceAccessContext } from "./access-context.js";
import { executePreparedApiRequest } from "./http-client.js";
import type { HttpExecutionDependencies } from "./http-client.js";
import { prepareApiRequest } from "./request-builder.js";
import type { ApiExecutionEnvelope, ApiOperationMetadata, OperationPolicy } from "../../core/types.js";

export async function executeApiOperation(
  context: ConfluenceAccessContext,
  operation: ApiOperationMetadata,
  policy: OperationPolicy,
  input: unknown,
  dependencies: HttpExecutionDependencies,
): Promise<ApiExecutionEnvelope> {
  if (!context.allowedPermissions.has(policy.requiredPermission)) {
    return {
      schemaVersion: 1,
      operation: operation.operationName,
      kind: "api",
      success: false,
      api: {
        version: "v2",
        operationId: operation.operationId,
        method: operation.method,
        pathTemplate: operation.pathTemplate,
      },
      diagnostics: [{
        severity: "error",
        code: "PERMISSION_REQUIRED",
        message: "The configured local permission set does not allow this operation.",
        operation: operation.operationName,
      }],
    };
  }
  const prepared = prepareApiRequest(context, operation, input);
  if (prepared.ok === false) {
    return {
      schemaVersion: 1,
      operation: operation.operationName,
      kind: "api",
      success: false,
      api: {
        version: "v2",
        operationId: operation.operationId,
        method: operation.method,
        pathTemplate: operation.pathTemplate,
      },
      diagnostics: prepared.diagnostics,
    };
  }
  return executePreparedApiRequest(context, prepared.value, policy, dependencies);
}
