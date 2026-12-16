/**
 * The deployed version (I-08), from the free `version_metadata` binding
 * `CF_VERSION_METADATA` declared in wrangler.jsonc.
 *
 * Bindings that are not strings never reach `process.env`; OpenNext exposes
 * the Worker `env` of the current request on a global symbol
 * (node_modules/@opennextjs/cloudflare/dist/cli/templates/init.js). Reading
 * the symbol directly keeps the package out of this module's imports, so it
 * works unchanged in `next dev`, in tests and in the Worker — and answers
 * `null` wherever there is no binding.
 */

export interface DeployedVersion {
  /** Cloudflare's version id (a uuid). */
  id: string;
  /** The version tag, when one was set at upload. */
  tag: string | null;
  /** ISO time the version was created. */
  deployedAt: string | null;
}

const CONTEXT = Symbol.for('__cloudflare-context__');

export function deployedVersion(): DeployedVersion | null {
  try {
    const context = (globalThis as Record<symbol, unknown>)[CONTEXT] as { env?: { CF_VERSION_METADATA?: { id?: unknown; tag?: unknown; timestamp?: unknown } } } | undefined;
    const meta = context?.env?.CF_VERSION_METADATA;
    if (!meta || typeof meta.id !== 'string' || !/^[0-9a-f-]{8,64}$/i.test(meta.id)) return null;
    return {
      id: meta.id,
      tag: typeof meta.tag === 'string' && meta.tag ? meta.tag.slice(0, 64) : null,
      deployedAt: typeof meta.timestamp === 'string' && !Number.isNaN(Date.parse(meta.timestamp)) ? new Date(meta.timestamp).toISOString() : null,
    };
  } catch {
    return null;
  }
}

/** A short, non-sensitive version string for the liveness endpoint. */
export function versionLabel(version: DeployedVersion | null = deployedVersion()): string {
  if (!version) return 'unknown';
  return version.tag ?? version.id.slice(0, 8);
}
