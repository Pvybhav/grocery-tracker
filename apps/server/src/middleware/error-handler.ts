import type { ErrorRequestHandler, RequestHandler } from 'express';
import { ErrorCodes } from '@grocery/shared';
import { logger } from '../config/logger.js';

export const notFound: RequestHandler = (request, response) => {
  response.status(404).json({
    error: {
      code: ErrorCodes.NotFound,
      message: `Route ${request.method} ${request.path} not found`,
    },
  });
};

export const errorHandler: ErrorRequestHandler = (
  error: unknown,
  _request,
  response,
  next,
) => {
  if (response.headersSent) {
    next(error);
    return;
  }
  logger.error({ err: error }, 'Unhandled request error');
  response.status(500).json({
    error: {
      code: ErrorCodes.Internal,
      message: 'An unexpected error occurred',
    },
  });
};
