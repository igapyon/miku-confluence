import { describe, expect, it } from "vitest";
import { createConfluenceAccessContext } from "../../../src/adapters/confluence-v2/access-context.js";
import { redactSensitiveText } from "../../../src/adapters/confluence-v2/redaction.js";
import { allowsPermission, parsePermissionSet } from "../../../src/core/permissions.js";

const validEnvironment = {
  MIKU_CONFLUENCE_BASE_URL: "https://example.atlassian.net",
  MIKU_CONFLUENCE_EMAIL: "canary.user@example.test",
  MIKU_CONFLUENCE_API_TOKEN: "canary-api-token-value",
  MIKU_CONFLUENCE_ALLOWED_PERMISSIONS: "read, CREATE",
};

describe("Confluence access context", () => {
  it("normalizes an HTTPS origin, Basic authorization, and permission set", () => {
    const result = createConfluenceAccessContext(validEnvironment);

    expect(result.ok).toBe(true);
    if (result.ok === false) return;
    expect(result.value.apiBaseUrl.toString()).toBe("https://example.atlassian.net/wiki/api/v2");
    expect(result.value.allowedPermissions).toEqual(new Set(["READ", "CREATE"]));
    expect(result.value.authorization).toMatch(/^Basic /u);
  });

  it("rejects unsafe or incomplete API configuration without echoing secrets", () => {
    const unsafe = createConfluenceAccessContext({
      ...validEnvironment,
      MIKU_CONFLUENCE_BASE_URL: "http://canary.user@example.test/path?token=canary-api-token-value",
    });
    const missingToken = createConfluenceAccessContext({
      MIKU_CONFLUENCE_BASE_URL: validEnvironment.MIKU_CONFLUENCE_BASE_URL,
      MIKU_CONFLUENCE_EMAIL: validEnvironment.MIKU_CONFLUENCE_EMAIL,
    });

    expect(unsafe.ok).toBe(false);
    expect(missingToken.ok).toBe(false);
    const unsafeText = JSON.stringify(unsafe);
    expect(unsafeText).not.toContain(validEnvironment.MIKU_CONFLUENCE_EMAIL);
    expect(unsafeText).not.toContain(validEnvironment.MIKU_CONFLUENCE_API_TOKEN);
    expect(JSON.stringify(missingToken)).not.toContain(validEnvironment.MIKU_CONFLUENCE_EMAIL);
  });

  it("normalizes permissions and requires both permission boundaries", () => {
    const defaultPermissions = parsePermissionSet(undefined, "test");
    const callPermissions = parsePermissionSet(" READ , update, READ ", "test");
    const invalidPermissions = parsePermissionSet("read,,update", "test");

    expect(defaultPermissions.ok).toBe(true);
    expect(callPermissions.ok).toBe(true);
    expect(invalidPermissions.ok).toBe(false);
    if (defaultPermissions.ok === false || callPermissions.ok === false) return;
    expect(allowsPermission(new Set(["READ", "UPDATE"]), callPermissions.value, "UPDATE")).toBe(true);
    expect(allowsPermission(defaultPermissions.value, callPermissions.value, "UPDATE")).toBe(false);
  });

  it("redacts direct and derived credential values", () => {
    const context = createConfluenceAccessContext(validEnvironment);
    expect(context.ok).toBe(true);
    if (context.ok === false) return;

    const unsafeText = `email=${validEnvironment.MIKU_CONFLUENCE_EMAIL} token=${validEnvironment.MIKU_CONFLUENCE_API_TOKEN} authorization=${context.value.authorization}`;
    const redacted = redactSensitiveText(unsafeText, [
      validEnvironment.MIKU_CONFLUENCE_EMAIL,
      validEnvironment.MIKU_CONFLUENCE_API_TOKEN,
      context.value.authorization,
    ]);

    expect(redacted).not.toContain(validEnvironment.MIKU_CONFLUENCE_EMAIL);
    expect(redacted).not.toContain(validEnvironment.MIKU_CONFLUENCE_API_TOKEN);
    expect(redacted).not.toContain(context.value.authorization);
  });
});
