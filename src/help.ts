export function helpText(): string {
  return [
    "miku-confluence - Confluence Cloud REST API v2 CLI",
    "",
    "Usage:",
    "  miku-confluence --version",
    "  miku-confluence --help | -h",
    "  miku-confluence operations list",
    "  miku-confluence operations describe <operation>",
    "  miku-confluence call <operation> [--input <file|->] [--allow <permissions>] [--dry-run] [--confirm-destructive] [--verbose]",
    "",
    "Implemented API operations perform one Confluence REST API v2 request. Planned and excluded operations remain inspectable but cannot be called.",
    "",
  ].join("\n");
}
