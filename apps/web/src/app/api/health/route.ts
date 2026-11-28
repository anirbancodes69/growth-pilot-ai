/** Liveness endpoint for the container health check. */
export function GET(): Response {
  return Response.json({ status: 'ok' });
}
