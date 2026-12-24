import { createHash, randomBytes } from 'node:crypto';
import { Router } from 'express';
import type { Response } from 'express';
import {
  ErrorCodes,
  HouseholdRole,
  acceptInvitationSchema,
  createHouseholdSchema,
  createInvitationSchema,
} from '@grocery/shared';
import { Types } from 'mongoose';
import { authenticate } from '../middleware/authentication.js';
import { validateBody } from '../middleware/validate-request.js';
import { HouseholdInvitationModel } from '../models/household-invitation.model.js';
import { HouseholdMemberModel } from '../models/household-member.model.js';
import { HouseholdModel } from '../models/household.model.js';
import { UserModel } from '../models/user.model.js';

const router = Router();
const invitationLifetimeMs = 7 * 24 * 60 * 60 * 1000;

function tokenDigest(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

function sendError(
  response: Response,
  status: number,
  code: string,
  message: string,
): void {
  response.status(status).json({ error: { code, message } });
}

async function findMembership(userId: string, householdId: string) {
  if (!Types.ObjectId.isValid(householdId)) return null;
  return HouseholdMemberModel.findOne({ userId, householdId });
}

router.get('/households', authenticate, async (request, response, next) => {
  try {
    const memberships = await HouseholdMemberModel.find({
      userId: request.auth?.userId,
    }).sort({ createdAt: 1 });
    const households = await HouseholdModel.find({
      _id: { $in: memberships.map(({ householdId }) => householdId) },
    });
    const byId = new Map(
      households.map((household) => [household.id, household]),
    );
    response.status(200).json({
      data: memberships.flatMap((membership) => {
        const household = byId.get(membership.householdId.toString());
        return household
          ? [
              {
                id: household.id,
                name: household.name,
                ownerId: household.ownerId.toString(),
                role: membership.role,
                createdAt: household.createdAt.toISOString(),
              },
            ]
          : [];
      }),
    });
  } catch (error) {
    next(error);
  }
});

router.post(
  '/households',
  authenticate,
  validateBody(createHouseholdSchema),
  async (request, response, next) => {
    try {
      const ownerId = request.auth?.userId;
      if (
        !ownerId ||
        !(await UserModel.exists({ _id: ownerId, isActive: true }))
      ) {
        sendError(
          response,
          401,
          ErrorCodes.Unauthorized,
          'Account is unavailable',
        );
        return;
      }

      const household = await HouseholdModel.create({
        name: request.body.name,
        ownerId,
      });
      try {
        await HouseholdMemberModel.create({
          householdId: household._id,
          userId: ownerId,
          role: HouseholdRole.Owner,
        });
      } catch (error) {
        await HouseholdModel.deleteOne({ _id: household._id });
        throw error;
      }
      response.status(201).json({
        data: {
          id: household.id,
          name: household.name,
          ownerId: household.ownerId.toString(),
          role: HouseholdRole.Owner,
          createdAt: household.createdAt.toISOString(),
        },
      });
    } catch (error) {
      next(error);
    }
  },
);

router.post(
  '/households/:householdId/invitations',
  authenticate,
  validateBody(createInvitationSchema),
  async (request, response, next) => {
    try {
      const userId = request.auth?.userId;
      const householdId = request.params.householdId;
      if (typeof householdId !== 'string') {
        sendError(
          response,
          400,
          ErrorCodes.Validation,
          'Household id is invalid',
        );
        return;
      }
      const membership = userId
        ? await findMembership(userId, householdId)
        : null;
      if (
        !membership ||
        ![HouseholdRole.Owner, HouseholdRole.Admin].includes(membership.role)
      ) {
        sendError(
          response,
          403,
          ErrorCodes.Forbidden,
          'Only household owners and admins can invite members',
        );
        return;
      }

      const email = request.body.email.toLowerCase();
      const invitedUser = await UserModel.findOne({ email, isActive: true });
      if (invitedUser) {
        const existingMembership = await HouseholdMemberModel.exists({
          householdId,
          userId: invitedUser._id,
        });
        if (existingMembership) {
          sendError(
            response,
            409,
            ErrorCodes.Conflict,
            'This person is already a household member',
          );
          return;
        }
      }
      const pending = await HouseholdInvitationModel.findOne({
        householdId,
        email,
        acceptedAt: null,
        expiresAt: { $gt: new Date() },
      });
      if (pending) {
        sendError(
          response,
          409,
          ErrorCodes.Conflict,
          'An active invitation already exists for this email',
        );
        return;
      }

      const token = randomBytes(32).toString('base64url');
      const expiresAt = new Date(Date.now() + invitationLifetimeMs);
      await HouseholdInvitationModel.create({
        householdId,
        email,
        invitedBy: userId,
        tokenHash: tokenDigest(token),
        expiresAt,
      });
      response.status(201).json({
        data: {
          email,
          token,
          expiresAt: expiresAt.toISOString(),
        },
      });
    } catch (error) {
      next(error);
    }
  },
);

router.post(
  '/invitations/accept',
  authenticate,
  validateBody(acceptInvitationSchema),
  async (request, response, next) => {
    try {
      const userId = request.auth?.userId;
      const user = userId
        ? await UserModel.findOne({ _id: userId, isActive: true })
        : null;
      if (!user) {
        sendError(
          response,
          401,
          ErrorCodes.Unauthorized,
          'Account is unavailable',
        );
        return;
      }

      const invitation = await HouseholdInvitationModel.findOne({
        tokenHash: tokenDigest(request.body.token),
        acceptedAt: null,
        expiresAt: { $gt: new Date() },
      });
      if (!invitation) {
        sendError(
          response,
          404,
          ErrorCodes.NotFound,
          'Invitation is invalid or expired',
        );
        return;
      }
      if (invitation.email !== user.email) {
        sendError(
          response,
          403,
          ErrorCodes.Forbidden,
          'Sign in with the email address this invitation was sent to',
        );
        return;
      }

      const claimed = await HouseholdInvitationModel.findOneAndUpdate(
        {
          _id: invitation._id,
          acceptedAt: null,
          expiresAt: { $gt: new Date() },
        },
        { $set: { acceptedAt: new Date() } },
        { new: true },
      );
      if (!claimed) {
        sendError(
          response,
          409,
          ErrorCodes.Conflict,
          'Invitation has already been accepted',
        );
        return;
      }

      try {
        await HouseholdMemberModel.create({
          householdId: invitation.householdId,
          userId,
          role: HouseholdRole.Member,
        });
      } catch (error) {
        await HouseholdInvitationModel.updateOne(
          { _id: invitation._id, acceptedAt: claimed.acceptedAt },
          { $set: { acceptedAt: null } },
        );
        if (
          typeof error === 'object' &&
          error !== null &&
          'code' in error &&
          error.code === 11000
        ) {
          sendError(
            response,
            409,
            ErrorCodes.Conflict,
            'You are already a household member',
          );
          return;
        }
        throw error;
      }

      const household = await HouseholdModel.findById(invitation.householdId);
      response.status(200).json({
        data: household
          ? {
              id: household.id,
              name: household.name,
              ownerId: household.ownerId.toString(),
              role: HouseholdRole.Member,
              createdAt: household.createdAt.toISOString(),
            }
          : null,
      });
    } catch (error) {
      next(error);
    }
  },
);

export const householdRouter = router;
