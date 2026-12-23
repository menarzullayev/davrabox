/** Platform owners: the Keycloak subject ids in PLATFORM_OWNER_SUBS (comma separated). Empty = nobody. */
export function platformOwners(env: NodeJS.ProcessEnv): ReadonlySet<string> {
  return new Set((env['PLATFORM_OWNER_SUBS'] ?? '').split(',').map((s) => s.trim()).filter(Boolean));
}
