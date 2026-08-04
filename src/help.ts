export function helpText(): string {
  return [
    "miku-confluence - Confluence Cloud REST API v2 CLI",
    "",
    "Usage:",
    "  miku-confluence --version",
    "  miku-confluence --help | -h",
    "  miku-confluence config init",
    "  miku-confluence operations list",
    "  miku-confluence operations describe <operation>",
    "  miku-confluence call <operation> [--input <file|->] [--allow <permissions>] [--dry-run] [--confirm-destructive] [--verbose]",
    "",
    "Implemented API operations perform one Confluence REST API v2 request. Planned and excluded operations remain inspectable but cannot be called.",
    "snapshot.export-markdown is an offline Workflow: it converts a finalized local API snapshot and never reads credentials or contacts Confluence.",
    "config init creates a values-empty .env template only when it is absent; it never loads or overwrites the file.",
    "",
  ].join("\n");
}
