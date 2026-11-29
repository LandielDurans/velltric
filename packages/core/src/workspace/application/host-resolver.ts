/**
 * Resolves a host name to IP addresses.
 *
 * Contract:
 *
 * - Returns every address the name resolves to, as text (dotted IPv4 or
 *   IPv6), or an empty list when it does not resolve or resolution fails.
 * - Never rejects, and gives up after a bounded time.
 * - Contacts name resolution only, never the host itself.
 */
export interface HostResolver {
  resolve(host: string): Promise<readonly string[]>;
}
