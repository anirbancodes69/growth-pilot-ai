import { describe, expect, it } from 'vitest';

import { lintLocal, lintProduction, type Project, type Service } from './rules.js';

const digest = `redis:7@sha256:${'a'.repeat(64)}`;

const hardened: Service = {
  image: 'growthpilot/api:1.0.0',
  user: '1000:1000',
  read_only: true,
  cap_drop: ['ALL'],
  security_opt: ['no-new-privileges:true'],
  networks: { edge: null, backend: null },
  logging: { driver: 'json-file', options: { 'max-size': '10m' } },
  deploy: { resources: { limits: { cpus: 1, memory: '1', pids: 100 } } },
  environment: { DATABASE_URL_FILE: '/run/secrets/database_url', LOG_LEVEL: 'info' },
  volumes: [{ type: 'volume', source: 'data' }],
};

const production = (name: string, change: Partial<Service>): Project => ({
  services: { [name]: { ...hardened, ...change } },
  networks: { backend: { internal: true }, edge: { internal: true } },
});

const check = (change: Partial<Service>, name = 'api') =>
  lintProduction(production(name, change), 'growthpilot');

describe('production rules', () => {
  it('accept a hardened service', () => {
    expect(check({})).toEqual([]);
    // An empty value, as from an unset variable, carries nothing.
    expect(check({ environment: { ANTHROPIC_API_KEY: '' } })).toEqual([]);
    expect(check({ image: digest, networks: { backend: null } }, 'redis')).toEqual([]);
  });

  it.each<[string, Partial<Service>, string]>([
    ['no user', { user: '' }, 'non-root user'],
    ['root', { user: '0:0' }, 'non-root user'],
    ['root by name', { user: 'root' }, 'non-root user'],
    ['a writable filesystem', { read_only: false }, 'writable root'],
    ['capabilities', { cap_drop: [] }, 'keeps capabilities'],
    ['an added capability', { cap_add: ['NET_ADMIN'] }, 'adds a capability'],
    ['privilege escalation', { security_opt: [] }, 'gain privileges'],
    [
      'no seccomp profile',
      { security_opt: ['no-new-privileges:true', 'seccomp:unconfined'] },
      'security profile',
    ],
    ['privileged mode', { privileged: true }, 'privileged'],
    ['host network', { network_mode: 'host' }, 'host network'],
    ['host processes', { pid: 'host' }, 'process namespace'],
    ['a build', { build: {} }, 'built on the server'],
    ['a source mount', { volumes: [{ type: 'bind', source: '/srv' }] }, 'host directory'],
    [
      'the Docker socket',
      { volumes: [{ type: 'bind', source: '/var/run/docker.sock' }] },
      'Docker socket',
    ],
    ['a published port', { ports: [{ published: '3001' }] }, 'publishes a port'],
    ['a floating tag', { image: 'growthpilot/api:latest' }, 'version'],
    ['no tag', { image: 'growthpilot/api' }, 'version'],
    ['a third-party tag', { image: 'redis:7' }, 'digest'],
    ['no limits', { deploy: {} }, 'limits'],
    ['unbounded logs', { logging: { driver: 'json-file' } }, 'without limit'],
    ['a password', { environment: { POSTGRES_PASSWORD: 'x' } }, 'POSTGRES_PASSWORD'],
    ['a database URL', { environment: { DATABASE_URL: 'postgres://' } }, 'DATABASE_URL'],
    ['a worker URL', { environment: { DATABASE_WORKER_URL: 'x' } }, 'DATABASE_WORKER_URL'],
    ['an API key', { environment: { ANTHROPIC_API_KEY: 'x' } }, 'ANTHROPIC_API_KEY'],
    ['a secret file elsewhere', { environment: { REDIS_URL_FILE: '/srv/url' } }, 'outside secrets'],
    ['the default network', { networks: {} }, 'default network'],
    ['the public network', { networks: { public: null } }, 'public network'],
    ['internet access', { networks: { egress: null } }, 'internet'],
  ])('refuse %s', (_case, change, expected) => {
    expect(check(change).join('\n')).toContain(expected);
  });

  it('keep data stores on the backend network only', () => {
    expect(check({ image: digest }, 'postgres')).toEqual([
      'postgres is reachable beyond the backend network',
    ]);
  });

  it('require internal networks', () => {
    expect(lintProduction({ services: {}, networks: { backend: {} } }, 'growthpilot')).toHaveLength(
      2,
    );
  });
});

describe('local rules', () => {
  const local = (name: string, service: Service) => lintLocal({ services: { [name]: service } });
  const app: Service = {
    image: 'growthpilot/toolbox:dev',
    cap_drop: ['ALL'],
    security_opt: ['no-new-privileges:true'],
    ports: [{ host_ip: '127.0.0.1', published: '3000' }],
    volumes: [{ type: 'bind', source: '/work' }],
  };

  it('allow source mounts and loopback ports', () => {
    expect(local('web', app)).toEqual([]);
  });

  it('refuse ports open to the network, capabilities and privileges', () => {
    expect(local('web', { ...app, ports: [{ published: '3000' }] })).toHaveLength(1);
    expect(local('web', { ...app, ports: [{ host_ip: '0.0.0.0' }] })).toHaveLength(1);
    expect(local('web', { ...app, cap_drop: [], security_opt: [] })).toHaveLength(2);
    expect(local('web', { ...app, cap_add: ['DAC_READ_SEARCH'] })).toHaveLength(1);
    expect(local('gitleaks', { ...app, cap_add: ['DAC_READ_SEARCH'] })).toEqual([]);
    expect(local('redis', { image: 'redis:7', ports: [{ published: '6379' }] })).toHaveLength(1);
  });
});
