import { port } from '@growthpilot/config/env';
import { serviceEnvSchema } from '@growthpilot/platform';
import { z } from 'zod';

export const apiEnvSchema = serviceEnvSchema.extend({
  API_HOST: z.string().default('0.0.0.0'),
  API_PORT: port.default(3001),
});
