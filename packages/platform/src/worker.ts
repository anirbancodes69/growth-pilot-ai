import { z } from 'zod';

import { serviceEnvSchema } from './env.js';

/** Configuration of a background process, which reports health through a file. */
export const workerEnvSchema = serviceEnvSchema.extend({
  HEARTBEAT_FILE: z.string().default('/tmp/heartbeat'),
});
