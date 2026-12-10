import { MAX_CHAT_LENGTH, type ChatMessage } from '@honglinwei/arcade-core';
import { z } from 'zod';
import { requireService, toUser } from './auth.ts';
import { db, nextId } from './db.ts';
import type { ChatMessageDocument, Context } from './types.ts';
import { fail, parse } from './validate.ts';

const historyArgs = z.object({
  limit: z.int().min(1, 'limit goes from 1 to 100').max(100, 'limit goes from 1 to 100'),
});

const postArgs = z.object({
  userId: z.int(),
  text: z
    .string()
    .trim()
    .min(1, 'Write a message first')
    .max(MAX_CHAT_LENGTH, `Messages can be at most ${MAX_CHAT_LENGTH} characters`),
});

function toMessage(message: ChatMessageDocument): ChatMessage {
  return {
    id: message._id,
    username: message.username,
    text: message.text,
    createdAt: message.createdAt.toISOString(),
  };
}

async function chatMessages(_: unknown, args: unknown) {
  const { limit } = parse(historyArgs, args);
  const latest = await db.chatMessages.find({}, { sort: { _id: -1 }, limit }).toArray();
  return latest.reverse().map(toMessage);
}

async function postChatMessage(_: unknown, args: unknown, context: Context) {
  requireService(context);
  const { userId, text } = parse(postArgs, args);
  const account = await db.users.findOne({ _id: userId });
  if (!account) fail(404, 'No user with this id');
  const message: ChatMessageDocument = {
    _id: await nextId('chatMessages'),
    userId,
    username: toUser(account).username,
    text,
    createdAt: new Date(),
  };
  await db.chatMessages.insertOne(message);
  return toMessage(message);
}

export const chatTypeDefs = /* GraphQL */ `
  type ChatMessage {
    id: Int!
    username: String!
    text: String!
    createdAt: String!
  }

  extend type Query {
    "The latest messages in the chat room, oldest first."
    chatMessages(limit: Int = 50): [ChatMessage!]!
  }

  extend type Mutation {
    "Realtime service only. Saves a message from a logged-in user."
    postChatMessage(userId: Int!, text: String!): ChatMessage!
  }
`;

export const chatResolvers = {
  Query: { chatMessages },
  Mutation: { postChatMessage },
};
