---
id: auth-service
name: Auth Service
category: compute
shortLabel: Auth
icon: key-round
aliases: [authentication, authorization, identity provider, idp, sso, oauth server, token service, iam, jwt, login]
examples: [Keycloak, Okta, Auth0, Amazon Cognito, Ory, Microsoft Entra ID]
---

Verifies who the caller is (authentication) and issues credentials such as session IDs or signed tokens; often it also decides what the caller may do (authorization).

## When to use
- Any system with user accounts, API keys or service-to-service identity.
- Single sign-on across several apps, or delegated third-party access through OAuth 2.0 and OpenID Connect.
- Central policy for roles and permissions (RBAC, ABAC) or relationship-based sharing such as "who can view this document".

## Trade-offs
- Signed tokens (JWTs) let every service verify locally with a public key, with no network call per request, but revocation is hard: keep access tokens short-lived (5–15 minutes) with refresh tokens, or maintain a denylist.
- Opaque session tokens are easy to revoke but need a lookup, usually cached, on every request.
- It is on the critical path for sign-in. With JWTs and cached public keys, existing sessions keep working during an outage; new logins and token refreshes fail.
- The details are easy to get wrong: password hashing (argon2, bcrypt), MFA, brute-force protection, key rotation.

## Interview tips
- Draw the flow: login, token issued, gateway validates the token, service checks fine-grained permissions on the resource.
- Expect "how do you log a user out of all devices?" and "how do you rotate signing keys?" (publish keys with key IDs and overlap old and new).
- Do not invent protocols or crypto; use OAuth 2.0/OIDC and a vetted provider or library.
- Keep authentication at the edge and authorization in the service that owns the data.
