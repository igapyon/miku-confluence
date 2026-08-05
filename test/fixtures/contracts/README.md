# Contract Fixtures

These fixtures pin public contracts independently from their implementation.

- `get-page-by-id.input.json`: API faithful operation input
- `get-page-by-id.success.json`: API faithful success envelope
- `export-subtree.input.json`: minimal Workflow input
- `export-markdown.input.json`: minimal offline Markdown Workflow input
- `prepare-markdown-update.input.json`: minimal offline Markdown update-prepare input
- `snapshot/`: one-page complete snapshot with attachments disabled
- `markdown-update/`: writable-profile eligible-update, no-op, and blocked contracts
- `presentation-variants-cloud-normalization/`: sanitized submitted and
  Cloud-normalized Storage fragments for font size, color, alignment, and
  indentation preservation
- `storage-coverage-cloud-normalization/`: full submitted and
  Cloud-normalized Storage bodies covering structural, presentation, list,
  task, table, link, macro, and quote variants

Future unit and integration tests should consume these files rather than
duplicating their shapes in test source.

The examples contain no real connected Confluence site URL, account ID, page content, or
credential.
