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
    "page.inspect-markdown-preservation checks a Markdown sidecar and block mapping locally; it generates neither candidate Storage XML nor a Confluence request.",
    "page.prepare-markdown-update accepts an explicit preservation profile for local review-only candidate Storage; that profile cannot be applied yet.",
    "page.apply-markdown-update applies a reviewed digest-bound plan only with UPDATE permission and --confirm-destructive.",
    "page.apply-markdown-create creates one reviewed child page only with CREATE permission and --confirm-destructive.",
    "snapshot.prepare-import makes a local create-only plan from a complete Storage snapshot; it does not contact Confluence.",
    "snapshot.apply-import creates a reviewed snapshot subtree only with CREATE permission, a matching plan digest, and --confirm-destructive.",
    "config init creates a values-empty .env template only when it is absent; it never loads or overwrites the file.",
    "",
  ].join("\n");
}
