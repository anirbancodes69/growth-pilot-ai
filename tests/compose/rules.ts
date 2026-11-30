/**
 * Hardening rules for the Compose files (docs/CONTAINER_SECURITY.md §1,
 * SEC-AC-9), applied to the output of `docker compose config --format json`, so
 * that anchors, defaults and interpolation are already resolved.
 *
 * Runs with plain Node (type stripping), so it has no dependencies.
 */
export interface Service {
  readonly image?: string;
  readonly user?: string;
  readonly read_only?: boolean;
  readonly privileged?: boolean;
  readonly cap_add?: readonly string[];
  readonly cap_drop?: readonly string[];
  readonly security_opt?: readonly string[];
  readonly network_mode?: string;
  readonly pid?: string;
  readonly build?: unknown;
  readonly restart?: string;
  readonly environment?: Readonly<Record<string, string | null>>;
  readonly ports?: readonly { readonly host_ip?: string; readonly published?: string }[];
  readonly volumes?: readonly { readonly type: string; readonly source?: string }[];
  readonly networks?: Readonly<Record<string, unknown>>;
  readonly logging?: { readonly driver?: string; readonly options?: Record<string, string> };
  readonly deploy?: {
    readonly resources?: {
      readonly limits?: { cpus?: unknown; memory?: unknown; pids?: unknown };
    };
  };
}

export interface Project {
  readonly services: Readonly<Record<string, Service>>;
  readonly networks?: Readonly<Record<string, { readonly internal?: boolean }>>;
}

/** Infrastructure images that manage their own privileges in development. */
const DEVELOPMENT_INFRASTRUCTURE = new Set([
  'postgres',
  'postgres-test',
  'redis',
  'redis-test',
  'mailpit',
  'mailpit-test',
]);
const SECRET_NAME = /PASSWORD|SECRET|TOKEN|API_KEY|DATABASE(_[A-Z]+)?_URL$|REDIS_URL$/;
const DIGEST = /@sha256:[0-9a-f]{64}$/;

const isRoot = (user: string) => /^(root|0)(:|$)/.test(user);

/** Rules that hold in every environment. */
function common(name: string, service: Service): string[] {
  const problems: string[] = [];
  if (service.privileged) problems.push('is privileged');
  if (service.pid === 'host') problems.push('shares the host process namespace');
  if (service.network_mode === 'host') problems.push('uses the host network');
  if (service.volumes?.some((volume) => volume.source?.includes('docker.sock'))) {
    problems.push('mounts the Docker socket');
  }
  if (service.image && /:latest$|^[^:@]+$/.test(service.image)) {
    problems.push('does not pin its image to a version');
  }
  return problems.map((problem) => `${name} ${problem}`);
}

/** Development and test: loopback ports and no capabilities beyond what is justified. */
export function lintLocal(project: Project): string[] {
  return Object.entries(project.services).flatMap(([name, service]) => {
    const problems = common(name, service);
    for (const port of service.ports ?? []) {
      if (port.host_ip !== '127.0.0.1') {
        problems.push(`${name} publishes a port beyond the loopback address`);
      }
    }
    if (!DEVELOPMENT_INFRASTRUCTURE.has(name)) {
      if (!service.cap_drop?.includes('ALL')) problems.push(`${name} keeps capabilities`);
      if (!service.security_opt?.includes('no-new-privileges:true')) {
        problems.push(`${name} may gain privileges`);
      }
    }
    // The secret scanner reads a checkout that only the owner may be able to read.
    const allowed = name === 'gitleaks' ? ['DAC_READ_SEARCH'] : [];
    if (service.cap_add?.some((capability) => !allowed.includes(capability))) {
      problems.push(`${name} adds a capability`);
    }
    return problems;
  });
}

/** Production: every control of the baseline, on every service. */
export function lintProduction(project: Project, ownImages: string): string[] {
  const problems = Object.entries(project.services).flatMap(([name, service]) => {
    const found = common(name, service);
    const fail = (problem: string) => found.push(`${name} ${problem}`);

    if (!service.user || isRoot(service.user)) fail('does not name a non-root user');
    if (!service.read_only) fail('has a writable root filesystem');
    if (!service.cap_drop?.includes('ALL')) fail('keeps capabilities');
    if (service.cap_add?.length) fail('adds a capability');
    if (!service.security_opt?.includes('no-new-privileges:true')) fail('may gain privileges');
    if (service.security_opt?.some((option) => option.includes('unconfined'))) {
      fail('disables a security profile');
    }
    if (service.build !== undefined) fail('is built on the server');
    if (service.volumes?.some((volume) => volume.type === 'bind')) fail('mounts a host directory');
    if (name !== 'proxy' && service.ports?.length) fail('publishes a port');
    if (!service.image?.startsWith(`${ownImages}/`) && !DIGEST.test(service.image ?? '')) {
      fail('does not pin a third-party image by digest');
    }
    const limits = service.deploy?.resources?.limits;
    if (!limits?.cpus || !limits.memory || !limits.pids)
      fail('lacks CPU, memory or process limits');
    if (service.logging?.driver === 'json-file' && !service.logging.options?.['max-size']) {
      fail('keeps logs without limit');
    }
    for (const [variable, value] of Object.entries(service.environment ?? {})) {
      const file = variable.endsWith('_FILE');
      if (!value || !SECRET_NAME.test(variable.replace(/_FILE$/, ''))) continue;
      if (!file) fail(`receives ${variable} in its environment instead of a secret file`);
      else if (!value.startsWith('/run/secrets/')) fail(`reads ${variable} from outside secrets`);
    }
    const networks = Object.keys(service.networks ?? {});
    if (networks.length === 0) fail('uses the default network');
    if (name !== 'proxy' && networks.includes('public')) fail('is on the public network');
    if (name !== 'agent-runtime' && networks.includes('egress')) {
      fail('has a route to the internet');
    }
    if ((name === 'postgres' || name === 'redis') && networks.join() !== 'backend') {
      fail('is reachable beyond the backend network');
    }
    return found;
  });
  for (const network of ['backend', 'edge']) {
    if (!project.networks?.[network]?.internal) {
      problems.push(`the ${network} network is not internal`);
    }
  }
  return problems;
}
