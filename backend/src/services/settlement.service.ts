import { prisma } from '../config/db.js';
import { simulatedWalletProvider } from './payment-provider.js';
import { socketService } from './socket.service.js';

export type SettlementOutcome =
  | { outcome: 'captured' }
  | { outcome: 'expired' }
  | { outcome: 'not_found' }
  | { outcome: 'noop'; status?: string };

function isStateTransitionConflict(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error);
  return (
    message.includes('Transaction cannot be captured in status') ||
    message.includes('Transaction cannot be released in status')
  );
}

/**
 * Executes settlement or expiration for a transaction safely and idempotently.
 * - Treats already-resolved transactions and race conflicts as safe no-ops (never overwrites CANCELLED/COMPLETED/REJECTED).
 * - Re-throws transient/unexpected errors so BullMQ retries with backoff instead of stranding held funds.
 */
export async function processSettlementJob(txId: string): Promise<SettlementOutcome> {
  console.log(`[Worker] Processing delayed settlement for transaction: ${txId}`);

  const dbTx = await prisma.transaction.findUnique({
    where: { id: txId },
    select: { status: true },
  });

  if (!dbTx) {
    console.warn(`[Worker] Transaction ${txId} not found`);
    return { outcome: 'not_found' };
  }

  let outcome: 'captured' | 'expired';

  try {
    if (dbTx.status === 'PENDING') {
      await simulatedWalletProvider.capture(txId);
      outcome = 'captured';
      console.log(`[Worker] Successfully auto-captured transaction: ${txId}`);
    } else if (dbTx.status === 'REQUIRES_APPROVAL') {
      await simulatedWalletProvider.release(txId, 'EXPIRED', 'Nominee approval expired');
      outcome = 'expired';
      console.log(`[Worker] Successfully auto-expired transaction: ${txId}`);
    } else {
      console.log(`[Worker] Transaction ${txId} is in status ${dbTx.status}. No-op.`);
      return { outcome: 'noop', status: dbTx.status };
    }
  } catch (error: any) {
    if (error?.message === 'Transaction not found') {
      return { outcome: 'not_found' };
    }
    if (isStateTransitionConflict(error)) {
      console.log(`[Worker] Transaction ${txId} already resolved concurrently. No-op.`);
      return { outcome: 'noop' };
    }
    console.error(`[Worker] Transient failure settling transaction ${txId}; re-throwing for retry:`, error?.message || error);
    throw error;
  }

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

  return { outcome };
}

/**
 * Recovery sweep for transactions whose settlesAt passed while Redis or the worker was unavailable.
 */
export async function reconcileStaleTransactions(batchSize = 100): Promise<{
  scanned: number;
  captured: number;
  expired: number;
  errors: number;
}> {
  const stale = await prisma.transaction.findMany({
    where: {
      status: { in: ['PENDING', 'REQUIRES_APPROVAL'] },
      settlesAt: { lte: new Date() },
    },
    select: { id: true },
    orderBy: { settlesAt: 'asc' },
    take: batchSize,
  });

  let captured = 0;
  let expired = 0;
  let errors = 0;

  for (const tx of stale) {
    try {
      const result = await processSettlementJob(tx.id);
      if (result.outcome === 'captured') captured++;
      if (result.outcome === 'expired') expired++;
    } catch (err: any) {
      errors++;
      console.error(`[Reconciler] Failed to reconcile transaction ${tx.id}:`, err?.message || err);
    }
  }

  if (stale.length > 0) {
    console.log(
      `[Reconciler] Sweep complete: scanned=${stale.length} captured=${captured} expired=${expired} errors=${errors}`
    );
  }

  return { scanned: stale.length, captured, expired, errors };
}

/**
 * Starts a periodic stale-transaction reconciliation loop and returns a stop function.
 */
export function startReconciliationLoop(intervalMs = 60_000): () => void {
  let running = false;
  const timer = setInterval(async () => {
    if (running) return;
    running = true;
    try {
      await reconcileStaleTransactions();
    } catch (err: any) {
      console.error('[Reconciler] Loop error:', err?.message || err);
    } finally {
      running = false;
    }
  }, intervalMs);

  timer.unref?.();

  return () => clearInterval(timer);
}
