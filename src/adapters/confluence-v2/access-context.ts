import { parsePermissionSet } from "../../core/permissions.js";
import type { Diagnostic, Permission } from "../../core/types.js";
import { createBasicAuthorization } from "./auth.js";

export interface ConfluenceEnvironment {
  readonly MIKU_CONFLUENCE_ALLOWED_PERMISSIONS?: string;
  readonly MIKU_CONFLUENCE_API_TOKEN?: string;
  readonly MIKU_CONFLUENCE_BASE_URL?: string;
  readonly MIKU_CONFLUENCE_EMAIL?: string;
}

export interface ConfluenceAccessContext {
  readonly allowedPermissions: ReadonlySet<Permission>;
  readonly apiBaseUrl: URL;
  readonly authorization: string;
}

export interface AccessContextFailure {
  readonly diagnostic: Diagnostic;
  readonly ok: false;
}

export interface AccessContextSuccess {
  readonly ok: true;
  readonly value: ConfluenceAccessContext;
}

export type AccessContextResult = AccessContextFailure | AccessContextSuccess;

export function parseConfiguredPermissions(environment: ConfluenceEnvironment) {
  return parsePermissionSet(environment.MIKU_CONFLUENCE_ALLOWED_PERMISSIONS, "MIKU_CONFLUENCE_ALLOWED_PERMISSIONS");
}

export function createConfluenceAccessContext(environment: ConfluenceEnvironment): AccessContextResult {
  const baseUrl = parseBaseUrl(environment.MIKU_CONFLUENCE_BASE_URL);
  if (baseUrl.ok === false) return baseUrl;

  const email = requiredSecret(environment.MIKU_CONFLUENCE_EMAIL, "MIKU_CONFLUENCE_EMAIL");
  if (email.ok === false) return email;
  const token = requiredSecret(environment.MIKU_CONFLUENCE_API_TOKEN, "MIKU_CONFLUENCE_API_TOKEN");
  if (token.ok === false) return token;

  const permissions = parseConfiguredPermissions(environment);
  if (permissions.ok === false) return permissions;

  return {
    ok: true,
    value: {
      apiBaseUrl: new URL("/wiki/api/v2", baseUrl.value),
      authorization: createBasicAuthorization(email.value, token.value),
      allowedPermissions: permissions.value,
    },
  };
}

interface StringResultFailure {
  readonly diagnostic: Diagnostic;
  readonly ok: false;
}

interface StringResultSuccess {
  readonly ok: true;
  readonly value: string;
}

type StringResult = StringResultFailure | StringResultSuccess;

function parseBaseUrl(value: string | undefined): StringResult {
  if (value === undefined || value.length === 0) return missingConfiguration("MIKU_CONFLUENCE_BASE_URL");
  let parsed: URL;
  try {
    parsed = new URL(value);
  } catch {
    return invalidBaseUrl();
  }
  if (
    parsed.protocol !== "https:"
    || parsed.hostname.length === 0
    || parsed.username.length > 0
    || parsed.password.length > 0
    || parsed.search.length > 0
    || parsed.hash.length > 0
    || (parsed.pathname !== "" && parsed.pathname !== "/")
  ) {
    return invalidBaseUrl();
  }
  return { ok: true, value: parsed.origin };
}

function requiredSecret(value: string | undefined, name: string): StringResult {
  if (value === undefined || value.length === 0) return missingConfiguration(name);
  if (/[\r\n]/u.test(value)) {
    return {
      ok: false,
      diagnostic: {
        severity: "error",
        code: "CONFIGURATION_ERROR",
        message: `${name} must not contain a line break.`,
      },
    };
  }
  return { ok: true, value };
}

function missingConfiguration(name: string): StringResultFailure {
  return {
    ok: false,
    diagnostic: {
      severity: "error",
      code: "CONFIGURATION_ERROR",
      message: `${name} is required for Confluence API calls.`,
    },
  };
}

function invalidBaseUrl(): StringResultFailure {
  return {
    ok: false,
    diagnostic: {
      severity: "error",
      code: "CONFIGURATION_ERROR",
      message: "MIKU_CONFLUENCE_BASE_URL must be an HTTPS origin without credentials, path, query, or fragment.",
    },
  };
}
