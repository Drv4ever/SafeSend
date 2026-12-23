import { Request, Response } from 'express';
import { prisma } from '../config/db.js';
import { simulatedWalletProvider } from '../services/payment-provider.js';
import { queueSettleJob, removeQueuedJob } from '../services/queue.service.js';
import { socketService } from '../services/socket.service.js';
import { createTransferSchema, recallRequestSchema, rejectRecallSchema } from '../validators/transfer.validator.js';

export async function createTransfer(req: Request, res: Response) {
  try {
    if (!req.user) {
      return res.status(401).json({ error: 'Unauthorized' });
    }

    const validation = createTransferSchema.safeParse(req.body);
    if (!validation.success) {
      return res.status(400).json({ error: validation.error.errors[0].message });
    }

    const { receiverEmail, amount, idempotencyKey, holdDurationSec } = validation.data;
    const senderId = req.user.id;
    const safetyLimit = req.user.safetyLimit;

    if (receiverEmail === req.user.email) {
      return res.status(400).json({ error: 'You cannot send money to yourself' });
    }

    // 1. Idempotency Check
    const existingTx = await prisma.transaction.findUnique({
      where: { idempotencyKey },
      include: {
        sender: { select: { id: true, name: true, email: true } },
        receiver: { select: { id: true, name: true, email: true } },
      },
    });

    if (existingTx) {
      return res.status(200).json({
        message: 'Duplicate request: returning existing transaction',
        transaction: {
          id: existingTx.id,
          amount: Number(existingTx.amount),
          status: existingTx.status,
          sender: existingTx.sender,
          receiver: existingTx.receiver,
          createdAt: existingTx.createdAt,
          holdDurationSec: existingTx.holdDurationSec,
          settlesAt: existingTx.settlesAt,
          reason: existingTx.reason,
        },
      });
    }

    // 2. Find receiver
    const receiver = await prisma.user.findUnique({
      where: { email: receiverEmail },
    });

    if (!receiver) {
      return res.status(404).json({ error: 'Receiver user not found' });
    }

    const transferAmount = Number(amount);
    const isWithinSafetyLimit = transferAmount <= safetyLimit;

    // 3. Heuristics for Fraud Detection
    const tenMinutesAgo = new Date(Date.now() - 10 * 60 * 1000);
    const recentTransfersCount = await prisma.transaction.count({
      where: {
        senderId,
        createdAt: { gte: tenMinutesAgo },
        NOT: { idempotencyKey: { startsWith: 'seed-' } },
      },
    });

    const hasSentBefore = await prisma.transaction.findFirst({
      where: {
        senderId,
        receiverId: receiver.id,
        status: 'COMPLETED',
      },
    });
    const isNewRecipient = !hasSentBefore;

    const hasHighVelocity = recentTransfersCount >= 5;
    const isNewRecipientAboveThreshold = isNewRecipient && transferAmount > 5000;

    const isFlagged = hasHighVelocity || isNewRecipientAboveThreshold;
    const requiresApproval = !isWithinSafetyLimit || isFlagged;

    let flagReason: string | null = null;
    if (!isWithinSafetyLimit) {
      flagReason = `Exceeded safety limit (₹${safetyLimit})`;
    } else if (hasHighVelocity) {
      flagReason = 'Flagged: high velocity (5+ transfers in 10m)';
    } else if (isNewRecipientAboveThreshold) {
      flagReason = 'Flagged: new recipient above ₹5,000 threshold';
    }

    if (requiresApproval && !req.user.nomineeId) {
      return res.status(400).json({
        error: flagReason 
          ? `This transfer was flagged for security reasons (${flagReason}) and requires nominee approval, but you have no nominee configured. Please set a nominee in settings.`
          : `This transfer exceeds your safety limit and requires nominee approval, but you have no nominee configured. Please set a nominee in settings.`
      });
    }

    const initialStatus = requiresApproval ? 'REQUIRES_APPROVAL' : 'PENDING';
    const delayMs = process.env.NODE_ENV === 'test' ? 500 : holdDurationSec * 1000;
    const settlesAt = !requiresApproval
      ? new Date(Date.now() + delayMs)
      : new Date(Date.now() + 24 * 60 * 60 * 1000);

    const transaction = await prisma.$transaction(async (tx) => {
      const dbTx = await tx.transaction.create({
        data: {
          idempotencyKey,
          senderId,
          receiverId: receiver.id,
          amount: transferAmount,
          status: initialStatus,
          holdDurationSec,
          settlesAt,
          reason: flagReason,
        },
      });
      return dbTx;
    });

    try {
      // Perform hold on sender's funds (checks balanceCache and deducts amount)
      await simulatedWalletProvider.hold(senderId, transferAmount, transaction.id);

      if (!requiresApproval) {
        // Queue delayed settlement job in BullMQ
        const bullJobId = await queueSettleJob(transaction.id, delayMs);
        
        // Save the job ID in transaction
        const updatedTx = await prisma.transaction.update({
          where: { id: transaction.id },
          data: { bullJobId },
          include: {
            sender: { select: { id: true, name: true, email: true } },
            receiver: { select: { id: true, name: true, email: true } },
          },
        });

        // Start countdown ticks for both sender and receiver
        socketService.startCountdown(
          transaction.id, 
          senderId, 
          receiver.id, 
          Math.ceil(delayMs / 1000)
        );

        // Notify receiver of incoming held payment
        socketService.emitToUser(receiver.id, 'transfer:incoming', {
          transaction: updatedTx,
        });

        return res.status(201).json({
          message: `Transfer initiated (${holdDurationSec}s undo window active)`,
          transaction: updatedTx,
        });
      } else {
        // Exceeds safety limit / flagged: REQUIRES_APPROVAL (24-hour expiration)
        const bullJobId = await queueSettleJob(transaction.id, 24 * 60 * 60 * 1000);
        const updatedTx = await prisma.transaction.update({
          where: { id: transaction.id },
          data: { bullJobId },
          include: {
            sender: { select: { id: true, name: true, email: true } },
            receiver: { select: { id: true, name: true, email: true } },
          },
        });

        // Emit Socket.io push notification to the nominee
        if (req.user.nomineeId) {
          socketService.emitToUser(req.user.nomineeId, 'transfer:approval-request', {
            transaction: updatedTx,
          });
        }

        return res.status(201).json({
          message: 'Transfer requires nominee approval',
          transaction: updatedTx,
        });
      }
    } catch (paymentError: any) {
      // If hold fails, cancel transaction record
      await prisma.transaction.update({
        where: { id: transaction.id },
        data: {
          status: 'CANCELLED',
          reason: paymentError.message || 'Payment execution failed',
          resolvedAt: new Date(),
        },
      });
      return res.status(400).json({ error: paymentError.message || 'Transfer hold failed' });
    }
  } catch (error) {
    console.error('createTransfer error:', error);
    return res.status(500).json({ error: 'Internal server error during transfer' });
  }
}

export async function cancelTransfer(req: Request, res: Response) {
  try {
    if (!req.user) {
      return res.status(401).json({ error: 'Unauthorized' });
    }

    const { id } = req.params;
    const senderId = req.user.id;

    // 1. Read the transaction first to fetch the job ID
    const transaction = await prisma.transaction.findUnique({
      where: { id },
    });

    if (!transaction) {
      return res.status(404).json({ error: 'Transaction not found' });
    }

    // 2. Perform release & update status to CANCELLED in a locked transaction
    await simulatedWalletProvider.release(id, 'CANCELLED', 'Cancelled by sender (undo)', senderId);

    // 3. Remove the queued job from BullMQ
    if (transaction.bullJobId) {
      try {
        await removeQueuedJob(transaction.bullJobId);
      } catch (jobErr) {
        console.warn(`[Cancel] Failed to remove job ${transaction.bullJobId} from queue:`, jobErr);
      }
    }

    const finalTx = await prisma.transaction.findUnique({
      where: { id },
      include: {
        sender: { select: { id: true, name: true, email: true } },
        receiver: { select: { id: true, name: true, email: true } },
      },
    });

    // Clear Socket.io ticking timers
    socketService.clearCountdown(id);

    // Push resolution update to both parties
    socketService.emitToUsers(
      [senderId, transaction.receiverId],
      'transfer:resolved',
      { transaction: finalTx }
    );

    return res.status(200).json({
      message: 'Transfer cancelled successfully (funds refunded)',
      transaction: finalTx,
    });
  } catch (error: any) {
    console.error('cancelTransfer error:', error);
    return res.status(400).json({ error: error.message || 'Failed to cancel transfer' });
  }
}

export async function approveTransfer(req: Request, res: Response) {
  try {
    if (!req.user) {
      return res.status(401).json({ error: 'Unauthorized' });
    }

    const { id } = req.params;
    const nomineeId = req.user.id;

    const transaction = await prisma.transaction.findUnique({
      where: { id },
      include: {
        sender: {
          select: { id: true, nomineeId: true }
        }
      }
    });

    if (!transaction) {
      return res.status(404).json({ error: 'Transaction not found' });
    }

    if (transaction.sender.nomineeId !== nomineeId) {
      return res.status(403).json({ error: 'You are not the designated nominee for this transfer' });
    }

    if (transaction.status !== 'REQUIRES_APPROVAL') {
      return res.status(400).json({ error: `Transaction is not in approval state (current status: ${transaction.status})` });
    }

    // Settle funds to receiver, write ledger, status COMPLETED
    await simulatedWalletProvider.capture(id);

    // Remove the expiration job from BullMQ
    if (transaction.bullJobId) {
      try {
        await removeQueuedJob(transaction.bullJobId);
      } catch (jobErr) {
        console.warn(`[Approve] Failed to remove job ${transaction.bullJobId} from queue:`, jobErr);
      }
    }

    const completedTx = await prisma.transaction.findUnique({
      where: { id },
      include: {
        sender: { select: { id: true, name: true, email: true } },
        receiver: { select: { id: true, name: true, email: true } },
      }
    });

    if (completedTx) {
      socketService.emitToUsers(
        [completedTx.senderId, completedTx.receiverId],
        'transfer:resolved',
        { transaction: completedTx }
      );
    }

    return res.status(200).json({
      message: 'Transfer approved and funds settled',
      transaction: completedTx
    });
  } catch (error: any) {
    console.error('approveTransfer error:', error);
    return res.status(400).json({ error: error.message || 'Failed to approve transfer' });
  }
}

export async function rejectTransfer(req: Request, res: Response) {
  try {
    if (!req.user) {
      return res.status(401).json({ error: 'Unauthorized' });
    }

    const { id } = req.params;
    const nomineeId = req.user.id;

    const transaction = await prisma.transaction.findUnique({
      where: { id },
      include: {
        sender: {
          select: { id: true, nomineeId: true }
        }
      }
    });

    if (!transaction) {
      return res.status(404).json({ error: 'Transaction not found' });
    }

    if (transaction.sender.nomineeId !== nomineeId) {
      return res.status(403).json({ error: 'You are not the designated nominee for this transfer' });
    }

    if (transaction.status !== 'REQUIRES_APPROVAL') {
      return res.status(400).json({ error: `Transaction is not in approval state (current status: ${transaction.status})` });
    }

    // Release hold back to sender
    await simulatedWalletProvider.release(id, 'REJECTED', 'Rejected by nominee', transaction.senderId);

    // Remove the expiration job from BullMQ
    if (transaction.bullJobId) {
      try {
        await removeQueuedJob(transaction.bullJobId);
      } catch (jobErr) {
        console.warn(`[Reject] Failed to remove job ${transaction.bullJobId} from queue:`, jobErr);
      }
    }

    const rejectedTx = await prisma.transaction.findUnique({
      where: { id },
      include: {
        sender: { select: { id: true, name: true, email: true } },
        receiver: { select: { id: true, name: true, email: true } },
      }
    });

    if (rejectedTx) {
      socketService.emitToUsers(
        [rejectedTx.senderId, rejectedTx.receiverId],
        'transfer:resolved',
        { transaction: rejectedTx }
      );
    }

    return res.status(200).json({
      message: 'Transfer rejected and funds refunded',
      transaction: rejectedTx
    });
  } catch (error: any) {
    console.error('rejectTransfer error:', error);
    return res.status(400).json({ error: error.message || 'Failed to reject transfer' });
  }
}

/**
 * Sender requests recall for an already completed transaction ("Realized Tomorrow" protocol).
 */
export async function requestRecall(req: Request, res: Response) {
  try {
    if (!req.user) {
      return res.status(401).json({ error: 'Unauthorized' });
    }

    const { id } = req.params;
    const validation = recallRequestSchema.safeParse(req.body);
    if (!validation.success) {
      return res.status(400).json({ error: validation.error.errors[0].message });
    }

    const updatedTx = await simulatedWalletProvider.requestRecall(id, req.user.id, validation.data.reason);

    // Notify receiver in real-time
    socketService.emitToUser(updatedTx.receiverId, 'transfer:recall-requested', {
      transaction: updatedTx,
    });

    return res.status(200).json({
      message: 'Recall request submitted. Waiting for recipient acknowledgment.',
      transaction: updatedTx,
    });
  } catch (error: any) {
    console.error('requestRecall error:', error);
    return res.status(400).json({ error: error.message || 'Failed to request recall' });
  }
}

/**
 * Receiver accepts recall request and authorizes immediate voluntary refund.
 */
export async function acceptRecall(req: Request, res: Response) {
  try {
    if (!req.user) {
      return res.status(401).json({ error: 'Unauthorized' });
    }

    const { id } = req.params;
    const reversedTx = await simulatedWalletProvider.reverse(id, req.user.id);

    // Notify both parties
    socketService.emitToUsers(
      [reversedTx.senderId, reversedTx.receiverId],
      'transfer:recall-resolved',
      { transaction: reversedTx }
    );

    return res.status(200).json({
      message: 'Recall accepted. Funds successfully refunded to sender.',
      transaction: reversedTx,
    });
  } catch (error: any) {
    console.error('acceptRecall error:', error);
    return res.status(400).json({ error: error.message || 'Failed to accept recall' });
  }
}

/**
 * Receiver declines recall request.
 */
export async function rejectRecall(req: Request, res: Response) {
  try {
    if (!req.user) {
      return res.status(401).json({ error: 'Unauthorized' });
    }

    const { id } = req.params;
    const validation = rejectRecallSchema.safeParse(req.body ?? {});
    if (!validation.success) {
      return res.status(400).json({ error: validation.error.errors[0].message });
    }
    const rejectedTx = await simulatedWalletProvider.rejectRecall(id, req.user.id, validation.data.reason);

    // Notify both parties
    socketService.emitToUsers(
      [rejectedTx.senderId, rejectedTx.receiverId],
      'transfer:recall-resolved',
      { transaction: rejectedTx }
    );

    return res.status(200).json({
      message: 'Recall request declined.',
      transaction: rejectedTx,
    });
  } catch (error: any) {
    console.error('rejectRecall error:', error);
    return res.status(400).json({ error: error.message || 'Failed to decline recall' });
  }
}

/**
 * Nominee fetches all pending approval requests (Solves the offline nominee problem).
 */
export async function getPendingApprovals(req: Request, res: Response) {
  try {
    if (!req.user) {
      return res.status(401).json({ error: 'Unauthorized' });
    }

    const nomineeId = req.user.id;

    const pending = await prisma.transaction.findMany({
      where: {
        status: 'REQUIRES_APPROVAL',
        sender: {
          nomineeId: nomineeId,
        },
      },
      include: {
        sender: { select: { id: true, name: true, email: true } },
        receiver: { select: { id: true, name: true, email: true } },
      },
      orderBy: { createdAt: 'desc' },
    });

    return res.status(200).json({ pendingApprovals: pending });
  } catch (error) {
    console.error('getPendingApprovals error:', error);
    return res.status(500).json({ error: 'Failed to retrieve pending approvals' });
  }
}

export async function getTransactions(req: Request, res: Response) {
  try {
    if (!req.user) {
      return res.status(401).json({ error: 'Unauthorized' });
    }

    const userId = req.user.id;

    const transactions = await prisma.transaction.findMany({
      where: {
        OR: [
          { senderId: userId },
          { receiverId: userId },
        ],
      },
      include: {
        sender: { select: { id: true, name: true, email: true } },
        receiver: { select: { id: true, name: true, email: true } },
      },
      orderBy: { createdAt: 'desc' },
    });

    return res.status(200).json({ transactions });
  } catch (error) {
    console.error('getTransactions error:', error);
    return res.status(500).json({ error: 'Failed to retrieve transaction history' });
  }
}

export async function getTransactionDetail(req: Request, res: Response) {
  try {
    if (!req.user) {
      return res.status(401).json({ error: 'Unauthorized' });
    }

    const { id } = req.params;

    const transaction = await prisma.transaction.findUnique({
      where: { id },
      include: {
        sender: { select: { id: true, name: true, email: true } },
        receiver: { select: { id: true, name: true, email: true } },
        ledgerEntries: true,
      },
    });

    if (!transaction) {
      return res.status(404).json({ error: 'Transaction not found' });
    }

    // Verify ownership
    if (transaction.senderId !== req.user.id && transaction.receiverId !== req.user.id) {
      return res.status(403).json({ error: 'Forbidden' });
    }

    return res.status(200).json({ transaction });
  } catch (error) {
    console.error('getTransactionDetail error:', error);
    return res.status(500).json({ error: 'Failed to retrieve transaction details' });
  }
}
