import type { RequestHandler } from 'express';
import { AuthSessionModel } from '../models/auth-session.model.js';
import { UserModel } from '../models/user.model.js';
import { errors as joseErrors, jwtVerify } from 'jose';
import { ErrorCodes } from '@grocery/shared';
import { env } from '../config/env.js';

declare global {
  namespace Express {
    interface Request {
      auth?: {
        userId: string;
        sessionId: string;
        roles: readonly string[];
      };
    }
  }
}

const unauthorized = {
  error: { code: ErrorCodes.Unauthorized, message: 'Authentication required' },
};

export const authenticate: RequestHandler = async (request, response, next) => {
  const [scheme, token] = request.headers.authorization?.split(' ') ?? [];
  if (scheme !== 'Bearer' || !token) {
    response.status(401).json(unauthorized);
    return;
  }

  try {
    const { payload } = await jwtVerify(
      token,
      new TextEncoder().encode(env.JWT_SECRET),
      {
        algorithms: ['HS256'],
        issuer: 'grocery-tracker-api',
        audience: 'grocery-tracker-mobile',
      },
    );
    if (
      typeof payload.sub !== 'string' ||
      payload.sub.length === 0 ||
      typeof payload.jti !== 'string' ||
      payload.jti.length === 0
    ) {
      response.status(401).json(unauthorized);
      return;
    }
    const [session, user] = await Promise.all([
      AuthSessionModel.findOne({
        jti: payload.jti,
        userId: payload.sub,
        revokedAt: null,
        expiresAt: { $gt: new Date() },
      }).select('_id'),
      UserModel.findOne({ _id: payload.sub, isActive: true }).select('_id'),
    ]);
    if (!session || !user) {
      response.status(401).json(unauthorized);
      return;
    }
    const roles = payload.roles;
    request.auth = {
      userId: payload.sub,
      sessionId: payload.jti,
      roles:
        Array.isArray(roles) && roles.every((role) => typeof role === 'string')
          ? roles
          : [],
    };
    next();
  } catch (error) {
    if (error instanceof joseErrors.JOSEError) {
      response.status(401).json(unauthorized);
      return;
    }
    next(error);
  }
};
