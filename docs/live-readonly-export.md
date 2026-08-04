# Live Read-only Export Guide

This guide explains how to connect the local `miku-confluence` CLI to
Confluence Cloud and export one page or a bounded subtree without creating,
updating, deleting, or publishing Confluence content.

The initial live smoke should use a page that the operator may view and set
`maxDepth` to `0`. That proves authentication, API access, and snapshot output
while limiting the request to the selected root page.

## Prerequisites

- Node.js 22 or later
- a built checkout (`npm install` followed by `npm run build`)
- a Confluence Cloud site, an Atlassian account email, and an API token for an
  account that can view the selected page
- a new, writable output directory below an existing parent directory

Create the required direct-site API token with
[Atlassian API Token Setup](atlassian-api-token.md).

The CLI accepts only an HTTPS Confluence Cloud origin. Use the site origin,
not a page URL and not an API path. For example:

```text
https://example.atlassian.net
```

## Configure the execution environment

Set these values in the shell that will run the CLI:

```sh
export MIKU_CONFLUENCE_BASE_URL="https://example.atlassian.net"
export MIKU_CONFLUENCE_EMAIL="you@example.com"
export MIKU_CONFLUENCE_API_TOKEN="<your-api-token>"
```

`MIKU_CONFLUENCE_ALLOWED_PERMISSIONS` is optional. When it is not set, the
maximum local permission is `READ`, which is sufficient for this guide.

Do not put the token in an operation input JSON file, a command-line argument,
repository file, or a committed `.env` file. The CLI does not read `.env`
files, so a caller that uses one must load it into the process environment
outside this application. Avoid sharing command history or logs that contain
the `export` command with the token value.

The authentication values are read only for a real API call. Metadata commands
and `--dry-run` do not require them.

### Optional local `.env` template

To create a values-empty local template without overwriting an existing file,
run:

```sh
node bundle/miku-confluence.mjs config init
chmod 600 .env
```

Edit the generated `.env` yourself, then load only that file before the live
export:

```sh
source .env
```

`config init` never reads or loads `.env`; it creates the file only when it is
absent. Do not use `source` with a file you do not control.

## Prepare a bounded smoke input

Create an input JSON file outside version control. Replace the page ID and use
an output directory that does not already exist:

```json
{
  "rootPageId": "123456789",
  "outputDirectory": "workplace/live-export-123456789",
  "maxDepth": 0,
  "includeAttachments": false
}
```

`rootPageId` is the decimal Confluence page ID, not the title or the full page
URL. `outputDirectory` is explicit: its parent must exist, but the final
directory itself must be new. The CLI refuses to replace an existing snapshot.

For a later subtree export, increase `maxDepth` or omit it. Attachments remain
off unless `includeAttachments` is explicitly set to `true`.

## Run a dry-run first

Confirm the operation, effective input, and local write plan without a network
request or filesystem output:

```sh
node bundle/miku-confluence.mjs call page.export-subtree \
  --input live-export-input.json \
  --allow READ \
  --dry-run
```

The normal command below performs only `READ` operations against Confluence;
it writes the resulting snapshot solely to the requested local directory.

## Run the live read-only export

```sh
node bundle/miku-confluence.mjs call page.export-subtree \
  --input live-export-input.json \
  --allow READ
```

Keep standard output as the machine-readable result envelope. Progress and
redacted diagnostics are written to standard error. The CLI never places the
API token, Basic authorization value, account email, or signed attachment
redirect URLs in its result, diagnostics, or snapshot artifacts.

## Verify the snapshot

For a successful root-only smoke, inspect:

```text
workplace/live-export-123456789/
├── export.json
├── tree.json
└── pages/
    └── 123456789/
        ├── page.api-v2.json
        ├── body.storage.xml
        └── diagnostics.json
```

Check `export.json` for `"complete": true`, the selected root page ID, and
the effective scope. If it is `false`, inspect the snapshot diagnostics rather
than retrying with the same output directory: each retry must use a new output
directory.

Snapshots contain the requested Confluence page content and may contain
account identifiers present in the API response. Treat the output directory as
confidential local data; do not commit or publish it.

## Clear credentials when finished

When the shell session no longer needs the connection, remove the values:

```sh
unset MIKU_CONFLUENCE_BASE_URL
unset MIKU_CONFLUENCE_EMAIL
unset MIKU_CONFLUENCE_API_TOKEN
unset MIKU_CONFLUENCE_ALLOWED_PERMISSIONS
```

For configuration rules, limits, redirect handling, and redaction guarantees,
see [Security and Authentication](security-and-auth.md). For the exported
artifact contract, see [Snapshot Format](snapshot-format.md).
