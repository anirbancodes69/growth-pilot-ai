import { loadEnv } from '@growthpilot/config/env';
import { z } from 'zod';

const webEnvSchema = z.object({
  /** Base URL of the API as reached from the web server (not the browser). */
  API_BASE_URL: z.url({ protocol: /^https?$/ }).default('http://127.0.0.1:3001'),
});

/** Read at request time so one built image works in every environment. */
export function webEnv() {
  return loadEnv(webEnvSchema);
}
