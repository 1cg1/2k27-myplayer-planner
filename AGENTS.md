# AGENTS.md — Permanent Project Rules

These rules apply to every agent and contributor working in this repository. They are permanent and must not be removed or weakened.

## 1. Never delete verification/test scripts

- Never delete verification or test scripts after running them.
- Keep all test files organized in a `tests/` directory.
- New test and verification scripts must be placed in a `tests/` directory (at the repo root or inside the owning package). Existing `test/` directories are retained and must not be deleted.

## 2. Keep folder `README.md` files updated

- Whenever architecture or core modules change, update the `README.md` in the affected folder(s) as part of the same change.
- A change that alters module responsibilities, public APIs, data flow, or folder layout is not complete until the relevant `README.md` files reflect it.

## 3. Commit at every completed milestone or working feature

- At the end of each completed milestone or working feature, stage the changes and create a clear, descriptive local Git commit.
- Use descriptive commit messages (for example `feat: ...`, `fix: ...`, `chore: ...`) that summarize the completed work.
- Keep `plans/` and `.env` local-only: never commit, push, or track them.
- Pushing to `origin main` is allowed when explicitly requested or after a milestone is complete.
