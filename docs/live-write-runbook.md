# Live Write Runbook

This runbook is the only supported procedure for a deliberately limited live
write against a tenant (接続先Confluenceサイト). It is separate from normal
tests, CI, package checks, and every smoke script. Those automated checks use
only fake transports and MUST NOT contact Confluence.

The operator, not this document, selects the target. Before a real write, the
operator MUST explicitly provide either:

- one disposable **scratch page ID** for an update; or
- one dedicated **space ID and parent page ID** for a child-page create.

Do not use a production page, a page whose content matters, an ambiguous page
title, a URL in place of an ID, a root-level create, or a page selected merely
because it was returned by a list call. Delete is outside this runbook.

## Preconditions

- Run from a built checkout: `npm install` then `npm run build`.
- Keep all inputs, snapshots, plans, attempts, and a short non-secret run record
  below ignored `workplace/`; do not commit them.
- Load a direct-site `.env` that you control. See
  [Atlassian API Token Setup](atlassian-api-token.md). The CLI does not load
  `.env` itself.
- Confirm the effective target in the Confluence UI immediately before the
  operation. The page ID, space ID, and parent ID are decimal strings.
- Use only the minimum permission for the current step. Do not set `DELETE`.

The run record MUST list the date, site origin (without credentials), operation,
target IDs, input and plan directories, plan digest, exact permission, outcome,
and request count. It MUST NOT include a token, email address, Authorization
value, complete response body, or page content.

## Baseline checks

Run these before any live write. They do not create, update, or delete a
Confluence page:

```sh
npm test
npm run build
npm run smoke:cli
npm run smoke:runtime
npm run pack:check
npm run check:openapi
```

Load credentials only into the current shell, then limit permissions for a
read/export step:

```sh
source .env
export MIKU_CONFLUENCE_ALLOWED_PERMISSIONS="READ"
```

Keep shell output containing credential exports private. The commands below
return machine-readable JSON; retain only the non-secret run summary.

## Update a designated scratch page

The smallest live-update smoke is a root-only export, a no-op plan, then one
reviewed harmless edit. Replace every `<...>` placeholder manually. Each final
output directory must be new.

1. Create `workplace/live-write-<run>/export-input.json`:

   ```json
   {
     "rootPageId": "<scratch-page-id>",
     "outputDirectory": "workplace/live-write-<run>/snapshot",
     "maxDepth": 0,
     "includeAttachments": false
   }
   ```

2. Inspect the export without network access, then make the one read-only
   export:

   ```sh
   node bundle/miku-confluence.mjs call page.export-subtree \
     --allow READ --dry-run \
     --input workplace/live-write-<run>/export-input.json

   node bundle/miku-confluence.mjs call page.export-subtree \
     --allow READ \
     --input workplace/live-write-<run>/export-input.json
   ```

   Require a successful, complete snapshot before continuing. Keep
   `maxDepth: 0` and attachments disabled.

3. Create `markdown-input.json` using `snapshot` as `inputDirectory` and a new
   `markdown` output directory, then derive local Markdown:

   ```sh
   node bundle/miku-confluence.mjs call snapshot.export-markdown \
     --allow READ \
     --input workplace/live-write-<run>/markdown-input.json
   ```

   Copy `markdown/pages/<scratch-page-id>/page.md` to a new
   `working-no-op.md` without editing it. Create a prepare input that names the
   snapshot, page ID, copied working file, and a new `prepared-no-op` directory.
   Run `page.prepare-markdown-update`; its result must be `action: "no-op"`.

4. Read `prepared-no-op/update-plan.json` locally and copy only its
   `planDigest.value` into an apply input. With no network or credential use,
   validate the no-op attempt:

   ```sh
   node bundle/miku-confluence.mjs call page.apply-markdown-update \
     --allow UPDATE --confirm-destructive \
     --input workplace/live-write-<run>/apply-no-op-input.json
   ```

   This must produce `outcome: "no-op"` and `requestCount: 0`. Confirmation is
   still required because it is part of the stable apply contract.

5. Re-export the scratch page if any time has passed. Copy its generated
   `page.md` to a new `working-update.md`, retain the exact H1/title, and change
   one harmless paragraph only. Do not add macros, images, raw HTML, links,
   tables, or title changes. Prepare a new plan and inspect its local artifacts:

   ```sh
   node bundle/miku-confluence.mjs call page.prepare-markdown-update \
     --allow READ \
     --input workplace/live-write-<run>/prepare-update-input.json
   ```

   Continue only for `action: "update"` and `applyEligible: true`. Confirm the
   plan's page ID, title, base version, candidate diff, and exact digest against
   the selected scratch page. Do not reuse a plan or attempt directory.

6. Immediately before the one live PUT, restrict the local maximum to the
   required permissions and run the apply dry-run:

   ```sh
   export MIKU_CONFLUENCE_ALLOWED_PERMISSIONS="READ,UPDATE"
   node bundle/miku-confluence.mjs call page.apply-markdown-update \
     --allow UPDATE --dry-run \
     --input workplace/live-write-<run>/apply-update-input.json
   ```

   Verify the displayed plan directory, output directory, and expected digest.
   Then run the same command without `--dry-run`, retaining
   `--allow UPDATE --confirm-destructive`.

Success requires `outcome: "updated"`, `requestCount: 3`, and an attempt
directory containing `remote-before.storage.xml`, accepted Storage/Markdown,
and `postcondition.json`. A failed or unresolved outcome is evidence to retain,
not a reason to rerun the same plan.

### Expected conflict behavior

To demonstrate a safe version conflict, prepare an eligible update, change the
same designated scratch page manually in the Confluence UI, then run apply once.
It must return `VERSION_CONFLICT`, `outcome: "blocked"`, and no PUT after its
single precondition GET. Do not undo the UI edit through this CLI.

Confluence increments the version for a normal external content edit. Therefore
an isolated live `BASE_STORAGE_CONFLICT` without a preceding version conflict
is not a safe or generally reproducible tenant test. The exact same-version,
changed-Storage defensive branch is covered by injected fake transport tests;
the run record should state that distinction rather than trying to bypass
Confluence versioning. A server-normalized result is accepted only when the
postcondition says the reviewed candidate and accepted content are structurally
equivalent; otherwise it remains `unresolved` and is not retried.

## Create one child page in a dedicated space

Run this optional smoke only after the operator explicitly names a dedicated
space ID and disposable parent page ID. It creates one child page and does not
delete it automatically.

1. Make `working-create.md` with an H1 exactly equal to the desired title and a
   minimal paragraph. Create a prepare input such as:

   ```json
   {
     "spaceId": "<dedicated-space-id>",
     "parentPageId": "<disposable-parent-page-id>",
     "title": "<unique-disposable-title>",
     "workingMarkdownPath": "workplace/live-write-<run>/working-create.md",
     "outputDirectory": "workplace/live-write-<run>/prepared-create"
   }
   ```

2. Run `page.prepare-markdown-create --allow READ`, inspect the immutable
   `create-plan.json` and candidate Storage XML, and record its exact digest.
   Require `action: "create"` and `applyEligible: true`.

3. Set the minimum permission and dry-run the create apply. Verify the plan
   directory, new attempt directory, and digest. Then, only after a final human
   review, run once with `--allow CREATE --confirm-destructive`:

   ```sh
   export MIKU_CONFLUENCE_ALLOWED_PERMISSIONS="READ,CREATE"
   node bundle/miku-confluence.mjs call page.apply-markdown-create \
     --allow CREATE --confirm-destructive \
     --input workplace/live-write-<run>/apply-create-input.json
   ```

Success requires `outcome: "created"`, `requestCount: 2`, a returned decimal
page ID, accepted Storage/Markdown, and `postcondition.json`. The operator is
responsible for retaining or manually removing the disposable child page; this
CLI runbook never performs deletion.

## Stop conditions and troubleshooting

| Result | Required response |
| --- | --- |
| `PLAN_DIGEST_MISMATCH` or `PLAN_ARTIFACT_MISMATCH` | Stop. Recreate the plan from the intended source; never modify a reviewed plan in place. |
| `VERSION_CONFLICT` or `BASE_STORAGE_CONFLICT` | Stop. Preserve the attempt, re-export the page, and review the external change before preparing a new plan. |
| `POSTCONDITION_DIVERGENCE` or `unresolved` | Stop. Preserve the attempt; do not retry automatically or reuse the plan. |
| Permission/configuration/authentication failure | Stop before retrying. Verify only the local minimum permission and approved target; do not expose credentials in logs. |
| Unexpected target, title, or returned ID | Stop immediately. Do not run a compensating update or delete. |

At the end, unset credentials or close the shell as described in
[Live Read-only Export Guide](live-readonly-export.md). Keep the run record and
ignored local artifacts only as long as the operator needs them.
