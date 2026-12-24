import type { RequestHandler } from 'express';
import { ErrorCodes } from '@grocery/shared';

export function requireRoles(...allowedRoles: string[]): RequestHandler {
  return (request, response, next) => {
    if (!request.auth) {
      response.status(401).json({
        error: {
          code: ErrorCodes.Unauthorized,
          message: 'Authentication required',
        },
      });
      return;
    }
    if (!allowedRoles.some((role) => request.auth?.roles.includes(role))) {
      response.status(403).json({
        error: {
          code: ErrorCodes.Forbidden,
          message: 'Insufficient permissions',
        },
      });
      return;
    }
    next();
  };
}
