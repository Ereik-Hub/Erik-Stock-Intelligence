# ERIK Stock Intelligence — Firestore Security Specification

## Data Invariants
1. A user profile (`users/{uid}`) can only be read by its owner or an Admin; non-admins cannot set or escalate `role` to `admin`.
2. Admin grants (`admins/{uid}`) can only be created by an existing verified Admin or the verified bootstrap Admin email (`jollycharacter4@gmail.com`).
3. Scoring models (`scoringModels/{modelId}`) are readable for transparency, and mutable only by verified Admins.
4. Research reports (`researchReports/{reportId}`) cannot be created with another user's `ownerId`, must enforce strict numeric/array bounds, and once `outcomeStatus` reaches a terminal state (`TARGET_HIT`, `STOPPED_OUT`, `EXPIRED`) cannot be altered except by an Admin.
5. Watchlists, backtest runs, portfolio positions, and alerts strictly enforce `ownerId == request.auth.uid` on both single-document reads and list queries.
6. Audit logs (`auditLogs/{logId}`) are strictly append-only (`allow update, delete: if false`) and readable only by verified Admins.

## Adversarial Payloads ("Dirty Dozen")
1. Unauthenticated read/write to `users/{uid}` -> DENIED
2. Self-elevation on `users/{uid}` create (`role: "admin"` by non-bootstrap user) -> DENIED
3. Shadow field injection (`isVerified: true`) on `watchlists` create -> DENIED (`hasOnly` check)
4. Unverified email admin spoof (`email_verified: false`) -> DENIED
5. PII blanket `list` query on `users` by non-admin -> DENIED
6. Cross-user `list` query on `portfolioPositions` without `ownerId == uid` -> DENIED
7. Resource poisoning with 2KB `watchlistId` -> DENIED (`isValidId` check)
8. Oversized symbols array (`> 50` items) in `watchlists` -> DENIED
9. Forged `ownerId` on `researchReports` create -> DENIED
10. Post-terminal outcome tampering (`TARGET_HIT` -> `OPEN`) by non-admin -> DENIED
11. Backdated `createdAt` timestamp (`createdAt != request.time`) -> DENIED
12. Deleting or mutating an `auditLogs` entry -> DENIED
