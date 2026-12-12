# Identity and Member Access: Decision Brief

## Current state

Parrly has no individual user accounts. Group creation issues an owner capability; invite joining issues a group-scoped member capability. The API stores only credential hashes, while the browser stores the bearer credentials in `localStorage`. Every joined member can edit shared group data. Owner-only actions include rotating access, invite management, archiving/cloning, member removal, and guest credential revocation.

This keeps joining easy, but a lost browser profile has no recovery path, sharing a browser shares authority, and owners cannot delegate narrower read-only access. Rotating a guest credential revokes that browser's entire group access rather than associating the session with a durable person.

## Options

| Option | Benefits | Costs and risks |
|---|---|---|
| Keep capabilities and improve lifecycle | Preserves account-free onboarding and offline behavior; smallest operational footprint | No identity recovery; bearer secrets remain shareable; cannot express per-person roles |
| Add a managed OpenID Connect provider | Provider handles passwords, MFA, and recovery; application can bind stable subject IDs to members | Vendor/configuration dependency; token validation and account lifecycle must be implemented correctly; adds friction for guests |
| Build first-party accounts | Full control of account UX and data model | Parrly becomes responsible for password security, reset, verification, MFA decisions, abuse controls, and sensitive account data |

## Decision for the current product scope

Keep the existing account-free, group-scoped capability model. Do not add individual accounts, account linking, or viewer/editor roles in this roadmap. This preserves frictionless invite joining and offline use without introducing an identity provider, account recovery process, or an unreviewed migration of existing groups. The current owner/member distinction remains: owners manage group lifecycle and access; joined members can edit shared group data.

This is an explicit scope decision, not a claim that the current model provides personal identity or per-member read-only access. The known trade-offs remain: lost browser credentials cannot be recovered, credentials are bearer secrets in browser storage, and a member can share their credential. Continue to hash credentials server-side, scope them to a group, keep owner-only actions separate, and retain revocation/rotation.

Revisit individual accounts only when account recovery or per-person access is a confirmed product requirement. Before that implementation, decide the provider, verification/MFA policy, guest linking, role permissions, owner recovery/transfer, and migration behavior together; do not silently infer them from the current capabilities.

The existing implementation and tests cover scoped credentials, invite preview/join, owner-only access management, credential rotation/revocation, and shared member editing (`backend/tests/test_group_api.py`).
