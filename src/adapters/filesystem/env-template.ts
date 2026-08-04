import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { Diagnostic } from "../../core/types.js";

const templatePath = ".env";

const envTemplate = [
  "# miku-confluence local configuration",
  "# This file is not loaded automatically. Run: source .env",
  "# Keep this file local. Do not commit it or put values in CLI arguments or JSON input.",
  "",
  'export MIKU_CONFLUENCE_BASE_URL="https://your-site.atlassian.net"',
  'export MIKU_CONFLUENCE_EMAIL="you@example.com"',
  'export MIKU_CONFLUENCE_API_TOKEN=""',
  "",
].join("\n");

export interface EnvTemplateEnvelope {
  readonly command: "config.init";
  readonly created: boolean;
  readonly diagnostics: readonly Diagnostic[];
  readonly path: ".env";
  readonly schemaVersion: 1;
  readonly success: boolean;
}

export async function initializeEnvTemplate(workingDirectory: string): Promise<EnvTemplateEnvelope> {
  try {
    await writeFile(join(workingDirectory, templatePath), envTemplate, { encoding: "utf8", flag: "wx", mode: 0o600 });
    return {
      schemaVersion: 1,
      command: "config.init",
      success: true,
      created: true,
      path: templatePath,
      diagnostics: [{ severity: "info", code: "ENV_TEMPLATE_CREATED", message: "Created .env with empty values. Source it explicitly before a live API call." }],
    };
  } catch (error) {
    if (isAlreadyPresent(error)) {
      return {
        schemaVersion: 1,
        command: "config.init",
        success: true,
        created: false,
        path: templatePath,
        diagnostics: [{ severity: "info", code: "ENV_TEMPLATE_EXISTS", message: "Existing .env was not changed." }],
      };
    }
    return {
      schemaVersion: 1,
      command: "config.init",
      success: false,
      created: false,
      path: templatePath,
      diagnostics: [{ severity: "error", code: "ENV_TEMPLATE_NOT_CREATED", message: "Could not create the .env template." }],
    };
  }
}

function isAlreadyPresent(error: unknown): boolean {
  return typeof error === "object" && error !== null && "code" in error && error.code === "EEXIST";
}
