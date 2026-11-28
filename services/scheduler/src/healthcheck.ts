// Container health check: healthy while the heartbeat file is fresh.
// Self-contained (Node built-ins only) so it runs from source and from dist.
import { statSync } from 'node:fs';

const MAX_AGE_MS = 20_000;

try {
  const { mtimeMs } = statSync(process.env['HEARTBEAT_FILE'] ?? '/tmp/heartbeat');
  process.exit(Date.now() - mtimeMs < MAX_AGE_MS ? 0 : 1);
} catch {
  process.exit(1);
}
