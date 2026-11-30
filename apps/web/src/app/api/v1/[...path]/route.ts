import { proxyApiRequest } from '../../../../lib/api-proxy';
import { webEnv } from '../../../../lib/env';

interface Context {
  readonly params: Promise<{ path: string[] }>;
}

async function handle(request: Request, { params }: Context): Promise<Response> {
  const { API_BASE_URL, API_FORWARDING } = webEnv();
  if (!API_FORWARDING) return new Response(null, { status: 404 });
  const { path } = await params;
  return proxyApiRequest(request, path, API_BASE_URL);
}

export { handle as GET, handle as PATCH, handle as POST };
