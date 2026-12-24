import cors from 'cors';
import express from 'express';
import { pinoHttp } from 'pino-http';
import { API_VERSION } from '@grocery/shared';
import { logger } from './config/logger.js';
import { errorHandler, notFound } from './middleware/error-handler.js';
import { healthRouter } from './routes/health.routes.js';
import { authRouter } from './routes/auth.routes.js';
import { householdRouter } from './routes/household.routes.js';
import { syncRouter } from './routes/sync.routes.js';

export const app = express();

app.disable('x-powered-by');
app.use(pinoHttp({ logger }));
app.use(cors());
app.use(express.json({ limit: '1mb' }));
app.use(`/api/${API_VERSION}/health`, healthRouter);
app.use(`/api/${API_VERSION}/auth`, authRouter);
app.use(`/api/${API_VERSION}`, householdRouter);
app.use(`/api/${API_VERSION}`, syncRouter);
app.use(notFound);
app.use(errorHandler);
