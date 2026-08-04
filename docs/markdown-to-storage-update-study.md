# Markdown-to-Storage Update Workflow Study

## Status

This document records a separately considered design for a future, guarded
Markdown editing and Confluence page update workflow.

It is a design study, not an implemented command or a current public contract.
The implemented `snapshot.export-markdown` Workflow remains read-only. Phase
16 additionally implements local-only `page.prepare-markdown-update`: it
accepts a complete snapshot plus an explicitly supplied working Markdown file
and produces review artifacts, but it is not a Confluence write.

Phase 15 resolved the initial representation questions in the normative
[Markdown/Storage Writable Profile v1](markdown-storage-write-profile.md). This
study remains the background for later prepare/apply implementation; where the
two differ, the versioned profile is authoritative for writable content,
normalization, equivalence, and plan artifacts.

## Purpose

Explore a safe workflow in which a human edits Markdown derived from a
Confluence page, reviews the candidate Confluence Storage XML, and explicitly
approves an update without treating Markdown as the canonical page body.

The workflow must preserve this invariant:

> Confluence Storage XML is always the canonical representation. Markdown is
> a derived editing view and never becomes the canonical page body.

## Canonical representation lifecycle

```text
Storage XML X0 (canonical)
  |
  v
Markdown M0 (initial derived view)
  |
  v human edit
Working Markdown Mw
  |
  v offline conversion; no Confluence update
Candidate Storage XML Xc
  |
  v convert again
Preview Markdown Mc
  |
  v review plan and explicitly approve
re-fetch current page; verify version and Storage XML hash
  |
  v PUT the complete candidate Storage XML
Storage XML X1 accepted by Confluence (new canonical representation)
  |
  v re-fetch and convert
Accepted Markdown Ma (post-update verification view)
```

`Xc` is only a proposal. It does not become canonical when it is generated or
when an operator approves it. `X1`, re-fetched from Confluence after a
successful update, is the next canonical representation.

## Markdown artifact roles

The workflow uses distinct Markdown artifacts. They must not share an
automatically overwritten path.

### Initial Markdown `M0`

`M0` is generated from canonical Storage XML `X0`. It establishes the initial
derived view and conversion provenance.

### Working Markdown `Mw`

`Mw` is the human-edited document. The workflow treats it as immutable input
for one update plan after recording its digest.

The workflow must never rewrite, normalize, replace, or delete `Mw`. A human
may keep it as the authored input even after an update has completed.

### Preview Markdown `Mc`

`Mc` is generated from candidate Storage XML `Xc` before any page update. It
answers whether the proposed Storage XML projects back to the intended
Markdown.

The plan must include both a human-readable diff and a structured equivalence
result between `Mw` and `Mc`. A material difference blocks approval and apply.
Formatting-only normalization may be classified separately, but must remain
visible to the reviewer.

### Accepted Markdown `Ma`

`Ma` is generated from canonical Storage XML `X1` after Confluence accepts the
update and the page is re-fetched. It is a postcondition artifact, not a
replacement for `Mw`.

The workflow compares `Ma` with `Mc` and `Mw`:

- when they are semantically equivalent, the accepted page matches the
  reviewed proposal
- when they differ materially, the workflow reports post-apply divergence and
  preserves all artifacts for review
- neither result authorizes overwriting `Mw`

For a later editing cycle, `Ma` may be selected explicitly as the next initial
derived view. Promotion is never implicit.

## Proposed two-stage workflow

### Stage 1: offline prepare

Preparation requires no Confluence credentials and performs no network request
or remote mutation.

1. Read one complete API v2 snapshot and its canonical `body.storage.xml`.
2. Read the corresponding human-edited Markdown.
3. Verify page identity, source snapshot provenance, and input digests.
4. Confirm that the complete page body belongs to the supported writable
   Storage XML subset.
5. Generate candidate Storage XML `Xc` from `Mw`.
6. Parse and validate `Xc` as safe Confluence Storage XML.
7. Convert `Xc` back to Preview Markdown `Mc`.
8. Compare `Mw` and `Mc` structurally and produce a human-readable diff.
9. Write an immutable update-plan artifact with a digest.

Preparation succeeds only when the conversion is complete and unambiguous.
Warnings about lossy, unsupported, or unresolved content block apply rather
than being silently accepted.

### Stage 2: reviewed apply

Apply consumes the exact unchanged plan reviewed by the human. A modified or
reconstructed plan must be rejected.

1. Require explicit human approval of the plan and its digest.
2. Require the `UPDATE` permission at both the environment and call boundary.
3. Re-fetch the current page with Storage XML and version information.
4. Require the current page ID, version, and Storage XML digest to match the
   plan base exactly.
5. Submit the complete reviewed candidate Storage XML with the required next
   page version.
6. Re-fetch the accepted page rather than assuming that the request payload is
   the stored canonical form.
7. Save canonical Storage XML `X1`, version metadata, Accepted Markdown `Ma`,
   and the postcondition comparison.

Any preflight mismatch stops before PUT. An apply attempt is never retried
automatically.

## Proposed plan artifacts

Exact filenames remain an implementation decision, but a plan needs at least:

- page ID and title expected by the plan
- source snapshot schema and page version
- canonical base Storage XML digest
- working Markdown digest
- candidate Storage XML and digest
- Preview Markdown and digest
- structured `Mw` versus `Mc` equivalence result
- human-readable Markdown diff
- supported-subset and unresolved-reference diagnostics
- required permission and approval state
- deterministic plan digest covering all apply inputs

The plan must not contain credentials, Authorization values, signed URLs, or
an unredacted environment object.

## Writable subset

The initial writable subset should contain only Storage XML constructs that
have a deterministic bidirectional mapping with the supported Markdown
profile. Candidate examples are:

- paragraphs and headings
- hard breaks and thematic breaks
- strong, emphasis, strike-through, and inline code
- ordered and unordered lists with bounded nesting
- block quotes and preformatted code
- reviewed external links
- simple tables without merged cells or unsupported nested content

The exact subset requires a separate normative contract and fixtures before a
write operation can be implemented.

Macros, page layouts, tasks, mentions, embedded content, unresolved
attachments, complex tables, and unknown `ac:*` or `ri:*` elements are outside
the initial writable subset unless an exact bidirectional rule is reviewed and
tested.

## Page eligibility

This study does not attempt to merge Markdown edits into arbitrary existing
Storage XML.

A page is eligible for the future update workflow only when its complete body
can be proven to belong to the supported writable subset. Pages containing
unsupported or mixed opaque content remain export-only.

Pages created through a future miku-confluence Markdown workflow may be easier
to qualify, but their canonical representation is still the Storage XML
accepted and returned by Confluence. Their Markdown is not canonical.

## Explicit non-goals

- arbitrary existing Storage XML and Markdown three-way merge
- patching only part of the remote body through an assumed server-side XML
  patch API
- automatic update directly from human-edited Markdown
- automatic overwrite or normalization of the working Markdown
- treating candidate Storage XML as canonical before post-update re-fetch
- silently removing unsupported macros, layouts, attributes, or references
- automatic conflict resolution or retry after page-version drift
- Markdown-to-Confluence round-trip equivalence outside the reviewed writable
  subset

## Structural equivalence

Plain text or line-based equality is insufficient because serialization may
normalize whitespace, escaping, or Markdown layout without changing meaning.
The prepare workflow should compare parsed, normalized Markdown structures and
also retain a readable textual diff.

Structural equivalence rules must be deterministic and versioned. They must
not classify any lost link target, table cell, list boundary, code content, or
supported inline meaning as formatting-only.

## Concurrency and server behavior

The Confluence Cloud REST API v2 page update operation accepts a complete page
body and version. It is not a Storage XML fragment patch operation. The local
workflow therefore prepares a complete candidate body even though the human
reviews a derived Markdown edit.

The API also documents reconciliation with an existing draft and notes that a
significantly diverged provided body may override draft content. For the
initial workflow, any current version or Storage XML digest change after plan
creation is a conflict. The workflow must not attempt a loose merge.

Confluence may normalize accepted Storage XML. The request payload therefore
cannot be assumed to be the stored result; re-fetch and postcondition
comparison are mandatory.

## Safety properties

- offline prepare performs no remote mutation
- working Markdown is never overwritten
- apply consumes only the unchanged reviewed plan
- apply requires explicit approval and `UPDATE` permission
- page identity, version, and base Storage XML digest are revalidated directly
  before PUT
- unsupported or ambiguous input fails closed
- no automatic retry occurs after a failed or uncertain apply
- the accepted page is re-fetched before declaring success
- the re-fetched Storage XML, not the candidate, becomes canonical
- post-apply divergence remains visible and preserves all reviewed artifacts

## Acceptance criteria for a future implementation

1. No Markdown edit produces no remote update and no Storage XML change.
2. Preparation cannot access credentials or the network.
3. `Mw`, `Xc`, and `Mc` are distinct immutable plan inputs or outputs.
4. A material `Mw` versus `Mc` difference blocks apply.
5. Unsupported Storage XML makes the page ineligible rather than being
   discarded.
6. Any page-version or base-Storage digest mismatch blocks PUT.
7. Apply rejects a plan whose digest or reviewed artifacts changed.
8. A successful PUT is followed by re-fetch of Storage XML and version.
9. `Ma` is written separately and never overwrites `Mw`.
10. Material `Mc` versus `Ma` divergence is reported as an unresolved
    postcondition rather than success.

## Phase 15–16 resolutions and later questions

Phase 15 resolves the initial implementation boundary as follows:

- the exact bidirectional subset and normalization rules are defined by the
  versioned writable profile
- the envelope title must match and is not writable in profile v1
- internal Page links, attachments, and images remain export-only until an
  ID-based resolver and authorization contract exists
- formatting-only differences are enumerated; all lost structure, text, code,
  links, lists, and table meaning are material
- selecting a verified `Ma` as a later editing input is explicit; no promotion
  command or automatic overwrite is required for the initial workflow

Phase 16 implements that boundary with atomic local prepare artifacts. Phase
17 adds the guarded API-faithful `api.v2.updatePage` operation. Phase 18 now
consumes only a reviewed plan whose supplied digest and artifact digests still
match, performs the precondition re-fetch, sends at most one PUT, then re-fetches
and writes accepted `X1`/`Ma` postcondition artifacts.

The recovery rule is fixed: preserve every attempt artifact, report an
unresolved divergence, perform no automatic retry or merge, and do not
overwrite `Mw`.

## Relationship to current contracts

- [Snapshot Format](snapshot-format.md) defines canonical local API snapshot
  artifacts, including `body.storage.xml`.
- [Snapshot-to-Markdown Format](markdown-export-format.md) defines the current
  read-only derived Markdown output.
- [CLI Contract](cli-contract.md) defines the existing permission, dry-run,
  diagnostics, stream, and exit-code boundaries.
- [Security and Authentication](security-and-auth.md) defines credential,
  permission, redaction, filesystem, and testing boundaries that any future
  write workflow must preserve.

## External references

- [Confluence Cloud REST API v2: Page](https://developer.atlassian.com/cloud/confluence/rest/v2/api-group-page/)
- [Confluence Cloud REST API: Content body conversion](https://developer.atlassian.com/cloud/confluence/rest/v1/api-group-content-body/)
- [Confluence Storage Format](https://confluence.atlassian.com/conf710/confluence-storage-format-1031840114.html)
