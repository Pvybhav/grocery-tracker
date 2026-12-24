import type { RequestHandler } from 'express';
import type { ZodType } from 'zod';
import { ErrorCodes } from '@grocery/shared';

export function validateBody<T>(schema: ZodType<T>): RequestHandler {
  return (request, response, next) => {
    const result = schema.safeParse(request.body);
    if (!result.success) {
      response.status(400).json({
        error: {
          code: ErrorCodes.Validation,
          message: 'Request validation failed',
          details: result.error.flatten(),
        },
      });
      return;
    }
    request.body = result.data;
    next();
  };
}
