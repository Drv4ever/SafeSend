import { prisma } from '../config/db.js';

export interface PaymentProvider {
  hold(senderId: string, amount: number, txId: string): Promise<void>;
  capture(txId: string): Promise<void>;
  release(txId: string, status?: 'CANCELLED' | 'REJECTED' | 'EXPIRED', reason?: string, callerId?: string): Promise<void>;
  requestRecall(txId: string, senderId: string, reason: string): Promise<any>;
  reverse(txId: string, receiverId: string): Promise<any>;
  rejectRecall(txId: string, receiverId: string, reason?: string): Promise<any>;
}


// Function	Kaam
// hold()	Sender ke paise temporarily deduct/hold karna
// capture()	Receiver ko paise dena
// release()	Sender ko held money refund karna
// requestRecall()	Sender completed transfer ko recall karne ki request kare
// reverse()	Receiver refund accept kare
// rejectRecall()	Receiver recall reject kare
// Promise ka matlab function asynchronous hai.
// 2. withTransactionRetry()

/**
 * Executes a database operation with exponential backoff retry on deadlocks or serialization failures.
 */
async function withTransactionRetry<T>(fn: () => Promise<T>, maxRetries = 3): Promise<T> {
  let attempt = 0;
  while (attempt < maxRetries) {
    try {
      return await fn();
    } catch (err: any) {
      attempt++;
      // Postgres error codes: 40P01 = deadlock_detected, 40001 = serialization_failure
      const isDeadlock = err?.code === '40P01' || err?.message?.includes('deadlock');
      const isSerialization = err?.code === '40001' || err?.message?.includes('could not serialize access');
      
      if ((isDeadlock || isSerialization) && attempt < maxRetries) {
        const jitter = Math.floor(Math.random() * 50);
        const delay = Math.pow(2, attempt) * 50 + jitter;
        console.warn(`[PaymentProvider] Deadlock/Serialization conflict on attempt ${attempt}. Retrying in ${delay}ms...`);
        await new Promise((resolve) => setTimeout(resolve, delay));
      } else {
        throw err;
      }
    }
  }
  throw new Error('Transaction failed after maximum retries');
}




export class SimulatedWalletProvider implements PaymentProvider {
  /**
   * Deducts funds from the sender's balanceCache (hold).
   * Locks the sender's user row to prevent concurrent holds exceeding available balance.
   */
  async hold(senderId: string, amount: number, txId: string): Promise<void> {
    await withTransactionRetry(async () => {
      await prisma.$transaction(async (tx) => {
        const useLock = process.env.DISABLE_ROW_LOCK !== 'true';
        const users = useLock
          ? await tx.$queryRaw<any[]>`SELECT * FROM "User" WHERE id = ${senderId} FOR UPDATE`
          : await tx.$queryRaw<any[]>`SELECT * FROM "User" WHERE id = ${senderId}`;
        
        if (!users || users.length === 0) {
          throw new Error('Sender user not found');
        }

        const sender = users[0];
        const balance = Number(sender.balanceCache);

        if (balance < amount) {
          throw new Error('Insufficient funds');
        }

        // Deduct from sender's balanceCache (held funds)
        const newBalance = balance - amount;
        await tx.$executeRaw`
          UPDATE "User" 
          SET "balanceCache" = ${newBalance} 
          WHERE id = ${senderId}
        `;
      });
    });
  }

  /**
   * Settles the held funds to the receiver.
   * Creates the double-entry ledger records and updates receiver's balance cache.
   */
  async capture(txId: string): Promise<void> {
    await withTransactionRetry(async () => {
      await prisma.$transaction(async (tx) => {
        // 1. Lock the transaction row to prevent double capture / cancel race
        const transactions = await tx.$queryRaw<any[]>`
          SELECT * FROM "Transaction" 
          WHERE id = ${txId} 
          FOR UPDATE
        `;

        if (!transactions || transactions.length === 0) {
          throw new Error('Transaction not found');
        }

        const dbTx = transactions[0];

        // Verify the transaction can be captured
        if (dbTx.status !== 'PENDING' && dbTx.status !== 'REQUIRES_APPROVAL') {
          throw new Error(`Transaction cannot be captured in status ${dbTx.status}`);
        }

        const amount = Number(dbTx.amount);
        const senderId = dbTx.senderId;
        const receiverId = dbTx.receiverId;

        // 2. Lock receiver row to update balance cache safely
        const receivers = await tx.$queryRaw<any[]>`
          SELECT * FROM "User" 
          WHERE id = ${receiverId} 
          FOR UPDATE
        `;

        if (!receivers || receivers.length === 0) {
          throw new Error('Receiver user not found');
        }

        const receiver = receivers[0];
        const receiverNewBalance = Number(receiver.balanceCache) + amount;

        // 3. Fetch sender's updated balance cache (already decremented at hold)
        const senders = await tx.$queryRaw<any[]>`
          SELECT "balanceCache" FROM "User" 
          WHERE id = ${senderId}
        `;
        const senderBalanceAfter = Number(senders[0].balanceCache);

        // 4. Update receiver balance cache
        await tx.$executeRaw`
          UPDATE "User" 
          SET "balanceCache" = ${receiverNewBalance} 
          WHERE id = ${receiverId}
        `;

        // 5. Update transaction status to COMPLETED
        await tx.transaction.update({
          where: { id: txId },
          data: {
            status: 'COMPLETED',
            resolvedAt: new Date(),
          },
        });

        // 6. Write double-entry ledger rows
        // Debit Sender
        await tx.ledgerEntry.create({
          data: {
            transactionId: txId,
            userId: senderId,
            type: 'DEBIT',
            amount: amount,
            balanceAfter: senderBalanceAfter,
          },
        });

        // Credit Receiver
        await tx.ledgerEntry.create({
          data: {
            transactionId: txId,
            userId: receiverId,
            type: 'CREDIT',
            amount: amount,
            balanceAfter: receiverNewBalance,
          },
        });
      });
    });
  }

  /**
   * Releases the held funds, refunding the sender.
   */
  async release(
    txId: string, 
    status: 'CANCELLED' | 'REJECTED' | 'EXPIRED' = 'CANCELLED', 
    reason?: string,
    callerId?: string
  ): Promise<void> {
    await withTransactionRetry(async () => {
      await prisma.$transaction(async (tx) => {
        // 1. Lock the transaction row to prevent double capture / cancel race
        const transactions = await tx.$queryRaw<any[]>`
          SELECT * FROM "Transaction" 
          WHERE id = ${txId} 
          FOR UPDATE
        `;

        if (!transactions || transactions.length === 0) {
          throw new Error('Transaction not found');
        }

        const dbTx = transactions[0];

        if (callerId && dbTx.senderId !== callerId) {
          throw new Error('You do not have permission to cancel this transaction');
        }

        // Verify the transaction can be released
        if (dbTx.status !== 'PENDING' && dbTx.status !== 'REQUIRES_APPROVAL') {
          throw new Error(`Transaction cannot be released in status ${dbTx.status}`);
        }

        const amount = Number(dbTx.amount);
        const senderId = dbTx.senderId;

        // 2. Lock sender's row to refund balance cache safely
        const senders = await tx.$queryRaw<any[]>`
          SELECT * FROM "User" 
          WHERE id = ${senderId} 
          FOR UPDATE
        `;

        if (!senders || senders.length === 0) {
          throw new Error('Sender user not found');
        }

        const sender = senders[0];
        const senderNewBalance = Number(sender.balanceCache) + amount;

        // 3. Update sender balance cache
        await tx.$executeRaw`
          UPDATE "User" 
          SET "balanceCache" = ${senderNewBalance} 
          WHERE id = ${senderId}
        `;

        // 4. Update transaction status
        await tx.transaction.update({
          where: { id: txId },
          data: {
            status,
            reason: reason || 'Hold released',
            resolvedAt: new Date(),
          },
        });
      });
    });
  }

  /**
   * Sender requests recall of a COMPLETED transaction (Post-settlement protocol).
   */
  async requestRecall(txId: string, senderId: string, reason: string): Promise<any> {
    return await withTransactionRetry(async () => {
      return await prisma.$transaction(async (tx) => {
        const transactions = await tx.$queryRaw<any[]>`
          SELECT * FROM "Transaction" WHERE id = ${txId} FOR UPDATE
        `;

        if (!transactions || transactions.length === 0) {
          throw new Error('Transaction not found');
        }

        const dbTx = transactions[0];

        if (dbTx.senderId !== senderId) {
          throw new Error('Only the sender can request a recall for this transfer');
        }

        if (dbTx.status !== 'COMPLETED') {
          throw new Error(`Cannot request recall for a transfer with status ${dbTx.status}. Only completed transfers can be recalled.`);
        }

        // Check 72-hour window
        const now = Date.now();
        const created = new Date(dbTx.createdAt).getTime();
        const hoursAgo = (now - created) / (1000 * 60 * 60);
        if (hoursAgo > 72) {
          throw new Error('Recall window expired. Recalls must be requested within 72 hours of payment.');
        }

        return await tx.transaction.update({
          where: { id: txId },
          data: {
            status: 'RECALL_REQUESTED',
            recallReason: reason,
            recalledAt: new Date(),
          },
          include: {
            sender: { select: { id: true, name: true, email: true } },
            receiver: { select: { id: true, name: true, email: true } },
          },
        });
      });
    });
  }

  /**
   * Receiver accepts recall and voluntarily refunds the money to the sender.
   * Atomically locks both accounts in alphabetical order, transfers balance, and writes reversal ledger entries.
   */
  async reverse(txId: string, receiverId: string): Promise<any> {
    return await withTransactionRetry(async () => {
      return await prisma.$transaction(async (tx) => {
        // 1. Lock the transaction row
        const transactions = await tx.$queryRaw<any[]>`
          SELECT * FROM "Transaction" WHERE id = ${txId} FOR UPDATE
        `;

        if (!transactions || transactions.length === 0) {
          throw new Error('Transaction not found');
        }

        const dbTx = transactions[0];

        if (dbTx.receiverId !== receiverId) {
          throw new Error('Only the recipient can accept and authorize this refund');
        }

        if (dbTx.status !== 'RECALL_REQUESTED') {
          throw new Error(`Transfer is not in RECALL_REQUESTED state (current status: ${dbTx.status})`);
        }

        const amount = Number(dbTx.amount);
        const senderId = dbTx.senderId;

        // 2. Deterministic lock ordering to prevent deadlocks: alphabetical by ID
        const firstId = receiverId < senderId ? receiverId : senderId;
        const secondId = receiverId < senderId ? senderId : receiverId;

        await tx.$queryRaw<any[]>`SELECT id FROM "User" WHERE id = ${firstId} FOR UPDATE`;
        await tx.$queryRaw<any[]>`SELECT id FROM "User" WHERE id = ${secondId} FOR UPDATE`;

        // 3. Check receiver balance
        const receiverRows = await tx.$queryRaw<any[]>`SELECT "balanceCache" FROM "User" WHERE id = ${receiverId}`;
        const receiverBalance = Number(receiverRows[0].balanceCache);

        if (receiverBalance < amount) {
          throw new Error('Insufficient funds in recipient wallet to complete the refund');
        }

        const senderRows = await tx.$queryRaw<any[]>`SELECT "balanceCache" FROM "User" WHERE id = ${senderId}`;
        const senderBalance = Number(senderRows[0].balanceCache);

        const newReceiverBalance = receiverBalance - amount;
        const newSenderBalance = senderBalance + amount;

        // 4. Update balances
        await tx.$executeRaw`
          UPDATE "User" SET "balanceCache" = ${newReceiverBalance} WHERE id = ${receiverId}
        `;
        await tx.$executeRaw`
          UPDATE "User" SET "balanceCache" = ${newSenderBalance} WHERE id = ${senderId}
        `;

        // 5. Update transaction status
        const updatedTx = await tx.transaction.update({
          where: { id: txId },
          data: {
            status: 'RECALL_ACCEPTED',
            resolvedAt: new Date(),
          },
          include: {
            sender: { select: { id: true, name: true, email: true } },
            receiver: { select: { id: true, name: true, email: true } },
          },
        });

        // 6. Write double-entry reversal ledger entries
        // Debit Receiver
        await tx.ledgerEntry.create({
          data: {
            transactionId: txId,
            userId: receiverId,
            type: 'DEBIT',
            amount: amount,
            balanceAfter: newReceiverBalance,
          },
        });

        // Credit Sender
        await tx.ledgerEntry.create({
          data: {
            transactionId: txId,
            userId: senderId,
            type: 'CREDIT',
            amount: amount,
            balanceAfter: newSenderBalance,
          },
        });

        return updatedTx;
      });
    });
  }

  /**
   * Receiver declines the recall request.
   */
  async rejectRecall(txId: string, receiverId: string, reason?: string): Promise<any> {
    return await withTransactionRetry(async () => {
      return await prisma.$transaction(async (tx) => {
        const transactions = await tx.$queryRaw<any[]>`
          SELECT * FROM "Transaction" WHERE id = ${txId} FOR UPDATE
        `;

        if (!transactions || transactions.length === 0) {
          throw new Error('Transaction not found');
        }

        const dbTx = transactions[0];

        if (dbTx.receiverId !== receiverId) {
          throw new Error('Only the recipient can reject this recall request');
        }

        if (dbTx.status !== 'RECALL_REQUESTED') {
          throw new Error(`Transfer is not in RECALL_REQUESTED state (current status: ${dbTx.status})`);
        }

        return await tx.transaction.update({
          where: { id: txId },
          data: {
            status: 'RECALL_REJECTED',
            reason: reason || 'Recall rejected by recipient',
            resolvedAt: new Date(),
          },
          include: {
            sender: { select: { id: true, name: true, email: true } },
            receiver: { select: { id: true, name: true, email: true } },
          },
        });
      });
    });
  }
}

export const simulatedWalletProvider = new SimulatedWalletProvider();
