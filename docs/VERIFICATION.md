# Verification Evidence

This document is the source of truth for current test counts and verification provenance.

| Evidence | Local / CI result | Scope |
|---|---|---|
| Unit tests | 56/56 passed | 8 Vitest files; local working-tree run |
| Integration tests | 136/136 passed | 26 Vitest files, PostgreSQL 17; local working-tree run |
| Playwright E2E | 6/6 passed | 5 spec files; local working-tree run against a disposable clean PostgreSQL 17 database; API used the database owner role |
| API/Web typecheck | Passed | API typecheck and Web production build; local working-tree run |
| Lint | Passed | API and Web; local working-tree run |
| API/Web production build | Passed | Local working-tree run |
| Clean migration | 15/15 journaled migrations applied | New disposable PostgreSQL 17 database; database removed after verification |
| Dependency audit | Passed | `bun audit --audit-level=high`; 335 packages checked; no vulnerabilities found |
| GitHub Actions CI | Passed on baseline commit only | Run `49523594064`; commit `e918ac15fbd4ab34280a2c249159a2c343d1c8e5`; does not include current uncommitted changes |

## Provenance

- Baseline commit: `e918ac15fbd4ab34280a2c249159a2c343d1c8e5`; verification above was run against uncommitted changes after this commit.
- GitHub Actions workflow: `.github/workflows/ci.yml`
- GitHub Actions run ID: `49523594064` on the baseline commit above; current working-tree changes have not been pushed to CI.
- Verification date: 2026-12-16

## Update Rules

1. Update this file only from a completed CI workflow or an explicitly executed local verification run.
2. Record the full commit SHA and successful GitHub Actions run ID together for CI evidence; state explicitly when evidence is local-only.
3. Keep historical phase-gate, UAT, and security-remediation evidence separate from current verification.
4. Recount test files and test cases from the runner output; do not copy counts from a prior report.
