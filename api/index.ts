import type { IncomingMessage, ServerResponse } from 'node:http';
import { createApp } from '../apps/api/src/app';
import { assertEnv } from '../apps/api/src/config/env';
import dbConnect, { ensureDatabaseCollections } from '../apps/api/lib/mongodb';

const app = createApp();
let appReady: Promise<void> | undefined;

const connectDatabase = () => {
  if (!appReady) {
    appReady = Promise.resolve().then(() => {
      // Vercel does not execute apps/api/src/index.ts, so enforce the same
      // production requirements here as the long-running API server.
      assertEnv();
    }).then(() => dbConnect()).then(() => ensureDatabaseCollections());
  }
  return appReady;
};

export default async function handler(request: IncomingMessage, response: ServerResponse) {
  try {
    await connectDatabase();
    app(request, response);
  } catch (error) {
    appReady = undefined;
    const message = error instanceof Error ? error.message : 'Database connection failed';
    response.statusCode = 503;
    response.setHeader('content-type', 'application/json');
    response.end(JSON.stringify({ message: 'KhmerCraft API is temporarily unavailable', detail: message }));
  }
}
