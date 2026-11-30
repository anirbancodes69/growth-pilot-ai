import { loadEnv } from '@growthpilot/config/env';
import { z } from 'zod';

const webEnvSchema = z.object({
  /** Base URL of the API as reached from the web server (not the browser). */
  API_BASE_URL: z.url({ protocol: /^https?$/ }).default('http://127.0.0.1:3001'),
  /**
   * Whether the console forwards `/api/v1` to the API. Off where a reverse proxy
   * sends those requests to the API itself, so that there is one way in.
   */
  API_FORWARDING: z
    .enum(['true', 'false'])
    .default('true')
    .transform((value) => value === 'true'),
});

/** Read at request time so one built image works in every environment. */
export function webEnv() {
  return loadEnv(webEnvSchema);
}
