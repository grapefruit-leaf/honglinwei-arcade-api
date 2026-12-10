import { Hono } from 'hono';
import { HTTPException } from 'hono/http-exception';
import { logger } from 'hono/logger';
import { isService, session } from './auth.ts';
import { yoga } from './graphql.ts';
import type { AppEnv } from './types.ts';

export const app = new Hono<AppEnv>();

app.use(logger());

app.get('/', (c) => c.json({ name: 'arcade-api', status: 'ok' }, 200));

app.use('/graphql', session);
app.on(['GET', 'POST'], '/graphql', (c) =>
  yoga.fetch(c.req.raw, {
    user: c.get('user'),
    tokenHash: c.get('tokenHash'),
    service: isService(c.req.header('X-Service-Secret')),
  }),
);

app.notFound((c) => c.json({ error: 'Not found' }, 404));

app.onError((error, c) => {
  if (error instanceof HTTPException) return c.json({ error: error.message }, error.status);
  console.error(error);
  return c.json({ error: 'Something went wrong on the server' }, 500);
});
