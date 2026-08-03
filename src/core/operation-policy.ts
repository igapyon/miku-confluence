import type { OperationPolicy } from "./types.js";

export const operationPolicies: Readonly<Record<string, OperationPolicy>> = {
  "api.v2.getAttachmentById": {
    coverage: "implemented",
    mutationClass: "read",
    requiredPermission: "READ",
    requiresConfirmation: false,
    safeResponseHeaders: ["link", "retry-after", "x-request-id", "atl-traceid"],
    supportsDryRun: true,
  },
  "api.v2.getChildPages": {
    coverage: "excluded",
    exclusionReason: "The Confluence OpenAPI marks GET /pages/{id}/children as deprecated; use getPageDirectChildren.",
    mutationClass: "read",
    requiredPermission: "READ",
    requiresConfirmation: false,
    safeResponseHeaders: ["link", "retry-after", "x-request-id", "atl-traceid"],
    supportsDryRun: false,
  },
  "api.v2.getPageAttachments": {
    coverage: "implemented",
    mutationClass: "read",
    requiredPermission: "READ",
    requiresConfirmation: false,
    safeResponseHeaders: ["link", "retry-after", "x-request-id", "atl-traceid"],
    supportsDryRun: true,
  },
  "api.v2.getPageById": {
    coverage: "implemented",
    mutationClass: "read",
    requiredPermission: "READ",
    requiresConfirmation: false,
    safeResponseHeaders: ["link", "retry-after", "x-request-id", "atl-traceid"],
    supportsDryRun: true,
  },
  "api.v2.getPageDirectChildren": {
    coverage: "implemented",
    mutationClass: "read",
    requiredPermission: "READ",
    requiresConfirmation: false,
    safeResponseHeaders: ["link", "retry-after", "x-request-id", "atl-traceid"],
    supportsDryRun: true,
  },
  "page.export-subtree": {
    coverage: "implemented",
    mutationClass: "read",
    requiredPermission: "READ",
    requiresConfirmation: false,
    safeResponseHeaders: [],
    supportsDryRun: true,
  },
};
