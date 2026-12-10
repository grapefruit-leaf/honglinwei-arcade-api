import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import bcrypt from 'bcrypt';
import { createMiddleware } from 'hono/factory';
import { MongoServerError } from 'mongodb';
import { z } from 'zod';
import { db, nextId } from './db.ts';
import type { AppEnv, Context, User, UserDocument } from './types.ts';
import { fail, parse, requiredEnv } from './validate.ts';

const SALT_ROUNDS = 10;
const SESSION_LIFETIME_MS = 7 * 24 * 60 * 60 * 1000;
const DUPLICATE_KEY_ERROR = 11000;

const email = z.string().trim().toLowerCase().max(254, 'Email is too long').email('Enter a valid email address');

const signupBody = z.object({
  email,
  password: z
    .string()
    .min(8, 'Password must be at least 8 characters')
    .max(72, 'Password must be at most 72 characters'),
});

const loginBody = z.object({
  email,
  password: z.string().min(1, 'Enter your password'),
});

function hashToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

export function toUser(account: UserDocument): User {
  return { id: account._id, email: account.email, username: account.email.split('@')[0] };
}

export const session = createMiddleware<AppEnv>(async (c, next) => {
  const token = c.req.header('Authorization')?.match(/^Bearer (\S+)$/)?.[1];
  const tokenHash = token ? hashToken(token) : null;
  const activeSession = tokenHash
    ? await db.sessions.findOne({ _id: tokenHash, expiresAt: { $gt: new Date() } })
    : null;
  const account = activeSession ? await db.users.findOne({ _id: activeSession.userId }) : null;
  c.set('user', account ? toUser(account) : null);
  c.set('tokenHash', account ? tokenHash : null);
  await next();
});

export function requireUser(context: Context): User {
  if (!context.user) fail(401, 'Log in first');
  return context.user;
}

const serviceSecretHash = createHash('sha256').update(requiredEnv('SERVICE_SECRET')).digest();

export function isService(secret: string | undefined): boolean {
  return secret !== undefined && timingSafeEqual(createHash('sha256').update(secret).digest(), serviceSecretHash);
}

export function requireService(context: Context): void {
  if (!context.service) fail(403, 'Only the realtime service can do this');
}

async function signup(_: unknown, args: unknown) {
  const { email, password } = parse(signupBody, args);
  const account: UserDocument = {
    _id: await nextId('users'),
    email,
    passwordHash: await bcrypt.hash(password, SALT_ROUNDS),
    createdAt: new Date(),
  };
  try {
    await db.users.insertOne(account);
  } catch (error) {
    if (error instanceof MongoServerError && error.code === DUPLICATE_KEY_ERROR) {
      fail(409, 'An account with this email already exists');
    }
    throw error;
  }
  return toUser(account);
}

async function login(_: unknown, args: unknown) {
  const { email, password } = parse(loginBody, args);
  const account = await db.users.findOne({ email });
  if (!account || !(await bcrypt.compare(password, account.passwordHash))) {
    fail(401, 'Wrong email or password');
  }
  const token = randomBytes(32).toString('base64url');
  await db.sessions.insertOne({
    _id: hashToken(token),
    userId: account._id,
    expiresAt: new Date(Date.now() + SESSION_LIFETIME_MS),
  });
  return { token, user: toUser(account) };
}

async function logout(_: unknown, __: unknown, { tokenHash }: Context) {
  if (!tokenHash) fail(401, 'Log in first');
  await db.sessions.deleteOne({ _id: tokenHash });
  return true;
}

const me = (_: unknown, __: unknown, context: Context) => requireUser(context);

export const authTypeDefs = /* GraphQL */ `
  "username is the part of the email before the @."
  type User {
    id: Int!
    email: String!
    username: String!
  }

  type Session {
    token: String!
    user: User!
  }

  extend type Query {
    me: User!
  }

  extend type Mutation {
    signup(email: String!, password: String!): User!
    "Send the token back as Authorization: Bearer <token>. It lasts 7 days."
    login(email: String!, password: String!): Session!
    logout: Boolean!
  }
`;

export const authResolvers = {
  Query: { me },
  Mutation: { signup, login, logout },
};
