# STOCKFLOW — Security Design & Threat Model

**Status:** v1.0.0 — Implemented (Baseline Spec)
Approach: STRIDE-driven review of the session-auth, multi-tenant inventory
system. This document defines both design and the security test list that
gates release (see 09-TESTING.md).

---

## 1. Security Foundations

| Control               | Decision                                                  |
| --------------------- | --------------------------------------------------------- |
| Password storage      | Argon2id (memory ≥ 64 MB, iterations tuned in Phase 2)    |
| Session tokens        | Opaque 256-bit random, SHA-256 hashed at rest             |
| Cookie                | `stockflow_session`; HttpOnly; Secure; SameSite=Lax; Path=/ |
| CSRF                  | Double-submit token on all mutating endpoints             |
| Tenant resolution     | Server-side only (session membership)                    |
| Authorization         | RBAC permission check on every endpoint                   |
| Transport             | TLS everywhere (reverse proxy in deployment)             |
| Input validation      | TypeBox schemas + domain invariants                      |
| SQL                   | Drizzle parameter binding only; no string-built SQL      |
| Secrets               | Environment variables only (.env never committed)         |
| Audit                 | Append-only audit log, same transaction as mutation       |

---

## 2. STRIDE Threat Model

### Spoofing
- **S1** Password guessing → rate limiting + account lockout (ODR-21),
  Argon2id, generic error messages.
- **S2** Session hijacking → HttpOnly + Secure cookies, token hashed at rest,
  rotation on privilege change, revocation list, expiry.
- **S3** Session fixation → new token on login; cookie is set by server only.

### Tampering
- **T1** Client-side permission bypass → server enforces on every endpoint;
  UI hiding is cosmetic.
- **T2** Forged `organization_id` → tenant context never read from body/
  query for authorization purposes (queries only in filter contexts).
- **T3** Posted document edit → immutable status + row locks + idempotency.
- **T4** Ledger tampering → append-only, no UPDATE/DELETE grants on
  `stock_movements` for the app role (plus tests).
- **T5** CSRF → double-submit token + SameSite cookie.

### Repudiation
- **R1** "I didn't approve that" → audit log captures actor, action, before/
  after, request id, timestamp, in-transaction with the change.

### Information disclosure
- **I1** Cross-tenant read (IDOR) → org-scoped queries + composite FKs;
  cross-tenant ids → 404. Test list §6.
- **I2** Cross-branch access for scoped users → branch scope filter, 403.
- **I3** Error leakage → domain errors only, no stack traces, generic 500.
- **I4** Enumeration via login/register → uniform responses and timings.

### Denial of service
- **D1** Brute-force login → rate limit per IP and account.
- **D2** Row-lock exhaustion → short transactions, lock only affected rows,
  retry policy documented; timeouts on transactions.

### Elevation of privilege
- **E1** Staff calling approval APIs → permission checks (test §6.3).
- **E2** Last-owner lockout → cannot remove last owner.
- **E3** Membership escalation → only `member.manage` holders can grant
  roles; system roles protected.
- **E4** Mid-session permission revocation → permissions re-resolved per
  request from membership roles (cached ≤ 60 s, documented).

---

## 3. Authentication Design

1. `POST /auth/login` → verify Argon2id → create session row → set cookie.
2. Middleware resolves session (hash lookup), user, membership of active org,
   effective permissions + branch scope → request context.
3. Login rate limit: per IP (e.g. 10/min) and per account (5 fails → 15 min).
4. Session lifecycle: absolute expiry 12 h, idle expiry 2 h (configurable),
   rotation on login and role change, revocable via `/auth/sessions`.
5. Logout revokes server-side; cookie cleared.

## 4. Authorization Design

- Permission strings `module.action` from the catalog in 06-BUSINESS-RULES.md §7.
- Endpoint decorator: `requirePermission('purchase.approve')`.
- Document-level policies in the application layer: same org, branch scope,
  not self-approval (BR-024), correct state.
- Branch scope: if a membership has explicit branch rows, warehouse/branch-
  filtered queries add `branch_id IN (scope)`; mutations outside scope → 403.

## 5. Tenant Isolation Layers (defense in depth)

1. Application scoping (every repository method takes organizationId).
2. Composite FK constraints (cannot reference another tenant's rows).
3. Integration test suite for cross-tenant access (§6.1).
4. (Optional hardening, V2) PostgreSQL RLS policies keyed on
   `app.current_org` setting.

## 6. Security Test Cases (release gate)

### 6.1 Tenant isolation
- **SEC-01** User of org A GETs org B's product id → 404.
- **SEC-02** User of org A PATCHes org B's product → 404.
- **SEC-03** Org A user creates PO referencing org B's supplier id → 422/404.
- **SEC-04** Org A user lists products → only org A rows (also via raw SQL count).
- **SEC-05** Session with forged `X-Active-Organization` of another org → 403.

### 6.2 Branch scope
- **SEC-06** Branch-scoped user reads balances of out-of-scope warehouse → 403
  or filtered out.
- **SEC-07** Branch-scoped user dispatches transfer from out-of-scope warehouse → 403.

### 6.3 RBAC
- **SEC-08** Member without `purchase.approve` calls approve → 403.
- **SEC-09** Creator approves own PO → 409 SELF_APPROVAL_BLOCKED.
- **SEC-10** Auditor (read-only) attempts any POST → 403.
- **SEC-11** Mid-session role removal → next request 403 (within cache TTL).

### 6.4 Documents & idempotency
- **SEC-12** Re-post a posted GRN with same Idempotency-Key → same result, no
  second movement.
- **SEC-13** Re-post with a different key → 409 INVALID_STATE_TRANSITION.
- **SEC-14** Cancel a PO with received quantity → 409.
- **SEC-15** UPDATE/DELETE on stock_movements via app role → permission denied.

### 6.5 Auth
- **SEC-16** Login > 5 failures → 429/lockout.
- **SEC-17** Cookie without HttpOnly/Secure flags → config test.
- **SEC-18** Mutating request without CSRF token → 403.
- **SEC-19** Revoked session reuse → 401.
- **SEC-20** Passwords never in logs/responses (grep test on fixtures).

### 6.6 Input
- **SEC-21** Oversized payload → 413/422.
- **SEC-22** SQL injection strings in search fields → literal handling verified.
- **SEC-23** Negative/zero/NaN quantities rejected at schema and domain level.

---

## 7. Secrets & Configuration

- `.env.example` committed; real `.env` git-ignored.
- Variables: `DATABASE_URL`, `SESSION_SECRET` (pepper), `COOKIE_DOMAIN`,
  `CORS_ORIGIN`, `PORT`, `NODE_ENV`.
- `SESSION_SECRET` used only as pepper for token hashing; rotation invalidates
  sessions (accepted).

## 8. Logging & Monitoring (V1 scope)

- Structured request logs (no secrets, no payloads).
- Audit log is the business-level trail; error logs capture stack traces
  server-side only.
- Health endpoints for liveness/readiness.

## 9. Residual Risks (accepted for V1)

- Single-instance rate limiting (in-memory) — fine for V1 scale.
- No MFA — document as roadmap.
- In-app notifications only — no email/webhook spoofing surface.
- No RLS — application + constraints + tests are the isolation layer.
