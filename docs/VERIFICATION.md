# Verification Evidence

This document is the source of truth for current test counts and verification provenance.

| Evidence | Local / CI result | Scope |
|---|---|---|
| Unit tests | 53/53 passed | 7 Vitest files; local run |
| Integration tests | 132/132 passed | 26 Vitest files, PostgreSQL 17; local run |
| Playwright E2E | 6/6 passed (historical) | 5 spec files; not rerun for current working tree |
| API/Web typecheck | Passed | Local run |
| Lint | Passed | API and Web; local run |
| Web production build | Passed | Local run |
| Migration upgrade | 0015 applied | Existing local PostgreSQL 17 database; not a clean-database verification |
| Dependency audit / GitHub Actions CI | Not rerun | Refer to historical release evidence only |

## Provenance

- Baseline commit: `019264ddf4be0facffd3b015af28cd6026fa4527`; verification above was run against uncommitted changes after this commit.
- GitHub Actions workflow: `.github/workflows/ci.yml`
- GitHub Actions run ID: none for the current working tree; local verification only.
- Verification date: 2026-12-15

## Update Rules

1. Update this file only from a completed CI workflow or an explicitly executed local verification run.
2. Record the full commit SHA and successful GitHub Actions run ID together for CI evidence; state explicitly when evidence is local-only.
3. Keep historical phase-gate, UAT, and security-remediation evidence separate from current verification.
4. Recount test files and test cases from the runner output; do not copy counts from a prior report.
