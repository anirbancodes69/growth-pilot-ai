// Container health check: asks this container's own readiness endpoint.
// Self-contained (Node built-ins only) so it runs from source and from dist.
const port = process.env['API_PORT'] ?? '3001';

try {
  const response = await fetch(`http://127.0.0.1:${port}/health/ready`, {
    signal: AbortSignal.timeout(4_000),
  });
  process.exit(response.ok ? 0 : 1);
} catch {
  process.exit(1);
}
