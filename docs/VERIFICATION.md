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
| GitHub Actions CI | Passed | Run [49670301491](https://github.com/chaichana-kaewmunee/Multi-Branch-Inventory-Procurement-Management-System/actions/runs/49670301491) on commit `41a4ae7fe22319926b8924384112eece64229c1c` |

## Provenance

- Baseline commit: `e918ac15fbd4ab34280a2c249159a2c343d1c8e5`; local verification was run on the tree committed as `41a4ae7fe22319926b8924384112eece64229c1c`.
- GitHub Actions workflow: `.github/workflows/ci.yml`
- GitHub Actions run ID: `49670301491` on commit `41a4ae7fe22319926b8924384112eece64229c1c`.
- Verification date: 2026-12-16

## Update Rules

1. Update this file only from a completed CI workflow or an explicitly executed local verification run.
2. Record the full commit SHA and successful GitHub Actions run ID together for CI evidence; state explicitly when evidence is local-only.
3. Keep historical phase-gate, UAT, and security-remediation evidence separate from current verification.
4. Recount test files and test cases from the runner output; do not copy counts from a prior report.
