import { prisma } from '../config/db.js';

export interface PaymentProvider {
  hold(senderId: string, amount: number, txId: string): Promise<void>;
  capture(txId: string): Promise<void>;
  release(txId: string, status?: 'CANCELLED' | 'REJECTED' | 'EXPIRED', reason?: string, callerId?: string): Promise<void>;
}

export class SimulatedWalletProvider implements PaymentProvider {
  /**
   * Deducts funds from the sender's balanceCache (hold).
   * Locks the sender's user row to prevent concurrent holds exceeding available balance.
   */
  async hold(senderId: string, amount: number, txId: string): Promise<void> {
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

      // 2. Deduct from sender's balanceCache (held funds)
      const newBalance = balance - amount;
      await tx.$executeRaw`
        UPDATE "User" 
        SET "balanceCache" = ${newBalance} 
        WHERE id = ${senderId}
      `;
    });
  }

  /**
   * Settles the held funds to the receiver.
   * Creates the double-entry ledger records and updates receiver's balance cache.
   */
  async capture(txId: string): Promise<void> {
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
  }
}

export const simulatedWalletProvider = new SimulatedWalletProvider();
