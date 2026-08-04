# Storage Snapshot Import Format v1

## Purpose and boundary

`snapshot.prepare-import` and `snapshot.apply-import` recreate a complete
`page.export-subtree` snapshot below a specified target page. The source of
truth is the exported Confluence Storage XML, not the optional Markdown view.

Version 1 is deliberately a narrow, create-only migration profile:

- the source root is created as a child of `targetParentPageId`
- each source descendant is created below the newly created target page that
  corresponds to its `traversalParentPageId`
- title and Storage XML are copied byte-for-byte from the reviewed snapshot
- every successful POST is followed by `GET /pages/{id}?body-format=storage`
- an import never updates, deletes, moves, retries, merges, or rolls back a
  page

An input snapshot must have `export.json.complete: true`, the current pinned
Confluence v2 OpenAPI digest, an internally consistent `tree.json`, and a
current API body whose Storage value exactly equals each `body.storage.xml`.
Snapshots with attachment artifacts, `<ri:page>`, `<ri:attachment>`, or
`ri:content-id` Storage references are rejected. They need explicit attachment
and reference-remapping support, which is outside v1.

## Prepare a local immutable plan

Export without attachments, then choose a target space and existing target
parent page. The source and target IDs are decimal strings.

```sh
node bundle/miku-confluence.mjs call page.export-subtree --allow READ \
  --input export-input.json

node bundle/miku-confluence.mjs call snapshot.prepare-import --allow READ \
  --input import-prepare-input.json
```

```json
{
  "snapshotDirectory": "workplace/source-export",
  "sourceRootPageId": "786445",
  "targetSpaceId": "123456",
  "targetParentPageId": "789012",
  "outputDirectory": "workplace/import-plan"
}
```

Prepare is local-only: it does not load credentials or contact the tenant
(接続先Confluenceサイト). The output directory must be new. Its
`snapshot-import-plan.json` contains a canonical `planDigest`; all source
artifacts and target IDs are digest-bound for review.

## Review and apply

First run the same apply input as a dry-run. It validates the input and guards
but does not read the plan or credentials, create directories, or contact
Confluence.

```sh
node bundle/miku-confluence.mjs call snapshot.apply-import \
  --allow CREATE --dry-run --input import-apply-input.json
```

After reviewing `snapshot-import-plan.json` and its artifacts, copy the exact
digest into the apply input. Supply `--confirm-destructive` only for the
intentional one-time mutation.

```json
{
  "planDirectory": "workplace/import-plan",
  "expectedPlanDigest": "<snapshot-import-plan.json planDigest.value>",
  "attemptDirectory": "workplace/import-attempt"
}
```

```sh
node bundle/miku-confluence.mjs call snapshot.apply-import \
  --allow CREATE --confirm-destructive --input import-apply-input.json
```

The environment permission maximum must also allow `CREATE`; normal connection
configuration is described in [security-and-auth.md](security-and-auth.md).
The plan and attempt directories must both be non-existing output targets when
created; neither is overwritten.

## Artifacts and outcomes

```text
import-plan/
├── snapshot-import-plan.json
└── artifacts/
    ├── source-manifest.json
    ├── tree.json
    ├── mapping.json                 # source IDs and planned source topology
    ├── diagnostics.json
    └── pages/<sourcePageId>/
        ├── source.api-v2.json
        └── source.storage.xml

import-attempt/
├── attempt.json
└── artifacts/
    ├── mapping.json                 # source ID -> newly created target ID
    └── pages/<sourcePageId>/
        ├── accepted.storage.xml
        └── postcondition.json
```

`created` means every page was created and re-read with the reviewed title and
byte-identical Storage XML. `partial` means one or more earlier pages were
created but a later request or postcondition failed; inspect `attempt.json` and
the mapping before taking any manual follow-up. `unresolved` means no complete
success was established. The CLI does not infer whether an uncertain POST
created a page, and it never retries or rolls back automatically.

The machine-readable input, plan, and attempt contracts are in
[`schemas/`](schemas/).
