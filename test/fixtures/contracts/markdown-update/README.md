# Markdown update contract fixtures

These Phase 15 fixtures are implementation-independent examples for
`miku-confluence.markdown-storage-profile/v1`.

- `eligible-update/` covers every writable block family and an update whose
  working/preview Markdown differs only in reviewed marker spelling.
- `no-op/` covers a byte-different edit whose normalized initial and working
  structures are equal, so no remote update is applicable.
- `blocked-unsupported/` covers a Storage body containing a Confluence macro;
  it remains export-only and has no candidate or request artifact.

The fixtures use example IDs and content only. They contain no connected
Confluence site URL, account ID, credential, or real page body.
