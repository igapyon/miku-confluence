# Markdown Article Import Profile

## Status

This is the versioned, opt-in design for GitHub Issue #12. Slices 12a–12e.b-2c
implement local `article.prepare-confluence-create`, public guarded
`article.apply-confluence-create`, positioned image Storage candidates,
digest-verified plan inspection, and the reviewed v1 multipart HTTP boundary.
The implementation is fake-transport tested only; no live article create or
upload has been performed.

The existing [`Markdown/Storage Writable Profile v1`](markdown-storage-write-profile.md)
continues to govern general snapshot-derived Markdown update/create workflows.
This profile is a separate article-authoring boundary and must not silently
broaden that profile.

## Goal and profile identity

The profile lets a caller prepare a reviewable Confluence child-page create
from one authored Markdown article and an explicit target. Its identifier is:

```text
miku-confluence.markdown-article-import/v1
```

The operation family is:

```text
article.prepare-confluence-create
article.apply-confluence-create
```

Preparation is local-only. `article.apply-confluence-create` is a public
catalog and runtime operation, but its non-dry-run boundary is guarded: it
requires `CREATE` and `UPDATE` in both the call-level and configured permission
sets, `--confirm-destructive`, an exact plan digest, and a source article path.
It re-validates every planned resource before one-shot orchestration. A live
call still requires a fresh target and explicit human approval.

## Inputs and canonical artifacts

The caller supplies the target `spaceId` and `parentPageId` outside the article
file, plus an `article.md` path and a new output directory. The target is never
resolved from a title, filename, URL, or front-matter value.

`article.md` begins with a restricted YAML front matter document:

```markdown
---
title: "An article title with [literal brackets] and `inline code`"
---

Article body.
```

For v1, `title` is the only remote page field mapped from front matter. It is
required, single-line after decoding, non-empty, and becomes the Confluence
page title. The Markdown body must not add a second document-title H1. Slice
12a preserves the original valid UTF-8 source bytes as an artifact and rejects
invalid UTF-8.

Other front-matter keys are preserved only as local provenance metadata in the
immutable plan. They are not silently converted to labels, content properties,
or page fields. A future key is mapped remotely only after its destination API,
permission, collision policy, and read-back contract are specified.

The parser accepts only a small mapping/scalar YAML subset. It rejects duplicate
keys, aliases, merge keys, custom tags, multiple documents, non-string titles,
and ambiguous quoting. This is independent from generated `mikuConfluence`
front matter used by snapshot preservation.

Preparation writes a new atomic artifact directory containing at least:

```text
article-create-plan.json
artifacts/
  article.md
  normalized-article.json
  candidate.storage.xml
  task-list-candidates.json
  attachment-manifest.json
  attachment-transport-contract.json
  image-candidates.json
  diagnostics.json
```

Every artifact is SHA-256-bound by an RFC 8785 plan digest. Existing output
directories are refused; preparation never changes the source article. A guarded
attempt also re-reads the original `article.md` path: source digest, manifest,
image candidate, candidate Storage, and transport contract must reproduce the
reviewed artifacts exactly before an attempt directory is created.

## Content rules and diagnostics

The profile converts only explicitly supported Markdown. All unsupported input
is a blocking diagnostic; it is never removed or coerced into text.

| Input | Initial disposition |
| --- | --- |
| Paragraphs, headings, emphasis, lists, links, tables | Reuse the corresponding verified Markdown/Storage conversion rules where compatible. |
| Task lists with completion state | Slice 12b accepts a separate top-level group of `- [ ]` / `- [x]` items with non-empty plain-text bodies. It deterministically derives a container ID, task IDs, and task UUIDs from the source digest, and records their candidate digest locally. This tenant-specific evidence does not authorize a general identifier allowlist or any live apply. |
| Fenced code blocks with a language/info string | A local 12c candidate uses the documented `code` macro, `language` parameter, and plain-text body, with a proposed alias map. It remains blocked for article conversion until a separately approved scratch-page probe verifies this tenant's accepted Storage spelling and comparison outcome. |
| Relative images | Slices 12d/12e.a/12e.b-2c accept only a standalone `![alt](relative/slash/path)` paragraph that resolves to a verified local PNG, JPEG, GIF, or WebP file. They write a digest-bound attachment manifest and positioned Storage candidate. A non-task-list plan is eligible for public guarded apply; a live call still requires a fresh target and explicit human approval. |
| Inline code and literal square brackets in `title` | Parsed as YAML scalar text and retained literally for the eventual page-title request; they have no Markdown-inline semantics in a title. |
| Raw HTML | Blocked. It is not treated as Storage XML or passed through. |
| HTTPS autolinks | Blocked in slice 12a. A future compatible slice may normalize them to the reviewed external-link representation; other schemes, email autolinks, and malformed forms remain blocked. |

The initial parser records source locations for diagnostics. It must preserve the
original bytes as an artifact and must not expose page body or attachment bytes
in normal stdout/stderr diagnostics.

## Attachment boundary

Relative image paths resolve only beneath the non-symbolic-link directory that
contains `article.md`. They must use slash-separated relative components; absolute
paths, traversal, query/fragment suffixes, symbolic links, directories, unknown
media types, mismatched file signatures, and files exceeding configured limits
are rejected. The current limits are 16 source references, 10 MiB per attachment,
and 25 MiB total. Different paths with the same attachment filename are rejected
to avoid an ambiguous remote duplicate.

The local manifest fixes each attachment's normalized relative path, attachment
filename, media type, byte length, SHA-256, source locations, and planned Storage
reference. It never contains attachment bytes. The separate transport artifact
is versioned as `miku-confluence.article-attachment-transport/v1` and records
the reviewed bridge: the generated API v2 metadata has no page-attachment write
operation, while Atlassian documents the Cloud REST API v1 multipart create
endpoint as `POST /wiki/rest/api/content/{pageId}/child/attachment` with
`X-Atlassian-Token: nocheck`.

The request primitive contains only the `file` and `minorEdit=false` form parts;
the public workflow requires `UPDATE` alongside `CREATE`, rejects a source digest
mismatch, and does not set a multipart boundary manually. The primitive is not a
catalog operation by itself. The guarded workflow first re-validates the
plan/source/manifest/contract artifacts, then re-reads only current v2 page
attachments and rejects an existing filename, issues exactly one request per attachment, retains
an atomic partial-attempt artifact after a mutation, and verifies the new
attachment ID, filename, and media type with v2 read-back. It never retries or
rolls back automatically. The endpoint and anti-XSRF header are from the
[official attachment API reference](https://developer.atlassian.com/cloud/confluence/rest/v1/api-group-content---attachments/); the
[official v2 attachment reference](https://developer.atlassian.com/cloud/confluence/rest/v2/api-group-attachment/)
establishes the available read-back surface.

Slice 12e.b-1 fixes the v2 list-only classifier used at both sides of each
upload. Before upload, any current attachment with the reviewed filename is a
blocking duplicate. After upload, the list must contain exactly one attachment
with a new decimal ID and the reviewed filename and media type; malformed,
archived, mismatched, absent, or duplicate records are all unresolved. The
classifier is pure and fake-tested; it does not issue the list request itself.

Slice 12e.a turns only a standalone image paragraph into its manifest-bound
`ac:image` reference at the same body position. It first replaces the paragraph
with a deterministic internal marker, uses the existing safe Markdown renderer,
then replaces exactly one generated marker paragraph with the reviewed Storage
fragment. The plan records only the filename, normalized path, source location,
and reference digest in `image-candidates.json`; it never records bytes there.
Inline, list-item, table-cell, and fenced-code image syntax remains unsupported
and blocks preparation. The final candidate Storage is reviewable. With no task
list, 12e.b-2c may use it through public guarded apply after all permission,
confirmation, digest, and source checks succeed.

## Apply boundary

The implemented public boundary requires an exact reviewed plan digest, original
article source re-check, `CREATE+UPDATE` in both permission sets, and destructive
confirmation. It uses v2 for page create/read-back and attachment read-back, and
the reviewed v1 multipart endpoint for attachment creation. A page create and
its attachment uploads are not globally atomic, so every failure after a completed
remote mutation is `partial` or `unresolved`; the tool neither retries nor rolls
back automatically. It records created page/attachment IDs and re-reads the page
body, title, and each attachment before reporting success. Plans prepared before
this public safety surface must be prepared again; their digest binds the former
surface and is intentionally rejected.

The profile must keep new-page create and existing-page update separate. An
update requires a distinct base-page/version/digest comparison and is not
enabled merely because article create exists.

## Implementation slices

1. **12a — local profile contract:** schemas, strict front-matter parser,
   title escaping, normalized article model, local immutable create plan, and
   diagnostics. No Confluence request and no image/code-macro candidate.
2. **12b — task-list mapping (implemented, local-only):** a separate top-level
   group of plain-text `- [ ]` / `- [x]` items becomes one candidate task list.
   Identifiers derive deterministically from the source digest; the candidate
   is validated with the characterized task-list contract and recorded in
   `task-list-candidates.json`. This is tenant-specific evidence only; no
   general identifier allowlist or live apply is implied.
3. **12c — code-macro characterization (local contract and one live probe completed):** a pure
   candidate builder maps a small explicit language alias set to the documented
   `code` macro with `language` and `plain-text-body`; its classifier treats any
   serialization or language normalization as non-preserving until evidenced.
   The [Atlassian Storage-format example](https://confluence.atlassian.com/spaces/CONF57/pages/701434977/Code%2BBlock%2BMacro)
   establishes the candidate spelling. The separately approved scratch-page
   probe on page `786445` retained the macro name, mapped `javascript` language,
   and plain-text body, but added `ac:macro-id` and `ac:schema-version="1"` and
   changed serialization. It is therefore `preserved-semantically-normalized`,
   not an allowlisted preservation rule; language-bearing article conversion
   remains blocked.
4. **12d — attachment transport (implemented, local-only):** a safe resolver
   records supported local image files in a digest-bound manifest. The reviewed
   v1 multipart request assembler and fake transport test fix the POST path,
   anti-XSRF header, content type, `minorEdit=false`, digest recheck, and single
   delegation behavior. No HTTP implementation, public catalog operation, or
   live test was added.
5. **12e.a — image candidate (implemented, local-only):** one standalone image
   paragraph becomes one positioned `ac:image` candidate reference through a
   deterministic marker round trip. Its manifest and reference digest remain in
   the immutable plan.
6. **12e.b-1 — attachment read-back (implemented, pure):** the v2 attachment
   list classifier enforces remote filename duplicate preflight and exact one-new
   attachment read-back. It has no HTTP implementation or public apply route.
7. **12e.b-2a — fake-port orchestration (implemented):** a one-shot sequence
   creates the page, verifies its exact reviewed title/current status/Storage,
   preflights each attachment, uploads each once, verifies each v2 attachment
   read-back, then re-verifies the page. A failure after page creation is
   `partial`; an unsuccessful or malformed create result is `unresolved`; it
   never retries or rolls back. This helper owns neither filesystem artifacts,
   permissions, HTTP, nor a public apply route.
8. **12e.b-2b — guarded apply (implemented, fake port only):** re-validate the
   exact plan, original source article, manifest, image candidate, candidate
   Storage, and transport-contract artifacts before the attempt directory is
   created. It writes atomic `attempt.json`/postcondition artifacts for created,
   partial, and unresolved outcomes, and invokes 12e.b-2a only through an
   injected fake port. Task lists remain blocked. No HTTP, public catalog route,
   configuration lookup, or live create/upload is added.
9. **12e.b-2c — public boundary (implemented, fake-transport tested):** retain
   b-2b inspection and atomic attempt artifacts while adding a catalog/runtime
   route, dual CREATE+UPDATE permission checks, destructive confirmation, and
   one-shot reviewed v1 multipart HTTP upload. The transport uses no automatic
   retry or redirect and leaves the multipart boundary to `FormData`. No live
   target has been used; each live invocation requires a fresh target and
   explicit human approval.

The next implementation slice is **12e.b-2d**: characterize one separately
approved fresh live target end-to-end, without widening the task-list or
language-code boundaries and without automatic cleanup or retry.
