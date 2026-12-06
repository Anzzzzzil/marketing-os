import type { FastifyReply } from 'fastify';
import type { ZodType } from 'zod';

/** Parse with a zod schema; on failure send a 400 with the first readable message. */
export function parse<T>(schema: ZodType<T>, value: unknown, reply: FastifyReply): T | undefined {
  const result = schema.safeParse(value);
  if (result.success) return result.data;
  const issue = result.error.issues[0];
  void reply.code(400).send({
    error: 'invalid_request',
    message: issue?.message ?? 'The request was not valid.',
    field: issue?.path.join('.') || undefined,
  });
  return undefined;
}

export function forbidden(reply: FastifyReply, message = 'Your role does not allow this action.') {
  return reply.code(403).send({ error: 'forbidden', message });
}

export function notFound(reply: FastifyReply, what = 'Item') {
  return reply.code(404).send({ error: 'not_found', message: `${what} not found.` });
}
