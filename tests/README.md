# Repository tests

This folder holds repository-level tests that cover tooling rather than a single package.

```bash
node --test tests/package.test.mjs
# or: npm run test:packaging
```

[`package.test.mjs`](package.test.mjs) verifies that `tools/package.mjs` produces a
self-contained sibling-layout deploy folder, excludes development-only files, keeps module,
stylesheet and data URLs relative, and refuses unsafe output targets.

Package tests remain in each package's own `test/` and `tests/` folders.
