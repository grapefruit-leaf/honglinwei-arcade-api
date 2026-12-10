import { createHmac } from 'node:crypto';
import type { Account, Ticket } from '@honglinwei/arcade-core';
import type { Context } from './types.ts';
import { requiredEnv } from './validate.ts';

const TICKET_LIFETIME_MS = 30 * 1000;
const TICKET_SECRET = requiredEnv('TICKET_SECRET');

function signTicket(user: Account | null): string {
  const ticket: Ticket = { user, expiresAt: Date.now() + TICKET_LIFETIME_MS };
  const payload = Buffer.from(JSON.stringify(ticket)).toString('base64url');
  return `${payload}.${createHmac('sha256', TICKET_SECRET).update(payload).digest('base64url')}`;
}

const ticket = (_: unknown, __: unknown, { user }: Context) =>
  signTicket(user && { id: user.id, username: user.username });

export const ticketTypeDefs = /* GraphQL */ `
  extend type Mutation {
    "A ticket for the realtime service, valid for 30 seconds. Logged-out visitors get one that can only watch."
    ticket: String!
  }
`;

export const ticketResolvers = { Mutation: { ticket } };
