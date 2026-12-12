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

## Suggested product model (not yet a final provider choice)

- Preserve anonymous invite preview and a guest-join path. Do not force every expense participant to register.
- Let a guest optionally claim/link their member entry after authenticating. Account identity should not create a duplicate member.
- Start with three group roles: owner, editor, and viewer. Keep owner-only lifecycle actions distinct; do not imply that current capability credentials already provide these individual roles.
- Define owner recovery/transfer and member removal/history retention before shipping accounts.
- Treat offline device sessions as revocable local sessions. Keep queued changes visible if their account is signed out or access is revoked; never silently replay under another identity.
- Avoid storing long-lived provider refresh tokens in browser local storage. Choose an architecture that supports the existing Next.js proxy, CSRF protections, and offline behavior (for example, short-lived API access plus a protected server session where practical).

## Decisions required before implementation

1. Select the auth provider/strategy (managed OIDC vs. first-party accounts).
2. Decide whether email/phone verification or MFA is required.
3. Confirm the guest-to-account linking flow and whether unauthenticated guests can continue editing.
4. Approve the initial owner/editor/viewer permissions and owner recovery/transfer behavior.
5. Decide how to migrate/revoke existing owner/member capabilities without locking out groups.

No identity provider, password policy, contact requirement, or role behavior is selected by this brief. Implementation should wait for these product decisions.
