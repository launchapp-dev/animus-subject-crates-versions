# animus-subject-crates-versions

crates.io version subject backend for Animus.

## Install

```bash
animus plugin install launchapp-dev/animus-subject-crates-versions --signature-policy strict
```

## Configuration

Required environment:

- `CRATES_CRATE`

Optional environment:

- `CRATES_INDEX_URL` defaults to `https://index.crates.io`.
- `CRATES_VERSION` filters a specific crate version locally.
- `CRATES_YANKED` filters yanked state locally.
- `CRATES_QUERY` applies a local text query to list calls.

## Subject Kind

This plugin serves `crates.version` subjects. Subject ids are shaped as:

```text
crates.version:serde:1.0.197
```

The plugin lists and reads crate versions from the crates.io sparse index.
Yanked state, checksum, dependencies, features, links metadata, Rust version
requirements, index path, and schema version are preserved in `custom`.
