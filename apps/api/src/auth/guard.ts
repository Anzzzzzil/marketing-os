import type { FastifyReply, FastifyRequest } from 'fastify';
import { can, type Permission } from '@mos/shared';
import type { Actor, DataStore } from '../lib/types.ts';

export interface AuthContext {
  userId: string;
  token?: string;
}

export interface WorkspaceContext extends Actor {
  workspaceId: string;
  workspaceName: string;
  timezone: string;
}

declare module 'fastify' {
  interface FastifyRequest {
    auth?: AuthContext;
    workspace?: WorkspaceContext;
  }
}

export type Guards = ReturnType<typeof makeGuards>;

export function makeGuards(store: DataStore, opts: { demoMode: boolean }) {
  /** Identify the caller. 401 when there is no valid session. */
  async function requireUser(req: FastifyRequest, reply: FastifyReply) {
    const header = req.headers.authorization;
    const bearer = header?.startsWith('Bearer ') ? header.slice(7) : undefined;
    const demoHeader = req.headers['x-demo-user'];
    const demoUser = opts.demoMode && typeof demoHeader === 'string' ? demoHeader : undefined;

    const result = await store.authenticate({ bearer, demoUser });
    if (!result) {
      return reply.code(401).send({ error: 'unauthenticated', message: 'Sign in to continue.' });
    }
    req.auth = result;
  }

  /**
   * Require membership of the :workspaceId in the URL plus one of the given
   * permissions. Membership is looked up server-side on every request -
   * the client never tells us its role.
   */
  function requireWorkspace(...anyOf: Permission[]) {
    return async (req: FastifyRequest, reply: FastifyReply) => {
      if (!req.auth) return reply.code(401).send({ error: 'unauthenticated' });
      const workspaceId = (req.params as { workspaceId?: string }).workspaceId;
      if (!workspaceId || workspaceId.length > 64) return reply.code(400).send({ error: 'invalid_params' });
      const memberships = await store.memberships(req.auth.userId, req.auth.token);
      const membership = memberships.find((m) => m.workspaceId === workspaceId);
      if (!membership) {
        // 404, not 403, so outsiders can't probe which workspaces exist.
        return reply.code(404).send({ error: 'not_found', message: 'Workspace not found.' });
      }
      if (anyOf.length > 0 && !anyOf.some((p) => can(membership.role, p))) {
        return reply.code(403).send({ error: 'forbidden', message: 'Your role does not allow this action.' });
      }
      req.workspace = {
        ...req.auth, workspaceId, role: membership.role, workspaceName: membership.workspaceName, timezone: membership.timezone,
      };
    };
  }

  return { requireUser, requireWorkspace };
}
