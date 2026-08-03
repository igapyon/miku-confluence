# Contract Fixtures

These fixtures pin the Phase 0 public contracts before implementation exists.

- `get-page-by-id.input.json`: API faithful operation input
- `get-page-by-id.success.json`: API faithful success envelope
- `export-subtree.input.json`: minimal Workflow input
- `snapshot/`: one-page complete snapshot with attachments disabled

Future unit and integration tests should consume these files rather than
duplicating their shapes in test source.

The examples contain no real tenant URL, account ID, page content, or
credential.
