/** PostgreSQL unique_violation, whether thrown by the driver or wrapped by Drizzle. */
export function isUniqueViolation(error: unknown): boolean {
  const { code, cause } = error as { code?: string; cause?: { code?: string } };
  return (code ?? cause?.code) === '23505';
}
