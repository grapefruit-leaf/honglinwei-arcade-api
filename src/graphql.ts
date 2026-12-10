import { NoSchemaIntrospectionCustomRule } from 'graphql';
import { createSchema, createYoga, type Plugin } from 'graphql-yoga';
import { authResolvers, authTypeDefs } from './auth.ts';
import { battleshipResolvers, battleshipTypeDefs } from './battleship/games.ts';
import { chatResolvers, chatTypeDefs } from './chat.ts';
import { highScoreResolvers, highScoreTypeDefs } from './highScores.ts';
import { liarsDiceResolvers, liarsDiceTypeDefs } from './liarsDice/games.ts';
import { ticketResolvers, ticketTypeDefs } from './tickets.ts';
import type { Context } from './types.ts';

const production = process.env.NODE_ENV === 'production';

const rootTypeDefs = /* GraphQL */ `
  enum GameStatus {
    waiting
    playing
    finished
  }

  type Query
  type Mutation
`;

const noIntrospection: Plugin = {
  onValidate: ({ addValidationRule }) => addValidationRule(NoSchemaIntrospectionCustomRule),
};

export const yoga = createYoga<Context>({
  schema: createSchema<Context>({
    typeDefs: [
      rootTypeDefs,
      authTypeDefs,
      ticketTypeDefs,
      battleshipTypeDefs,
      liarsDiceTypeDefs,
      highScoreTypeDefs,
      chatTypeDefs,
    ],
    resolvers: [
      authResolvers,
      ticketResolvers,
      battleshipResolvers,
      liarsDiceResolvers,
      highScoreResolvers,
      chatResolvers,
    ],
  }),
  graphiql: !production,
  plugins: production ? [noIntrospection] : [],
  logging: 'warn',
});
