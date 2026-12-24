import { createRemoteJWKSet, jwtVerify, type JWTPayload } from 'jose';

export interface Identity {
  sub: string;
  email: string;
  name: string;
  orgSlug: string;
  role: 'org_admin' | 'member';
  /** The token's email_verified claim (may be older than the click on the verification link). */
  emailVerified?: boolean;
  /** The identity provider's session id (`sid`): "Where you're signed in" ties a device to it. */
  sid?: string;
}

/** A signed-in account that has no organization yet: the first sign-in through Google or Microsoft. */
export interface PendingIdentity {
  sub: string;
  email: string;
  emailVerified: boolean;
  name: string;
  /** Empty when the account has no organization. */
  orgSlug: string;
}

const SLUG_RE = /^[a-z0-9][a-z0-9-]{1,62}$/;
/** A plain login an organization admin gave the person (migration 048); the same rule as the admin form. */
const LOGIN_RE = /^[a-z0-9._-]{3,32}$/;

/**
 * The account's e-mail address, or '' for a person an admin created with a login and no address. Such an account must carry
 * an organization: an organization-less account (first sign-in through Google/Microsoft, sign-up) always has an address.
 */
function emailOrLogin(p: JWTPayload, orgSlug: string): { email: string; login: string } {
  const email = typeof p.email === 'string' ? p.email : '';
  const raw = typeof p['preferred_username'] === 'string' ? (p['preferred_username'] as string) : '';
  const login = LOGIN_RE.test(raw) ? raw : '';
  if (!email && !(login && SLUG_RE.test(orgSlug))) throw new Error('token lacks subject or email');
  return { email, login };
}

/** Maps verified token claims to an Identity or throws. Never trusts unverified input. */
export function identityFromClaims(p: JWTPayload): Identity {
  const sub = typeof p.sub === 'string' ? p.sub : '';
  const orgSlug = typeof p['org_slug'] === 'string' ? (p['org_slug'] as string) : '';
  const realmAccess = p['realm_access'] as { roles?: unknown } | undefined;
  const roles = Array.isArray(realmAccess?.roles) ? (realmAccess!.roles as unknown[]) : [];
  if (!sub) throw new Error('token lacks subject or email');
  const { email, login } = emailOrLogin(p, orgSlug);
  if (!SLUG_RE.test(orgSlug)) throw new Error('token lacks a valid organization');
  const role = roles.includes('org_admin') ? 'org_admin' : roles.includes('member') ? 'member' : null;
  if (!role) throw new Error('token lacks a DavraBox role');
  const name = typeof p['name'] === 'string' && (p['name'] as string).trim() ? (p['name'] as string) : email || login;
  const sid = typeof p['sid'] === 'string' && /^[A-Za-z0-9._-]{1,100}$/.test(p['sid'] as string) ? (p['sid'] as string) : undefined;
  return { sub, email, name, orgSlug, role, emailVerified: p['email_verified'] === true, ...(sid ? { sid } : {}) };
}

/** Like identityFromClaims, but an organization and a role are not required (used only by the organization set-up). */
export function pendingIdentityFromClaims(p: JWTPayload): PendingIdentity {
  const sub = typeof p.sub === 'string' ? p.sub : '';
  const raw = typeof p['org_slug'] === 'string' ? (p['org_slug'] as string) : '';
  if (!sub) throw new Error('token lacks subject or email');
  const { email, login } = emailOrLogin(p, raw);
  const name = typeof p['name'] === 'string' && (p['name'] as string).trim() ? (p['name'] as string).trim() : login;
  return { sub, email, emailVerified: p['email_verified'] === true, name, orgSlug: SLUG_RE.test(raw) ? raw : '' };
}

/** The signing keys could not be fetched (the identity provider is restarting): says nothing about the token or its sender. */
export class KeysUnavailableError extends Error {
  constructor(cause: unknown) {
    super('the signing keys are not available', { cause });
  }
}
/** What the key set answers about the token itself; anything else it throws is a failed fetch. */
const TOKEN_KEY_ERRORS = new Set(['ERR_JWKS_NO_MATCHING_KEY', 'ERR_JWKS_MULTIPLE_MATCHING_KEYS', 'ERR_JOSE_NOT_SUPPORTED']);

/** Verifies signature, issuer and client; returns the raw claims. */
export function createTokenVerifier(issuers: string[], audience: string, jwksUrl?: string) {
  const remote = createRemoteJWKSet(new URL(jwksUrl ?? `${issuers[0]}/protocol/openid-connect/certs`));
  const jwks: typeof remote = Object.assign(
    async (...args: Parameters<typeof remote>) => {
      try {
        return await remote(...args);
      } catch (e) {
        throw TOKEN_KEY_ERRORS.has(String((e as { code?: unknown } | null)?.code)) ? e : new KeysUnavailableError(e);
      }
    },
    remote,
  );
  return async (token: string): Promise<JWTPayload> => {
    // Keycloak access tokens carry the client in azp; audience is enforced via azp below.
    const { payload } = await jwtVerify(token, jwks, { issuer: issuers, algorithms: ['RS256'], clockTolerance: 5 });
    if (payload['azp'] !== audience) throw new Error('token was not issued for this client');
    return payload;
  };
}

export function createVerifier(issuers: string[], audience: string, jwksUrl?: string) {
  const verify = createTokenVerifier(issuers, audience, jwksUrl);
  return async (token: string): Promise<Identity> => identityFromClaims(await verify(token));
}

/**
 * For routes that only need to know who the person is (IdentityGuard, and AuthGuard when X-Org names the organisation): a token
 * without an organisation or role is accepted. The role is a placeholder; AuthGuard replaces it from the membership.
 */
export function createIdentityVerifier(issuers: string[], audience: string, jwksUrl?: string) {
  const verify = createPendingVerifier(issuers, audience, jwksUrl);
  return async (token: string): Promise<Identity> => {
    const p = await verify(token);
    return { ...p, name: p.name || p.email, role: 'member' }; // name falls back to the login for a person without an address
  };
}

export function createPendingVerifier(issuers: string[], audience: string, jwksUrl?: string) {
  const verify = createTokenVerifier(issuers, audience, jwksUrl);
  return async (token: string): Promise<PendingIdentity> => pendingIdentityFromClaims(await verify(token));
}
