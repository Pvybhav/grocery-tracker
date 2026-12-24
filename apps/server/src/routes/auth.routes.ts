import { randomUUID } from 'node:crypto';
import { Router } from 'express';
import type { Response } from 'express';
import {
  createRemoteJWKSet,
  errors as joseErrors,
  jwtVerify,
  SignJWT,
} from 'jose';
import {
  ErrorCodes,
  providerSignInSchema,
  signInSchema,
  signUpSchema,
} from '@grocery/shared';
import type { JWTPayload } from 'jose';
import { env } from '../config/env.js';
import { AuthIdentityModel } from '../models/auth-identity.model.js';
import { AuthSessionModel } from '../models/auth-session.model.js';
import { UserModel } from '../models/user.model.js';
import { authenticate } from '../middleware/authentication.js';
import { validateBody } from '../middleware/validate-request.js';
import { hashPassword, verifyPassword } from '../auth/password.js';

const router = Router();
const googleKeys = createRemoteJWKSet(
  new URL('https://www.googleapis.com/oauth2/v3/certs'),
);
const appleKeys = createRemoteJWKSet(
  new URL('https://appleid.apple.com/auth/keys'),
);

function sendError(
  response: Response,
  status: number,
  code: string,
  message: string,
): void {
  response.status(status).json({ error: { code, message } });
}

function publicUser(user: {
  _id: { toString(): string };
  email: string;
  displayName: string;
  createdAt: Date;
  updatedAt: Date;
}) {
  return {
    id: user._id.toString(),
    email: user.email,
    displayName: user.displayName,
    createdAt: user.createdAt.toISOString(),
    updatedAt: user.updatedAt.toISOString(),
  };
}

async function issueSession(user: Parameters<typeof publicUser>[0]) {
  const sessionId = randomUUID();
  const expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);
  await AuthSessionModel.create({
    jti: sessionId,
    userId: user._id,
    expiresAt,
  });
  const accessToken = await new SignJWT({ roles: [] })
    .setProtectedHeader({ alg: 'HS256' })
    .setSubject(user._id.toString())
    .setJti(sessionId)
    .setIssuer('grocery-tracker-api')
    .setAudience('grocery-tracker-mobile')
    .setIssuedAt()
    .setExpirationTime(Math.floor(expiresAt.getTime() / 1000))
    .sign(new TextEncoder().encode(env.JWT_SECRET));
  return { accessToken, user: publicUser(user) };
}

function isDuplicateKeyError(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    'code' in error &&
    error.code === 11000
  );
}

interface ProviderIdentity {
  subject: string;
  email?: string;
  displayName?: string;
}

function providerAudience(
  provider: 'google' | 'apple',
): string | string[] | undefined {
  if (provider === 'apple') return env.APPLE_CLIENT_ID || undefined;
  const ids = env.GOOGLE_CLIENT_ID?.split(',')
    .map((id) => id.trim())
    .filter(Boolean);
  return ids?.length ? ids : undefined;
}

async function verifyProviderToken(
  provider: 'google' | 'apple',
  idToken: string,
): Promise<ProviderIdentity | null> {
  const audience = providerAudience(provider);
  if (!audience) return null;

  const jwks = provider === 'google' ? googleKeys : appleKeys;
  const issuer =
    provider === 'google'
      ? ['https://accounts.google.com', 'accounts.google.com']
      : 'https://appleid.apple.com';
  const { payload } = await jwtVerify(idToken, jwks, { audience, issuer });
  const email =
    typeof payload.email === 'string' ? payload.email.toLowerCase() : undefined;
  const emailVerified =
    payload.email_verified === true || payload.email_verified === 'true';
  if (typeof payload.sub !== 'string') return null;

  return {
    subject: payload.sub,
    ...(email && emailVerified ? { email } : {}),
    displayName: providerDisplayName(payload),
  };
}

function providerDisplayName(payload: JWTPayload): string | undefined {
  if (typeof payload.name === 'string' && payload.name.trim()) {
    return payload.name.trim().slice(0, 80);
  }
  return undefined;
}

router.post(
  '/signup',
  validateBody(signUpSchema),
  async (request, response, next) => {
    try {
      const { email, displayName, password } = request.body;
      const existing = await UserModel.findOne({ email: email.toLowerCase() });
      if (existing) {
        sendError(
          response,
          409,
          ErrorCodes.Conflict,
          'An account already exists for this email',
        );
        return;
      }

      const user = await UserModel.create({
        email: email.toLowerCase(),
        displayName,
      }).catch((error: unknown) => {
        if (isDuplicateKeyError(error)) return null;
        throw error;
      });
      if (!user) {
        sendError(
          response,
          409,
          ErrorCodes.Conflict,
          'An account already exists for this email',
        );
        return;
      }
      try {
        await AuthIdentityModel.create({
          userId: user._id,
          provider: 'password',
          providerSubject: user.email,
          passwordHash: await hashPassword(password),
        });
      } catch (error) {
        await UserModel.deleteOne({ _id: user._id });
        if (isDuplicateKeyError(error)) {
          sendError(
            response,
            409,
            ErrorCodes.Conflict,
            'An account already exists for this email',
          );
          return;
        }
        throw error;
      }

      response.status(201).json({ data: await issueSession(user) });
    } catch (error) {
      next(error);
    }
  },
);

router.post(
  '/signin',
  validateBody(signInSchema),
  async (request, response, next) => {
    try {
      const email = request.body.email.toLowerCase();
      const identity = await AuthIdentityModel.findOne({
        provider: 'password',
        providerSubject: email,
      }).select('+passwordHash');
      const valid = await verifyPassword(
        request.body.password,
        identity?.passwordHash,
      );
      if (!identity || !valid) {
        sendError(
          response,
          401,
          ErrorCodes.Unauthorized,
          'Email or password is incorrect',
        );
        return;
      }

      const user = await UserModel.findOne({
        _id: identity.userId,
        isActive: true,
      });
      if (!user) {
        sendError(
          response,
          401,
          ErrorCodes.Unauthorized,
          'Email or password is incorrect',
        );
        return;
      }
      response.status(200).json({ data: await issueSession(user) });
    } catch (error) {
      next(error);
    }
  },
);

router.post(
  '/provider',
  validateBody(providerSignInSchema),
  async (request, response, next) => {
    const { provider, idToken, displayName } = request.body;
    const audience = providerAudience(provider);
    if (!audience) {
      sendError(
        response,
        503,
        ErrorCodes.Unavailable,
        `${provider === 'google' ? 'Google' : 'Apple'} sign-in is not configured`,
      );
      return;
    }

    try {
      const identity = await verifyProviderToken(provider, idToken);
      if (!identity) {
        sendError(
          response,
          401,
          ErrorCodes.Unauthorized,
          'Provider token is invalid or expired',
        );
        return;
      }
      let linkedIdentity = await AuthIdentityModel.findOne({
        provider,
        providerSubject: identity.subject,
      });
      let user = linkedIdentity
        ? await UserModel.findOne({
            _id: linkedIdentity.userId,
            isActive: true,
          })
        : null;

      if (!linkedIdentity) {
        if (!identity.email) {
          sendError(
            response,
            401,
            ErrorCodes.Unauthorized,
            'Provider account must have a verified email',
          );
          return;
        }
        user = await UserModel.findOne({
          email: identity.email,
          isActive: true,
        });
        if (!user) {
          user = await UserModel.create({
            email: identity.email,
            displayName:
              identity.displayName ??
              displayName ??
              identity.email.split('@')[0],
          });
        }
        linkedIdentity = await AuthIdentityModel.create({
          userId: user._id,
          provider,
          providerSubject: identity.subject,
        });
      }

      if (!user) {
        sendError(
          response,
          401,
          ErrorCodes.Unauthorized,
          'This account is unavailable',
        );
        return;
      }
      response.status(200).json({ data: await issueSession(user) });
    } catch (error) {
      if (error instanceof joseErrors.JOSEError) {
        sendError(
          response,
          401,
          ErrorCodes.Unauthorized,
          'Provider token is invalid or expired',
        );
        return;
      }
      if (isDuplicateKeyError(error)) {
        sendError(
          response,
          409,
          ErrorCodes.Conflict,
          'This provider account is already linked',
        );
        return;
      }
      next(error);
    }
  },
);

router.get('/me', authenticate, async (request, response, next) => {
  try {
    const user = await UserModel.findOne({
      _id: request.auth?.userId,
      isActive: true,
    });
    if (!user) {
      sendError(
        response,
        401,
        ErrorCodes.Unauthorized,
        'Account is unavailable',
      );
      return;
    }
    response.status(200).json({ data: publicUser(user) });
  } catch (error) {
    next(error);
  }
});

router.post('/signout', authenticate, async (request, response, next) => {
  try {
    const result = await AuthSessionModel.updateOne(
      {
        jti: request.auth?.sessionId,
        userId: request.auth?.userId,
        revokedAt: null,
      },
      { $set: { revokedAt: new Date() } },
    );
    if (result.modifiedCount !== 1) {
      sendError(
        response,
        401,
        ErrorCodes.Unauthorized,
        'Session is no longer active',
      );
      return;
    }
    response.status(204).end();
  } catch (error) {
    next(error);
  }
});

export const authRouter = router;
