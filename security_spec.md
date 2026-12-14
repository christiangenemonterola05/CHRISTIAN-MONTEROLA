# Security Specification & Red-Team Threat Model

## 1. Data Invariants
1. **Strict Tenant Isolation**: Every document in `/users/{userId}` and its subcollections (`accounts`, `journalEntries`, `budgets`, `reconciliationItems`, `closedPeriods`, `auditLogs`, `fixedAssets`, `inventoryItems`, `recurringBills`, `receivables`) is strictly owned by `userId`. No user can read, list, create, update, or delete another user's financial data or PII.
2. **Email Verification Mandate**: All mutations require `request.auth != null && request.auth.token.email_verified == true`.
3. **Immutable Audit Trail**: `auditLogs` documents are append-only (`allow create`, `allow read`), and strictly forbid `update` or `delete` even by the document owner.
4. **Closed Period Integrity**: `closedPeriods` records cannot be updated once created; only the verified owner can delete them during a full workspace reset.
5. **Terminal State Locking**: Once a `journalEntries` document reaches `status == 'voided'`, no subsequent updates are permitted.
6. **Master Gate Parent Existence**: Subcollection creations verify parent workspace `/users/{userId}` exists (`exists(...)`) and `incoming().ownerId == userId`.
7. **Temporal Integrity**: `createdAt`, `updatedAt`, and `closedAt` must equal `request.time`.
8. **Shadow Field Prevention & Size Bounds**: Every collection enforces `keys().hasAll(...) && keys().hasOnly(...)` on `create`, `affectedKeys().hasOnly(...)` on `update`, regex ID validation (`isValidId()`), and strict `.size()` bounds on every string and array.

## 2. The "Dirty Dozen" Attack Payloads
1. **Cross-Tenant Read**: User B attempts `get` on `/users/userA/accounts/acc1` -> `PERMISSION_DENIED`.
2. **Unverified Email Write**: User A with `email_verified: false` creates `/users/userA/accounts/acc1` -> `PERMISSION_DENIED`.
3. **Owner Spoofing**: User B creates `/users/userB/accounts/acc1` with `ownerId: "userA"` -> `PERMISSION_DENIED`.
4. **Shadow Field Injection**: User A creates `/users/userA/accounts/acc1` with extra `isAdmin: true` -> `PERMISSION_DENIED`.
5. **Audit Log Tampering**: User A attempts `update` or `delete` on `/users/userA/auditLogs/log1` -> `PERMISSION_DENIED`.
6. **Closed Period Mutation**: User A attempts `update` on `/users/userA/closedPeriods/2026-11` -> `PERMISSION_DENIED`.
7. **Voided Entry Mutation**: User A attempts `update` on a `journalEntries` doc whose `existing().status == 'voided'` -> `PERMISSION_DENIED`.
8. **Timestamp Forgery**: User A creates a journal entry with a backdated `createdAt` not equal to `request.time` -> `PERMISSION_DENIED`.
9. **ID Poisoning**: User A writes to `/users/userA/accounts/invalid id with spaces and $` -> `PERMISSION_DENIED`.
10. **Oversized Payload / Array Exhaustion**: User A creates a `journalEntries` doc with `memo` > 240 chars or `lines.size() > 20` -> `PERMISSION_DENIED`.
11. **Zero/Negative Entry Total**: User A creates a `journalEntries` doc with `totalCents <= 0` or `< 2` lines -> `PERMISSION_DENIED`.
12. **Blanket User List Scraping**: User B attempts `list` on `/users` or `/users/userA/auditLogs` -> `PERMISSION_DENIED`.
