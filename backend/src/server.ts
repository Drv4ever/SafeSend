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


  // Express  app is just a request handler function, not a network server.
  // Wrapping it with http.createServer(app) gives Socket.io access to the raw HTTP server's upgrade event so REST and WebSockets 
  // can run on the same port—and gives us clean graceful shutdown and testable app.ts separation."


  // SO SOCKET.IO SECRETLY HTTP SERVER PE HE CHALTA HAI THAT WHY WE RAP APP IN HTTP 
  // SO SOCEKT USE KARNE KE LIYE HE USEKO HTTP SE WRAP KAR RAH BAAKE KE LIYE EXPRESS KA SERVER USE KARNEGE 


  const server = http.createServer(app);
 
  //  INITIALIZE SOCKET.IO SERVER
  // WE PASS THE HPPT OBJECT SERVER WE CREATED ABOVE 
  const io = new Server(server, {
    cors: {
      origin: '*', // We can restrict this in production
      methods: ['GET', 'POST'],
    },
  });

  socketService.init(io);

  // he variable can hold either:
// - A function that takes no arguments and returns nothing.
// - null, meaning no reconciliation loop has been started yet.

  let stopReconciliation: (() => void) | null = null;
// -------------------------------------------------------------

  server.listen(env.PORT, () => {
    console.log(`Server is running on port ${env.PORT}`);
    // Recover any holds whose settlement window elapsed while the server or Redis was down
    reconcileStaleTransactions().catch((err) => {
      console.error('[Reconciler] Startup sweep failed:', err?.message || err);
    });
    stopReconciliation = startReconciliationLoop(60_000);
  });


//   // implemeting grace full shutdown 

//   What is graceful shutdown?

// Suppose you stop your backend while it is running.

// Your application may have:
// - Active HTTP requests.
// - Connected WebSocket clients.
// - Background workers.
// - Redis connections.
// - PostgreSQL connections.
// - Running reconciliation loops.
// If you terminate everything abruptly, some operations may be interrupted.

// Graceful shutdown means closing these resources in an orderly manner.

  let isShuttingDown = false;

  async function shutdown(signal: string) {
    if (isShuttingDown) return;
    isShuttingDown = true;

    console.log(`[Server] Received ${signal}. Shutting down gracefully...`);
    const forceExitTimer = setTimeout(() => {
      console.error('[Server] Forced exit after shutdown timeout.');
      process.exit(1);
    }, 10_000);
    forceExitTimer.unref?.();

    let hasErrors = false;

    try {
      stopReconciliation?.();
      // io.close() also closes the attached HTTP server
      await socketService.shutdown();

      const cleanupTasks = [
        { name: 'transferWorker', promise: transferWorker.close() },
        { name: 'transferQueue', promise: transferQueue.close() },
        { name: 'redisConnection', promise: redisConnection.quit() },
        { name: 'prisma', promise: prisma.$disconnect() },
      ];

      const results = await Promise.allSettled(cleanupTasks.map((t) => t.promise));
      results.forEach((result, idx) => {
        if (result.status === 'rejected') {
          hasErrors = true;
          console.error(`[Server] Failed to close ${cleanupTasks[idx].name}:`, result.reason);
        }
      });

      if (server.listening) {
        await new Promise<void>((resolve) => {
          server.close((err) => {
            if (err && (err as NodeJS.ErrnoException).code !== 'ERR_SERVER_NOT_RUNNING') {
              hasErrors = true;
              console.error('[Server] Error closing HTTP server:', err);
            }
            resolve();
          });
        });
      }
    } finally {
      clearTimeout(forceExitTimer);
      process.exit(hasErrors ? 1 : 0);
    }
  }

  process.on('SIGTERM', () => void shutdown('SIGTERM'));
  process.on('SIGINT', () => void shutdown('SIGINT'));
