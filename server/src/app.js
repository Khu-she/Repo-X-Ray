import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import cookieParser from 'cookie-parser';
import { env } from './config/env.js';
import { getDBStatus } from './config/db.js';
import { errorHandler, notFoundHandler } from './middleware/errorHandler.js';
import authRoutes from './routes/auth.js';
import repoRoutes from './routes/repos.js';
import analyticsRoutes from './routes/analytics.js';
import webhookRoutes from './routes/webhooks.js';
import chatRoutes from './routes/chat.js';

/**
 * Builds and configures the Express application instance.
 * Exported separately from index.js so tests can exercise routes without opening a live DB/port.
 */
export function createApp() {
  const app = express();

  // Required behind Render/Railway reverse proxies so secure cookies work properly
  if (env.nodeEnv === 'production') {
    app.set('trust proxy', 1);
  }

  // Security headers and CORS configured for credentialed cookie-based auth
  app.use(helmet());
  app.use(
    cors({
      origin: env.clientUrl,
      credentials: true,
    })
  );

  // Preserve raw JSON bytes for GitHub webhook X-Hub-Signature-256 verification
  app.use(
    express.json({
      limit: '1mb',
      verify: (req, _res, buf) => {
        req.rawBody = buf;
      },
    })
  );
  app.use(cookieParser());

  // Health check endpoint for monitoring and local verification
  app.get('/api/health', (_req, res) => {
    res.json({
      success: true,
      status: 'ok',
      db: getDBStatus(),
      uptimeSeconds: Math.floor(process.uptime()),
    });
  });

  // Feature routes
  app.use('/api/auth', authRoutes);
  app.use('/api/repos', repoRoutes);
  app.use('/api/repos', analyticsRoutes);
  app.use('/api/webhooks', webhookRoutes);
  app.use('/api/chat', chatRoutes);

  // 404 & centralized error handling
  app.use(notFoundHandler);
  app.use(errorHandler);

  return app;
}

export const app = createApp();
