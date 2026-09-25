/**
 * Local-demo-only credential hashing. When Supabase isn't configured there is no
 * server: `state.users` (with whatever is in `password`) is written straight to
 * localStorage in plain JSON by `store.ts`'s `emit()`. Storing and comparing raw
 * plaintext passwords there is needlessly bad practice even for a demo, since anyone
 * with access to that browser profile's devtools/localStorage sees every password in
 * the clear. This is a fast, synchronous, NON-CRYPTOGRAPHIC digest (FNV-1a) — it
 * exists only to avoid persisting plaintext, not to provide real security. It is
 * trivially reversible by brute force and must never be used outside local-demo
 * mode. Real deployments authenticate through Supabase Auth (see supabase.ts),
 * which never touches this code path.
 *
 * Factored out of store.ts (rather than living there) so that seed.ts can hash the
 * demo accounts' seeded passwords without creating a store.ts <-> seed.ts import
 * cycle: store.ts calls createSeed() during its own module-level initialization, so
 * seed.ts importing back from store.ts would risk a temporal-dead-zone failure.
 */
export function hashLocalPassword(password: string): string {
  let hash = 0x811c9dc5
  for (let i = 0; i < password.length; i++) {
    hash ^= password.charCodeAt(i)
    hash = Math.imul(hash, 0x01000193)
  }
  return `fnv1a:${(hash >>> 0).toString(16)}`
}
