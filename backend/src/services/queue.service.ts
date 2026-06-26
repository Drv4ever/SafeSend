import { Queue, Worker, Job } from 'bullmq';
import IORedis from 'ioredis';
import { prisma } from '../config/db.js';
import { simulatedWalletProvider } from './payment-provider.js';
import { socketService } from './socket.service.js';

const redisHost = process.env.REDIS_HOST || 'localhost';
const redisPort = Number(process.env.REDIS_PORT) || 6380;

export const redisConnection = new IORedis({
  host: redisHost,
  port: redisPort,
  maxRetriesPerRequest: null, // Required by BullMQ
});

// Create Queue
export const transferQueue = new Queue('transferQueue', {
  connection: redisConnection as any,
  defaultJobOptions: {
    removeOnComplete: true,
    removeOnFail: true,
  },
});

/**
   Add a delayed settlement job to BullMQ.
   Delay defaults to 60 seconds (60000ms).
 */
export async function queueSettleJob(txId: string, delayMs = 60000): Promise<string> {
  const job = await transferQueue.add(
    'settleTransfer',
    { txId },
    { delay: delayMs }
  );
  if (!job.id) {
    throw new Error('Failed to generate BullMQ job ID');
  }
  return job.id;
}

/**
   Cancels (removes) a queued job.
 */
export async function removeQueuedJob(jobId: string): Promise<void> {
  const job = await transferQueue.getJob(jobId);
  if (job) {
    await job.remove();
  }
}

export const transferWorker = new Worker(
  'transferQueue',
  async (job: Job) => {
    const { txId } = job.data;
    console.log(`[Worker] Processing delayed settlement for transaction: ${txId}`);

    try {
      // 1. Fetch transaction status under lock
      const txStatus = await prisma.$transaction(async (tx) => {
        const transactions = await tx.$queryRaw<any[]>`
          SELECT status FROM "Transaction" 
          WHERE id = ${txId} 
          FOR UPDATE
        `;
        return transactions && transactions.length > 0 ? transactions[0].status : null;
      });

      if (!txStatus) {
        console.warn(`[Worker] Transaction ${txId} not found`);
        return;
      }

      if (txStatus === 'PENDING') {
        // Auto-capture after 60s
        await simulatedWalletProvider.capture(txId);
        console.log(`[Worker] Successfully auto-captured transaction: ${txId}`);
      } else if (txStatus === 'REQUIRES_APPROVAL') {
        // Auto-expire after 24h
        await simulatedWalletProvider.release(txId, 'EXPIRED', 'Nominee approval expired');
        console.log(`[Worker] Successfully auto-expired transaction: ${txId}`);
      } else {
        console.log(`[Worker] Transaction ${txId} is in status ${txStatus}. No-op.`);
        return;
      }

      // 2. Fetch updated transaction details to push via Socket.io
      const updatedTx = await prisma.transaction.findUnique({
        where: { id: txId },
        include: {
          sender: { select: { id: true, name: true, email: true } },
          receiver: { select: { id: true, name: true, email: true } },
        },
      });

      if (updatedTx) {
        socketService.emitToUsers(
          [updatedTx.senderId, updatedTx.receiverId],
          'transfer:resolved',
          { transaction: updatedTx }
        );
      }
    } catch (error: any) {
      console.error(`[Worker] Failed to process transaction ${txId}:`, error.message);
      // Attempt to mark transaction as failed if it wasn't due to not found
      if (error.message !== 'Transaction not found') {
        try {
          await prisma.transaction.update({
            where: { id: txId },
            data: {
              status: 'EXPIRED',
              reason: `Settlement worker error: ${error.message}`,
              resolvedAt: new Date(),
            },
          });
        } catch (dbErr) {
          console.error(`[Worker] Failed to mark transaction as failed:`, dbErr);
        }
      }
    }
  },
  {
    connection: redisConnection as any,
    concurrency: 5,
  }
);

transferWorker.on('failed', (job, err) => {
  console.error(`[Worker] Job ${job?.id} failed with error:`, err);
});
