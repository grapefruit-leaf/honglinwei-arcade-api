import { z } from 'zod';
import { db } from './db.ts';
import { parse } from './validate.ts';

const highScoreArgs = z.object({ limit: z.int().min(1, 'limit goes from 1 to 50').max(50, 'limit goes from 1 to 50') });

const winners = [
  { $match: { status: 'finished', winner: { $ne: null } } },
  { $project: { _id: 0, player: { $arrayElemAt: ['$players', '$winner'] } } },
];

function highScores(_: unknown, args: unknown) {
  const { limit } = parse(highScoreArgs, args);
  return db.games
    .aggregate([
      ...winners,
      { $unionWith: { coll: db.liarsDiceGames.collectionName, pipeline: winners } },
      { $match: { 'player.id': { $ne: null } } },
      { $group: { _id: '$player.id', username: { $first: '$player.username' }, wins: { $sum: 1 } } },
      { $sort: { wins: -1, username: 1 } },
      { $limit: limit },
    ])
    .toArray();
}

export const highScoreTypeDefs = /* GraphQL */ `
  type HighScore {
    username: String!
    wins: Int!
  }

  extend type Query {
    "The players with the most Battleship and Liar's Dice wins, most first. The computer's wins don't count."
    highScores(limit: Int = 10): [HighScore!]!
  }
`;

export const highScoreResolvers = { Query: { highScores } };
