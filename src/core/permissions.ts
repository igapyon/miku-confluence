import type { Diagnostic, Permission } from "./types.js";

const permissionValues = ["READ", "CREATE", "UPDATE", "DELETE"] as const satisfies readonly Permission[];

export interface PermissionParseFailure {
  readonly diagnostic: Diagnostic;
  readonly ok: false;
}

export interface PermissionParseSuccess {
  readonly ok: true;
  readonly value: ReadonlySet<Permission>;
}

export type PermissionParseResult = PermissionParseFailure | PermissionParseSuccess;

export function parsePermissionSet(raw: string | undefined, source: string): PermissionParseResult {
  if (raw === undefined) return { ok: true, value: new Set<Permission>(["READ"]) };
  const values = raw.split(",").map((value) => value.trim().toUpperCase());
  if (values.length === 0 || values.some((value) => value.length === 0)) {
    return invalidPermissionSet(source);
  }

  const allowed = new Set<Permission>();
  for (const value of values) {
    if (!permissionValues.includes(value as Permission)) return invalidPermissionSet(source);
    allowed.add(value as Permission);
  }
  return { ok: true, value: allowed };
}

export function allowsPermission(environmentPermissions: ReadonlySet<Permission>, callPermissions: ReadonlySet<Permission>, required: Permission): boolean {
  return environmentPermissions.has(required) && callPermissions.has(required);
}

function invalidPermissionSet(source: string): PermissionParseFailure {
  return {
    ok: false,
    diagnostic: {
      severity: "error",
      code: "CONFIGURATION_ERROR",
      message: `${source} must be a non-empty comma-separated set of READ, CREATE, UPDATE, and DELETE.`,
    },
  };
}
