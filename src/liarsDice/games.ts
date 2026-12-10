import { MAX_PLAYERS, MIN_PLAYERS, type LiarsDiceGame, type Reveal } from '@honglinwei/arcade-core';
import type { Filter, Sort } from 'mongodb';
import { requireService, requireUser } from '../auth.ts';
import { db, nextId } from '../db.ts';
import type { Context, LiarsDiceGameDocument } from '../types.ts';
import { fail, gameParams, parse } from '../validate.ts';

const LIST_LIMIT = 20;

function toGame(game: LiarsDiceGameDocument): LiarsDiceGame & { createdAt: string; updatedAt: string } {
  return {
    id: game._id,
    status: game.status,
    players: game.players,
    winner: game.winner,
    reveals: game.reveals,
    createdAt: game.createdAt.toISOString(),
    updatedAt: game.updatedAt.toISOString(),
  };
}

function findGames(filter: Filter<LiarsDiceGameDocument>, sort: Sort, limit = 0): Promise<LiarsDiceGameDocument[]> {
  return db.liarsDiceGames.find(filter, { sort, limit }).toArray();
}

async function findGame(args: unknown): Promise<LiarsDiceGameDocument> {
  const game = await db.liarsDiceGames.findOne({ _id: parse(gameParams, args).id });
  if (!game) fail(404, 'Game not found');
  return game;
}

async function liarsDiceGames(_: unknown, __: unknown, { user }: Context) {
  const notMine: Filter<LiarsDiceGameDocument> = user ? { 'players.id': { $ne: user.id } } : {};
  const [waiting, mine, playing, finished] = await Promise.all([
    findGames({ status: 'waiting', ...notMine }, { createdAt: -1 }, LIST_LIMIT),
    user ? findGames({ 'players.id': user.id }, { updatedAt: -1 }) : [],
    findGames({ status: 'playing', ...notMine }, { updatedAt: -1 }, LIST_LIMIT),
    findGames({ status: 'finished', ...notMine }, { updatedAt: -1 }, LIST_LIMIT),
  ]);
  return {
    waiting: waiting.map(toGame),
    mine: mine.map(toGame),
    playing: playing.map(toGame),
    finished: finished.map(toGame),
  };
}

async function liarsDiceGame(_: unknown, args: unknown) {
  return toGame(await findGame(args));
}

async function createLiarsDiceGame(_: unknown, __: unknown, context: Context) {
  const user = requireUser(context);
  const now = new Date();
  const game: LiarsDiceGameDocument = {
    _id: await nextId('liarsDiceGames'),
    status: 'waiting',
    players: [{ id: user.id, username: user.username }],
    winner: null,
    reveals: [],
    createdAt: now,
    updatedAt: now,
  };
  await db.liarsDiceGames.insertOne(game);
  return toGame(game);
}

async function joinLiarsDiceGame(_: unknown, args: unknown, context: Context) {
  const user = requireUser(context);
  const game = await findGame(args);
  if (game.players.some((player) => player.id === user.id)) fail(409, 'You’re already in this game');
  if (game.status !== 'waiting') fail(409, 'This game has already started');
  if (game.players.length >= MAX_PLAYERS) fail(409, `This game is full. It has ${MAX_PLAYERS} players.`);
  const joined = await db.liarsDiceGames.findOneAndUpdate(
    { _id: game._id, status: 'waiting', [`players.${MAX_PLAYERS - 1}`]: { $exists: false } },
    { $push: { players: { id: user.id, username: user.username } }, $set: { updatedAt: new Date() } },
    { returnDocument: 'after' },
  );
  if (!joined) fail(409, 'This game started or filled up before you joined');
  return toGame(joined);
}

async function startLiarsDiceGame(_: unknown, args: { playerIds: number[] }, context: Context) {
  requireService(context);
  const game = await findGame(args);
  if (game.status !== 'waiting') fail(409, 'This game has already started');
  const players = game.players.filter((player) => args.playerIds.includes(player.id));
  if (players.length < MIN_PLAYERS) fail(409, `A game needs at least ${MIN_PLAYERS} players`);
  const started = await db.liarsDiceGames.findOneAndUpdate(
    { _id: game._id, status: 'waiting' },
    { $set: { status: 'playing', players, updatedAt: new Date() } },
    { returnDocument: 'after' },
  );
  if (!started) fail(409, 'This game has already started');
  return toGame(started);
}

async function finishLiarsDiceGame(_: unknown, args: { winner: number | null; reveals: Reveal[] }, context: Context) {
  requireService(context);
  const game = await findGame(args);
  if (game.status === 'finished') return toGame(game);
  if (game.status === 'waiting') fail(409, 'This game hasn’t started');
  if (args.winner !== null && !game.players[args.winner]) fail(400, 'winner must be a seat in this game');
  await db.liarsDiceGames.updateOne(
    { _id: game._id, status: 'playing' },
    { $set: { status: 'finished', winner: args.winner, reveals: args.reveals, updatedAt: new Date() } },
  );
  return toGame(await findGame(args));
}

async function endInterruptedLiarsDiceGames(_: unknown, { keep }: { keep: number[] }, context: Context) {
  requireService(context);
  const { modifiedCount } = await db.liarsDiceGames.updateMany(
    { status: 'playing', _id: { $nin: keep } },
    { $set: { status: 'finished', winner: null, updatedAt: new Date() } },
  );
  return modifiedCount;
}

export const liarsDiceTypeDefs = /* GraphQL */ `
  type LiarsDicePlayer {
    id: Int!
    username: String!
  }

  type Bid {
    quantity: Int!
    face: Int!
  }

  "One challenge. Seats index the game's players, and dice holds every player's dice by seat."
  type Reveal {
    bid: Bid!
    bidder: Int!
    challenger: Int!
    count: Int!
    loser: Int!
    dice: [[Int!]!]!
  }

  "players are in seat order. The dice of a game in progress only live in the realtime service, never here."
  type LiarsDiceGame {
    id: Int!
    status: GameStatus!
    players: [LiarsDicePlayer!]!
    "A seat. Null until the game ends, or if it ended without a winner."
    winner: Int
    "Every challenge, saved when the game ends."
    reveals: [Reveal!]!
    createdAt: String!
    updatedAt: String!
  }

  "The lobby: every game you're in, and the waiting, running and recently finished games you're not."
  type LiarsDiceGames {
    waiting: [LiarsDiceGame!]!
    mine: [LiarsDiceGame!]!
    playing: [LiarsDiceGame!]!
    finished: [LiarsDiceGame!]!
  }

  input BidInput {
    quantity: Int!
    face: Int!
  }

  input RevealInput {
    bid: BidInput!
    bidder: Int!
    challenger: Int!
    count: Int!
    loser: Int!
    dice: [[Int!]!]!
  }

  extend type Query {
    liarsDiceGames: LiarsDiceGames!
    liarsDiceGame(id: ID!): LiarsDiceGame!
  }

  extend type Mutation {
    createLiarsDiceGame: LiarsDiceGame!
    joinLiarsDiceGame(id: ID!): LiarsDiceGame!
    "Realtime service only. Keeps the players in playerIds, in seat order, and starts the game."
    startLiarsDiceGame(id: ID!, playerIds: [Int!]!): LiarsDiceGame!
    "Realtime service only. Saving a game that is already finished changes nothing, so the service can retry."
    finishLiarsDiceGame(id: ID!, winner: Int, reveals: [RevealInput!]!): LiarsDiceGame!
    "Realtime service only. After a restart, ends without a winner the running games not in keep, and says how many."
    endInterruptedLiarsDiceGames(keep: [Int!]!): Int!
  }
`;

export const liarsDiceResolvers = {
  Query: { liarsDiceGames, liarsDiceGame },
  Mutation: {
    createLiarsDiceGame,
    joinLiarsDiceGame,
    startLiarsDiceGame,
    finishLiarsDiceGame,
    endInterruptedLiarsDiceGames,
  },
};
