# GlyphCraft Security Specification (Phase 0)

## 1. Data Invariants
1. A `FontProject` at `/users/{userId}/projects/{projectId}` can only be read, created, updated, or deleted by the authenticated, email-verified user whose `request.auth.uid == userId == data.ownerId`.
2. `projectId`, `glyphId`, `pairId`, `userId`, and `ownerId` MUST satisfy `^[a-zA-Z0-9_\-]+$` with length <= 128 to prevent ID poisoning.
3. `createdAt` on `FontProject` MUST equal `request.time` at creation and remain strictly immutable across all updates; `updatedAt` MUST equal `request.time` on every write.
4. Subcollection records (`ProjectGlyph` and `ProjectKerningPair`) MUST belong to the parent `FontProject` (`data.projectId == projectId`, `data.ownerId == userId == request.auth.uid`), and the parent project MUST exist after the write/batch (`existsAfter(...)` and `getAfter(...).data.ownerId == request.auth.uid`).
5. Every string field MUST enforce `.size()` limits, every nested map MUST enforce exact key allowlists (`hasAll` + `hasOnly`), and `list` queries MUST enforce `resource.data.ownerId == request.auth.uid`.

## 2. Adversarial "Dirty Dozen" Attack Payloads
1. Unauthenticated read/write to `/users/{uid}/projects/p1` -> **DENIED** (`request.auth == null`).
2. Authenticated unverified email write (`email_verified == false`) -> **DENIED**.
3. Cross-tenant access: User A reading or writing `/users/{userB}/projects/p1` -> **DENIED** (`isOwner(userId)` fails).
4. Identity spoofing on create: User A writing `/users/{userA}/projects/p1` with `ownerId: userB` -> **DENIED**.
5. Shadow field injection: Adding `isAdmin: true` or `role: 'superuser'` to a project or glyph write -> **DENIED** (`hasOnly` check fails).
6. Immortal field tampering: Updating `createdAt` or `ownerId` on an existing project -> **DENIED**.
7. Server-time spoofing: Setting `updatedAt` or `createdAt` to a past/future client timestamp -> **DENIED** (`== request.time`).
8. ID poisoning: Writing a doc ID containing spaces, slashes, or >128 chars -> **DENIED** (`isValidId`).
9. Orphaned glyph write: Writing `/users/{userA}/projects/nonexistent/glyphs/g1` -> **DENIED** (`existsAfter` + `getAfter` Master Gate).
10. Oversized payload DoS: Writing a 2MB `smoothSvgPath` or >120 contour entries -> **DENIED** (`<= 64000`, `<= 120`).
11. Unscoped list scraping: Listing `/users/{userB}/projects` or bypassing `ownerId == request.auth.uid` -> **DENIED** (`allow list` enforces `isOwner` + `resource.data.ownerId`).
12. Value poisoning on allowed update key: Updating `name` to `""` or >120 chars or non-string -> **DENIED** (`isValidProject` runs first in `allow update`).
