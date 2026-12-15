# Verification Evidence

This document is the source of truth for current test counts and verification provenance.

| Evidence | Local / CI result | Scope |
|---|---|---|
| Unit tests | 49/49 passed | 7 Vitest files |
| Integration tests | 125/125 passed | 26 Vitest files, PostgreSQL 17 |
| Playwright E2E | 6/6 passed | 5 spec files |
| API/Web typecheck | Passed | API and Web TypeScript |
| Production build | Passed | API and Web |
| Dependency audit | 0 Critical / 0 High | Bun dependency audit |
| GitHub Actions CI | 4/4 jobs | `verify`, `integration`, `e2e`, `docker` |

## Provenance

- Verified working tree changes: commit `fa240d5988b5` (commit-specific evidence; local working tree may contain uncommitted validation updates).
- GitHub Actions workflow: `.github/workflows/ci.yml`
- GitHub Actions run ID: not recorded in local verification evidence; a maintainer must replace this line with the exact successful run URL/ID for each published release.
- Verification date: 2026-12-15

## Update Rules

1. Update this file only from a completed CI workflow or an explicitly executed local verification run.
2. Record the full commit SHA and successful GitHub Actions run ID together.
3. Keep historical phase-gate, UAT, and security-remediation evidence separate from current verification.
4. Recount test files and test cases from the runner output; do not copy counts from a prior report.
