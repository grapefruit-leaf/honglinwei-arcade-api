import {
  BOARD_SIZE,
  createRandomBoard,
  hideShips,
  isGameComplete,
  isSunk,
  isValidShot,
  shipAt,
  updateBoard,
} from '@honglinwei/arcade-core';
import type { Filter, Sort } from 'mongodb';
import { z } from 'zod';
import { requireUser } from '../auth.ts';
import { db, nextId } from '../db.ts';
import type { Context, GameDocument, GameStatus, GameSummaryDocument, Player } from '../types.ts';
import { fail, gameParams, parse } from '../validate.ts';
import { chooseShot } from './ai.ts';

const AI_PLAYER: Player = { id: null, username: 'Computer' };
const LIST_LIMIT = 20;

const newGameBody = z.object({
  opponent: z.enum(['human', 'ai'], { error: 'opponent must be "human" or "ai"' }).default('human'),
});

const coordinate = z
  .int('x and y must be whole numbers')
  .min(0, `x and y go from 0 to ${BOARD_SIZE - 1}`)
  .max(BOARD_SIZE - 1, `x and y go from 0 to ${BOARD_SIZE - 1}`);

const shotBody = z.object({ x: coordinate, y: coordinate });

function seatOf(game: GameSummaryDocument, userId: number | undefined): number {
  return game.players.findIndex((player) => player.id === userId);
}

function toSummary(game: GameSummaryDocument) {
  return {
    id: game._id,
    status: game.status,
    ai: game.ai,
    players: game.players,
    turn: game.turn,
    winner: game.winner,
    createdAt: game.createdAt.toISOString(),
    updatedAt: game.updatedAt.toISOString(),
  };
}

function toGame(game: GameDocument, userId: number | undefined) {
  const summary = toSummary(game);
  const seat = seatOf(game, userId);
  const finished = game.status === 'finished';
  if (seat === -1 && !finished) return summary;
  return {
    ...summary,
    players: game.players.map((player, index) => ({
      ...player,
      board: finished || index === seat ? game.boards[index] : hideShips(game.boards[index]),
    })),
  };
}

function findSummaries(filter: Filter<GameDocument>, sort: Sort, limit = 0): Promise<GameSummaryDocument[]> {
  return db.games.find<GameSummaryDocument>(filter, { projection: { boards: 0 }, sort, limit }).toArray();
}

async function battleshipGames(_: unknown, __: unknown, { user }: Context) {
  const userId = user?.id;
  const notMine: Filter<GameDocument> = userId === undefined ? {} : { 'players.id': { $ne: userId } };
  const [waiting, mine, finished] = await Promise.all([
    findSummaries({ status: 'waiting', ...notMine }, { createdAt: -1 }, LIST_LIMIT),
    userId === undefined ? [] : findSummaries({ 'players.id': userId }, { updatedAt: -1 }),
    findSummaries({ status: 'finished', ...notMine }, { updatedAt: -1 }, LIST_LIMIT),
  ]);
  return {
    waiting: waiting.map(toSummary),
    mine: mine.map(toSummary),
    finished: finished.map(toSummary),
  };
}

async function createBattleshipGame(_: unknown, args: unknown, context: Context) {
  const user = requireUser(context);
  const ai = parse(newGameBody, args).opponent === 'ai';
  const creator: Player = { id: user.id, username: user.username };
  const now = new Date();
  const game: GameDocument = {
    _id: await nextId('games'),
    status: ai ? 'playing' : 'waiting',
    ai,
    players: ai ? [creator, AI_PLAYER] : [creator],
    boards: [createRandomBoard(), createRandomBoard()],
    turn: ai ? 0 : null,
    winner: null,
    version: 0,
    createdAt: now,
    updatedAt: now,
  };
  await db.games.insertOne(game);
  return toGame(game, user.id);
}

async function battleshipGame(_: unknown, args: unknown, { user }: Context) {
  const game = await db.games.findOne({ _id: parse(gameParams, args).id });
  if (!game) fail(404, 'Game not found');
  if (game.status !== 'finished') {
    if (!user) fail(401, 'Log in to see a game before it is over');
    if (game.status === 'playing' && seatOf(game, user.id) === -1) {
      fail(403, 'Only the two players can see a game in progress');
    }
  }
  return toGame(game, user?.id);
}

async function joinBattleshipGame(_: unknown, args: unknown, context: Context) {
  const user = requireUser(context);
  const { id } = parse(gameParams, args);
  const game = await db.games.findOne({ _id: id });
  if (!game) fail(404, 'Game not found');
  if (game.players[0].id === user.id) fail(409, 'You can’t join your own game');
  if (game.status !== 'waiting') fail(409, 'This game already has two players');
  const joined = await db.games.findOneAndUpdate(
    { _id: id, status: 'waiting' },
    {
      $push: { players: { id: user.id, username: user.username } },
      $set: { status: 'playing', turn: 0, updatedAt: new Date() },
      $inc: { version: 1 },
    },
    { returnDocument: 'after' },
  );
  if (!joined) fail(409, 'This game already has two players');
  return toGame(joined, user.id);
}

async function fireShot(_: unknown, args: unknown, context: Context) {
  const user = requireUser(context);
  const { id } = parse(gameParams, args);
  const { x, y } = parse(shotBody, args);
  const game = await db.games.findOne({ _id: id });
  if (!game) fail(404, 'Game not found');
  const seat = seatOf(game, user.id);
  if (seat === -1) fail(403, 'Only the two players can fire in this game');
  if (game.status === 'waiting') fail(409, 'The game starts when a second player joins');
  if (game.status === 'finished') fail(409, 'This game is over');
  if (game.turn !== seat) fail(409, 'It’s not your turn');

  const opponent = 1 - seat;
  const boards = [...game.boards];
  if (!isValidShot(boards[opponent], x, y)) fail(409, 'You already fired at that square');

  boards[opponent] = updateBoard(boards[opponent], x, y);
  let status: GameStatus = 'playing';
  let turn: number | null = opponent;
  let winner: number | null = null;
  if (isGameComplete(boards[opponent])) {
    status = 'finished';
    turn = null;
    winner = seat;
  } else if (game.ai) {
    const reply = chooseShot(boards[seat]);
    boards[seat] = updateBoard(boards[seat], reply.x, reply.y);
    turn = seat;
    if (isGameComplete(boards[seat])) {
      status = 'finished';
      turn = null;
      winner = opponent;
    }
  }

  const updated = await db.games.findOneAndUpdate(
    { _id: id, version: game.version },
    { $set: { boards, status, turn, winner, updatedAt: new Date() }, $inc: { version: 1 } },
    { returnDocument: 'after' },
  );
  if (!updated) fail(409, 'The game changed before your shot landed. Reload and try again.');

  const ship = shipAt(boards[opponent], x, y);
  const shot = { x, y, hit: ship !== undefined, sunk: ship && isSunk(boards[opponent], ship) ? ship.name : null };
  return { shot, game: toGame(updated, user.id) };
}

export const battleshipTypeDefs = /* GraphQL */ `
  type Coordinate {
    x: Int!
    y: Int!
  }

  type Ship {
    name: String!
    cells: [Coordinate!]!
  }

  type Shot {
    x: Int!
    y: Int!
    hit: Boolean!
  }

  "x is the column and y the row, 0 to 9."
  type Board {
    ships: [Ship!]!
    shots: [Shot!]!
  }

  "id is null for the computer. board is null where you may not see it."
  type BattleshipPlayer {
    id: Int
    username: String!
    board: Board
  }

  "players are in seat order (seat 0 created the game), and turn and winner are seats."
  type BattleshipGame {
    id: Int!
    status: GameStatus!
    ai: Boolean!
    players: [BattleshipPlayer!]!
    turn: Int
    winner: Int
    createdAt: String!
    updatedAt: String!
  }

  "The lobby: games waiting for a second player (not yours), every game you play in, and recently finished games."
  type BattleshipGames {
    waiting: [BattleshipGame!]!
    mine: [BattleshipGame!]!
    finished: [BattleshipGame!]!
  }

  type ShotResult {
    x: Int!
    y: Int!
    hit: Boolean!
    sunk: String
  }

  type FireResult {
    shot: ShotResult!
    game: BattleshipGame!
  }

  extend type Query {
    battleshipGames: BattleshipGames!
    battleshipGame(id: ID!): BattleshipGame!
  }

  extend type Mutation {
    "opponent is human (the default) or ai. With ai the computer joins right away and the game starts."
    createBattleshipGame(opponent: String): BattleshipGame!
    joinBattleshipGame(id: ID!): BattleshipGame!
    "Against the computer, it fires back in the same request."
    fireShot(id: ID!, x: Int!, y: Int!): FireResult!
  }
`;

export const battleshipResolvers = {
  Query: { battleshipGames, battleshipGame },
  Mutation: { createBattleshipGame, joinBattleshipGame, fireShot },
};
