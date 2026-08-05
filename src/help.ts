export function helpText(): string {
  return [
    "miku-confluence - Confluence Cloud REST API v2 CLI",
    "",
    "Usage:",
    "  miku-confluence --version",
    "  miku-confluence --help | -h",
    "  miku-confluence config [--help | -h]",
    "  miku-confluence config init [--help | -h]",
    "  miku-confluence operations [--help | -h]",
    "  miku-confluence operations list [--summary]",
    "  miku-confluence operations describe <operation>",
    "  miku-confluence call <operation> [--input <file|->] [--allow <permissions>] [--dry-run] [--confirm-destructive] [--verbose]",
    "",
    "AI agent quick start:",
    "  1. Run operations list --summary to discover reviewed operations.",
    "  2. Run operations describe <operation> to obtain its input JSON Schema and safety fields.",
    "  3. Run call <operation> --dry-run --input <file|-> to validate without reading credentials or making a request.",
    "  4. For CREATE, UPDATE, or DELETE, wait for explicit human approval before adding the required --allow permission and --confirm-destructive.",
    "",
    "Call contract:",
    "  --input - is the default and reads one UTF-8 JSON object from stdin.",
    "  Permissions are READ, CREATE, UPDATE, and DELETE; --allow defaults to READ.",
    "  --version prints only the semantic version. Other commands emit one JSON document on stdout, except plain-text help.",
    "  Exit codes: 0 success, 1 operation failure, 2 input or usage failure, 3 unexpected runtime failure.",
    "",
    "Implemented API operations perform one Confluence REST API v2 request. Planned and excluded operations remain inspectable but cannot be called.",
    "page.export-subtree exports a remote page subtree to a new local snapshot. page.prepare-markdown-create creates a local, reviewable child-page plan without contacting Confluence.",
    "snapshot.export-markdown is an offline Workflow: it converts a finalized local API snapshot and never reads credentials or contacts Confluence.",
    "page.inspect-markdown-preservation checks a Markdown sidecar and block mapping locally; it generates neither candidate Storage XML nor a Confluence request.",
    "page.prepare-markdown-update accepts an explicit preservation profile for local review-only candidate Storage; that profile cannot be applied yet.",
    "page.apply-markdown-update applies a reviewed digest-bound plan only with UPDATE permission and --confirm-destructive.",
    "page.apply-markdown-create creates one reviewed child page only with CREATE permission and --confirm-destructive.",
    "article.prepare-confluence-create makes a local-only, immutable article create plan; article.apply-confluence-create needs both CREATE and UPDATE, a matching plan digest, and --confirm-destructive.",
    "snapshot.prepare-import makes a local create-only plan from a complete Storage snapshot; it does not contact Confluence.",
    "snapshot.apply-import creates a reviewed snapshot subtree only with CREATE permission, a matching plan digest, and --confirm-destructive.",
    "config init creates a values-empty .env template only when it is absent; it never loads or overwrites the file.",
    "",
  ].join("\n");
}

export function configHelpText(): string {
  return [
    "Usage:",
    "  miku-confluence config init",
    "",
    "config init creates a values-empty .env template only when it is absent.",
    "It never reads, loads, or overwrites an existing .env file, and never contacts Confluence.",
    "",
  ].join("\n");
}

export function operationsHelpText(): string {
  return [
    "Usage:",
    "  miku-confluence operations list [--summary]",
    "  miku-confluence operations describe <operation>",
    "",
    "operations list emits the complete reviewed catalog, including each input schema.",
    "operations list --summary emits compact discovery fields only; use it before describe when context size matters.",
    "operations describe <operation> emits one complete entry with its input JSON Schema, required permission, dry-run support, and confirmation requirement.",
    "All operations metadata commands are local-only and require neither credentials nor network access.",
    "",
  ].join("\n");
}

export function callHelpText(): string {
  return [
    "Usage:",
    "  miku-confluence call <operation> [--input <file|->] [--allow <permissions>] [--dry-run] [--confirm-destructive] [--verbose]",
    "",
    "Before calling, use operations describe <operation> to obtain the required JSON input schema and safety fields.",
    "--input - is the default and reads exactly one UTF-8 JSON object from stdin.",
    "--allow accepts comma-separated READ, CREATE, UPDATE, and DELETE permissions and defaults to READ.",
    "--dry-run validates the operation without resolving credentials, contacting Confluence, or mutating the filesystem.",
    "CREATE, UPDATE, and DELETE operations require explicit human approval before an actual call; operations that require confirmation also need --confirm-destructive.",
    "stdout emits one JSON result envelope. --verbose emits redacted metadata only on stderr.",
    "",
  ].join("\n");
}
