import { GraphQLError } from 'graphql';
import { z, type ZodType } from 'zod';

export const gameParams = z.object({
  id: z.coerce
    .number({ error: 'Game ids are whole numbers' })
    .int('Game ids are whole numbers')
    .min(1, 'Game ids start at 1'),
});

export function fail(status: number, message: string): never {
  throw new GraphQLError(message, { extensions: { status } });
}

export function parse<T>(schema: ZodType<T>, input: unknown): T {
  const result = schema.safeParse(input);
  if (!result.success) fail(400, result.error.issues[0]?.message ?? 'Invalid request');
  return result.data;
}

export function requiredEnv(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`Set the ${name} environment variable (see the README)`);
  return value;
}
