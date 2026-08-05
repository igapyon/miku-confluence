# Full Storage coverage: Cloud normalization

This fixture is a sanitized, frozen pair of a complete test-page Storage body
submitted to Confluence Cloud on 2026-08-05 and the corresponding Storage
retrieved after the update. It contains no tenant URL, account ID, credential,
or page metadata.

- `submitted.storage.xml` is the complete Storage body sent to Cloud.
- `normalized.storage.xml` is the complete Storage body accepted and returned
  by Cloud.

The body covers headings and paragraphs, inline formatting, presentation
variants, nested lists, task lists, regular and merged tables, links, macros,
and quotes. Macro coverage includes five inline `status` colours (Blue, Green,
Yellow, Red, and Grey) plus `info`, `note`, `warning`, and `tip` panels. It is
a conversion fixture, not a live-test input.

The focused `presentation-variants-cloud-normalization` fixture remains the
smaller source when a test needs to reason only about style normalization.
