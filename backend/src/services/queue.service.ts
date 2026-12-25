import { Queue, Worker, Job } from 'bullmq';
import { Redis } from 'ioredis';
import { env } from '../config/env.js';
import {
  processSettlementJob,
  reconcileStaleTransactions,
  startReconciliationLoop,
  type SettlementOutcome,
} from './settlement.service.js';

export { processSettlementJob, reconcileStaleTransactions, startReconciliationLoop, type SettlementOutcome };
//  reddis connecting 
export const redisConnection = env.REDIS_URL
  ? new Redis(env.REDIS_URL, {
      maxRetriesPerRequest: null, // Required by BullMQ
    })
  : new Redis({
      host: env.REDIS_HOST,
      port: env.REDIS_PORT,
      maxRetriesPerRequest: null, // Required by BullMQ
    });

// Create Queue with exponential backoff retries and retained failed jobs (DLQ inspection)
export const transferQueue = new Queue('transferQueue', {
  connection: redisConnection as any,
  defaultJobOptions: {
    attempts: 3,
    backoff: {
      type: 'exponential',
      delay: 2000,
    },
    removeOnComplete: true,
    removeOnFail: false,
  },
});

/**
 * Add a delayed settlement job to BullMQ.
 * Delay defaults to 60 seconds (60000ms).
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
 * Cancels (removes) a queued job.
 */
export async function removeQueuedJob(jobId: string): Promise<void> {
  const job = await transferQueue.getJob(jobId);
  if (job) {
    await job.remove();
  }
}
// create a worker 
export const transferWorker = new Worker(
  'transferQueue',
  async (job: Job) => {
    const { txId } = job.data;
    return await processSettlementJob(txId);
  },
  {
    connection: redisConnection as any,
    concurrency: 5,
  }
);

transferWorker.on('failed', (job, err) => {
  console.error(
    `[Worker] Job ${job?.id} (attempt ${job?.attemptsMade}/${job?.opts.attempts ?? 1}) failed:`,
    err.message
  );
});

 // exponential backoff 

 


// Failure ke baad retry karne se pehle wait karega.
// - First retry: 2 seconds.
// - Second retry: 4 seconds.
// Matlab retry delay exponentially increase hota hai.
