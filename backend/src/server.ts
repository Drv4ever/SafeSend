import http from 'http';
import { Server } from 'socket.io';
import app from './app.js';
import { env } from './config/env.js';
import { prisma } from './config/db.js';
import {
  reconcileStaleTransactions,
  redisConnection,
  startReconciliationLoop,
  transferQueue,
  transferWorker,
} from './services/queue.service.js';
import { socketService } from './services/socket.service.js';

const server = http.createServer(app);

const io = new Server(server, {
  cors: {
    origin: '*', // We can restrict this in production
    methods: ['GET', 'POST'],
  },
});

socketService.init(io);

let stopReconciliation: (() => void) | null = null;

server.listen(env.PORT, () => {
  console.log(`Server is running on port ${env.PORT}`);
  // Recover any holds whose settlement window elapsed while the server or Redis was down
  reconcileStaleTransactions().catch((err) => {
    console.error('[Reconciler] Startup sweep failed:', err?.message || err);
  });
  stopReconciliation = startReconciliationLoop(60_000);
});

async function shutdown(signal: string) {
  console.log(`[Server] Received ${signal}. Shutting down gracefully...`);
  stopReconciliation?.();
  socketService.shutdown();
  await Promise.allSettled([
    transferWorker.close(),
    transferQueue.close(),
    redisConnection.quit(),
    prisma.$disconnect(),
  ]);
  server.close(() => {
    process.exit(0);
  });
}

process.on('SIGTERM', () => void shutdown('SIGTERM'));
process.on('SIGINT', () => void shutdown('SIGINT'));
