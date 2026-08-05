# Presentation variants: Cloud normalization

This fixture is a sanitized, frozen Storage fragment observed after a
Confluence Cloud update on 2026-08-05. It contains only the presentation
variants from the test page; it has no tenant URL, account ID, credential, or
page metadata.

- `submitted.storage.xml` is the exact presentation fragment submitted to
  Confluence Cloud.
- `normalized.storage.xml` is the corresponding fragment retrieved after the
  successful update.

The pair captures Cloud behavior that local XML validation cannot establish:

- `data-font-size="small"` remained, while `data-font-size="large"` was
  removed.
- pixel font sizes were rewritten from `10px` form to `10.0px` form.
- CSS declaration spacing was compacted without changing the color,
  background-color, text-align, or margin-left values.

Tests must use `normalized.storage.xml` as the conversion input. The submitted
fragment is retained only to make the server-normalization contract explicit.
