import { describe, it, expect, beforeEach, afterEach, jest } from '@jest/globals';
import { prisma } from '../src/config/db.js';
import { SimulatedWalletProvider, simulatedWalletProvider } from '../src/services/payment-provider.js';
import { processSettlementJob, reconcileStaleTransactions } from '../src/services/settlement.service.js';
import { socketService } from '../src/services/socket.service.js';

describe('SimulatedWalletProvider & Settlement Service (Real Code Tests)', () => {
  const originalDisableRowLock = process.env.DISABLE_ROW_LOCK;

  beforeEach(() => {
    delete process.env.DISABLE_ROW_LOCK;
  });

  afterEach(() => {
    jest.restoreAllMocks();
    if (originalDisableRowLock === undefined) {
      delete process.env.DISABLE_ROW_LOCK;
    } else {
      process.env.DISABLE_ROW_LOCK = originalDisableRowLock;
    }
  });

  describe('SimulatedWalletProvider.hold', () => {
    it('locks sender row with FOR UPDATE and deducts balanceCache', async () => {
      const provider = new SimulatedWalletProvider();
      const queryRaw = jest.fn<any>().mockResolvedValue([{ id: 'user-a', balanceCache: '10000.00' }]);
      const executeRaw = jest.fn<any>().mockResolvedValue(1);

      jest.spyOn(prisma, '$transaction').mockImplementation(async (cb: any) => {
        return cb({ $queryRaw: queryRaw, $executeRaw: executeRaw });
      });

      await provider.hold('user-a', 2500, 'tx-1');

      const sqlText = (queryRaw.mock.calls[0][0] as unknown as string[]).join(' ');
      expect(sqlText).toContain('FOR UPDATE');
      expect(executeRaw).toHaveBeenCalledTimes(1);
    });

    it('rejects hold immediately when balanceCache is insufficient (no retry)', async () => {
      const provider = new SimulatedWalletProvider();
      const queryRaw = jest.fn<any>().mockResolvedValue([{ id: 'user-a', balanceCache: '500.00' }]);
      const executeRaw = jest.fn<any>();

      const txSpy = jest.spyOn(prisma, '$transaction').mockImplementation(async (cb: any) => {
        return cb({ $queryRaw: queryRaw, $executeRaw: executeRaw });
      });

      await expect(provider.hold('user-a', 1000, 'tx-2')).rejects.toThrow('Insufficient funds');
      expect(txSpy).toHaveBeenCalledTimes(1);
      expect(executeRaw).not.toHaveBeenCalled();
    });

    it('retries transient Postgres deadlock (40P01) errors and succeeds', async () => {
      const provider = new SimulatedWalletProvider();
      const queryRaw = jest.fn<any>().mockResolvedValue([{ id: 'user-a', balanceCache: '5000.00' }]);
      const executeRaw = jest.fn<any>().mockResolvedValue(1);

      let attempts = 0;
      jest.spyOn(prisma, '$transaction').mockImplementation(async (cb: any) => {
        attempts++;
        if (attempts === 1) {
          const err: any = new Error('deadlock detected');
          err.code = '40P01';
          throw err;
        }
        return cb({ $queryRaw: queryRaw, $executeRaw: executeRaw });
      });

      await provider.hold('user-a', 1000, 'tx-3');
      expect(attempts).toBe(2);
      expect(executeRaw).toHaveBeenCalledTimes(1);
    });
  });

  describe('SimulatedWalletProvider.capture', () => {
    it('credits receiver, updates status to COMPLETED, and writes paired DEBIT/CREDIT ledger entries', async () => {
      const provider = new SimulatedWalletProvider();
      const queryRaw = jest
        .fn<any>()
        .mockResolvedValueOnce([{ id: 'tx-10', status: 'PENDING', amount: '1500.00', senderId: 'sender-1', receiverId: 'receiver-1' }])
        .mockResolvedValueOnce([{ id: 'receiver-1', balanceCache: '50000.00' }])
        .mockResolvedValueOnce([{ balanceCache: '48500.00' }]);
      const executeRaw = jest.fn<any>().mockResolvedValue(1);
      const txUpdate = jest.fn<any>().mockResolvedValue({ id: 'tx-10', status: 'COMPLETED' });
      const ledgerCreate = jest.fn<any>().mockResolvedValue({});

      jest.spyOn(prisma, '$transaction').mockImplementation(async (cb: any) => {
        return cb({
          $queryRaw: queryRaw,
          $executeRaw: executeRaw,
          transaction: { update: txUpdate },
          ledgerEntry: { create: ledgerCreate },
        });
      });

      await provider.capture('tx-10');

      expect(executeRaw).toHaveBeenCalledTimes(1);
      expect(txUpdate).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { id: 'tx-10' },
          data: expect.objectContaining({ status: 'COMPLETED' }),
        })
      );
      expect(ledgerCreate).toHaveBeenCalledTimes(2);
      expect(ledgerCreate).toHaveBeenNthCalledWith(1, {
        data: {
          transactionId: 'tx-10',
          userId: 'sender-1',
          type: 'DEBIT',
          amount: 1500,
          balanceAfter: 48500,
        },
      });
      expect(ledgerCreate).toHaveBeenNthCalledWith(2, {
        data: {
          transactionId: 'tx-10',
          userId: 'receiver-1',
          type: 'CREDIT',
          amount: 1500,
          balanceAfter: 51500,
        },
      });
    });

    it('refuses to capture an already cancelled transaction', async () => {
      const provider = new SimulatedWalletProvider();
      const queryRaw = jest
        .fn<any>()
        .mockResolvedValueOnce([{ id: 'tx-11', status: 'CANCELLED', amount: '1500.00', senderId: 's', receiverId: 'r' }]);

      jest.spyOn(prisma, '$transaction').mockImplementation(async (cb: any) => {
        return cb({ $queryRaw: queryRaw });
      });

      await expect(provider.capture('tx-11')).rejects.toThrow('Transaction cannot be captured in status CANCELLED');
    });
  });

  describe('SimulatedWalletProvider.release', () => {
    it('blocks non-sender callers from cancelling a held transfer', async () => {
      const provider = new SimulatedWalletProvider();
      const queryRaw = jest
        .fn<any>()
        .mockResolvedValueOnce([{ id: 'tx-20', status: 'PENDING', amount: '500.00', senderId: 'real-sender' }]);

      jest.spyOn(prisma, '$transaction').mockImplementation(async (cb: any) => {
        return cb({ $queryRaw: queryRaw });
      });

      await expect(provider.release('tx-20', 'CANCELLED', 'Undo', 'imposter')).rejects.toThrow(
        'You do not have permission to cancel this transaction'
      );
    });

    it('refunds sender and updates transaction status on valid release', async () => {
      const provider = new SimulatedWalletProvider();
      const queryRaw = jest
        .fn<any>()
        .mockResolvedValueOnce([{ id: 'tx-21', status: 'PENDING', amount: '750.00', senderId: 'sender-1' }])
        .mockResolvedValueOnce([{ id: 'sender-1', balanceCache: '49250.00' }]);
      const executeRaw = jest.fn<any>().mockResolvedValue(1);
      const txUpdate = jest.fn<any>().mockResolvedValue({});

      jest.spyOn(prisma, '$transaction').mockImplementation(async (cb: any) => {
        return cb({
          $queryRaw: queryRaw,
          $executeRaw: executeRaw,
          transaction: { update: txUpdate },
        });
      });

      await provider.release('tx-21', 'CANCELLED', 'Cancelled by sender', 'sender-1');

      expect(executeRaw).toHaveBeenCalledTimes(1);
      expect(txUpdate).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { id: 'tx-21' },
          data: expect.objectContaining({ status: 'CANCELLED', reason: 'Cancelled by sender' }),
        })
      );
    });
  });

  describe('SimulatedWalletProvider Recall Protocol', () => {
    it('rejects recall requests older than 72 hours', async () => {
      const provider = new SimulatedWalletProvider();
      const oldDate = new Date(Date.now() - 73 * 60 * 60 * 1000);
      const queryRaw = jest.fn<any>().mockResolvedValueOnce([
        { id: 'tx-30', status: 'COMPLETED', senderId: 'sender-1', createdAt: oldDate },
      ]);

      jest.spyOn(prisma, '$transaction').mockImplementation(async (cb: any) => {
        return cb({ $queryRaw: queryRaw });
      });

      await expect(provider.requestRecall('tx-30', 'sender-1', 'Wrong person')).rejects.toThrow(
        'Recall window expired'
      );
    });

    it('acquires user locks in deterministic alphabetical order and writes reversal ledger rows', async () => {
      const provider = new SimulatedWalletProvider();
      const lockedIds: string[] = [];
      const queryRaw = jest.fn<any>(async (_strings: TemplateStringsArray, ...values: any[]) => {
        const sql = _strings.join(' ');
        if (sql.includes('FROM "Transaction"')) {
          return [{ id: 'tx-31', status: 'RECALL_REQUESTED', amount: '1200.00', senderId: 'z-sender', receiverId: 'a-receiver' }];
        }
        if (sql.includes('SELECT id FROM "User"')) {
          lockedIds.push(values[0]);
          return [{ id: values[0] }];
        }
        if (values[0] === 'a-receiver') return [{ balanceCache: '51200.00' }];
        return [{ balanceCache: '48800.00' }];
      });
      const executeRaw = jest.fn<any>().mockResolvedValue(1);
      const txUpdate = jest.fn<any>().mockResolvedValue({
        id: 'tx-31',
        status: 'RECALL_ACCEPTED',
        senderId: 'z-sender',
        receiverId: 'a-receiver',
      });
      const ledgerCreate = jest.fn<any>().mockResolvedValue({});

      jest.spyOn(prisma, '$transaction').mockImplementation(async (cb: any) => {
        return cb({
          $queryRaw: queryRaw,
          $executeRaw: executeRaw,
          transaction: { update: txUpdate },
          ledgerEntry: { create: ledgerCreate },
        });
      });

      const res = await provider.reverse('tx-31', 'a-receiver');

      expect(res.status).toBe('RECALL_ACCEPTED');
      expect(lockedIds).toEqual(['a-receiver', 'z-sender']);
      expect(executeRaw).toHaveBeenCalledTimes(2);
      expect(ledgerCreate).toHaveBeenCalledTimes(2);
      expect(ledgerCreate).toHaveBeenNthCalledWith(1, {
        data: { transactionId: 'tx-31', userId: 'a-receiver', type: 'DEBIT', amount: 1200, balanceAfter: 50000 },
      });
      expect(ledgerCreate).toHaveBeenNthCalledWith(2, {
        data: { transactionId: 'tx-31', userId: 'z-sender', type: 'CREDIT', amount: 1200, balanceAfter: 50000 },
      });
    });

    it('rejects reverse when recipient has insufficient funds to refund', async () => {
      const provider = new SimulatedWalletProvider();
      const queryRaw = jest.fn<any>(async (_strings: TemplateStringsArray, ...values: any[]) => {
        const sql = _strings.join(' ');
        if (sql.includes('FROM "Transaction"')) {
          return [{ id: 'tx-32', status: 'RECALL_REQUESTED', amount: '5000.00', senderId: 'sender-1', receiverId: 'receiver-1' }];
        }
        if (sql.includes('SELECT id FROM "User"')) return [{ id: values[0] }];
        return [{ balanceCache: '100.00' }];
      });

      jest.spyOn(prisma, '$transaction').mockImplementation(async (cb: any) => {
        return cb({ $queryRaw: queryRaw });
      });

      await expect(provider.reverse('tx-32', 'receiver-1')).rejects.toThrow(
        'Insufficient funds in recipient wallet'
      );
    });
  });

  describe('Settlement Worker & Reconciliation Service', () => {
    it('auto-captures PENDING transaction and emits transfer:resolved', async () => {
      jest
        .spyOn(prisma.transaction, 'findUnique')
        .mockResolvedValueOnce({ status: 'PENDING' } as any)
        .mockResolvedValueOnce({ id: 'tx-40', status: 'COMPLETED', senderId: 's1', receiverId: 'r1' } as any);
      const captureSpy = jest.spyOn(simulatedWalletProvider, 'capture').mockResolvedValue(undefined);
      const emitSpy = jest.spyOn(socketService, 'emitToUsers').mockImplementation(() => {});

      const result = await processSettlementJob('tx-40');

      expect(result).toEqual({ outcome: 'captured' });
      expect(captureSpy).toHaveBeenCalledWith('tx-40');
      expect(emitSpy).toHaveBeenCalledWith(['s1', 'r1'], 'transfer:resolved', expect.any(Object));
    });

    it('auto-expires REQUIRES_APPROVAL transaction via release(EXPIRED)', async () => {
      jest
        .spyOn(prisma.transaction, 'findUnique')
        .mockResolvedValueOnce({ status: 'REQUIRES_APPROVAL' } as any)
        .mockResolvedValueOnce({ id: 'tx-41', status: 'EXPIRED', senderId: 's1', receiverId: 'r1' } as any);
      const releaseSpy = jest.spyOn(simulatedWalletProvider, 'release').mockResolvedValue(undefined);
      const emitSpy = jest.spyOn(socketService, 'emitToUsers').mockImplementation(() => {});

      const result = await processSettlementJob('tx-41');

      expect(result).toEqual({ outcome: 'expired' });
      expect(releaseSpy).toHaveBeenCalledWith('tx-41', 'EXPIRED', 'Nominee approval expired');
      expect(emitSpy).toHaveBeenCalledTimes(1);
    });

    it('treats concurrent cancel-vs-capture conflict as a safe no-op without overwriting status', async () => {
      jest.spyOn(prisma.transaction, 'findUnique').mockResolvedValueOnce({ status: 'PENDING' } as any);
      jest
        .spyOn(simulatedWalletProvider, 'capture')
        .mockRejectedValueOnce(new Error('Transaction cannot be captured in status CANCELLED'));
      const updateSpy = jest.spyOn(prisma.transaction, 'update');
      const emitSpy = jest.spyOn(socketService, 'emitToUsers').mockImplementation(() => {});

      const result = await processSettlementJob('tx-42');

      expect(result).toEqual({ outcome: 'noop' });
      expect(updateSpy).not.toHaveBeenCalled();
      expect(emitSpy).not.toHaveBeenCalled();
    });

    it('re-throws transient DB errors for BullMQ retry instead of marking EXPIRED', async () => {
      jest.spyOn(prisma.transaction, 'findUnique').mockResolvedValueOnce({ status: 'PENDING' } as any);
      jest.spyOn(simulatedWalletProvider, 'capture').mockRejectedValueOnce(new Error('connection terminated unexpectedly'));
      const updateSpy = jest.spyOn(prisma.transaction, 'update');

      await expect(processSettlementJob('tx-43')).rejects.toThrow('connection terminated unexpectedly');
      expect(updateSpy).not.toHaveBeenCalled();
    });

    it('reconciles stale PENDING and REQUIRES_APPROVAL transactions and summarizes results', async () => {
      jest.spyOn(prisma.transaction, 'findMany').mockResolvedValueOnce([{ id: 'tx-50' }, { id: 'tx-51' }] as any);
      jest
        .spyOn(prisma.transaction, 'findUnique')
        .mockResolvedValueOnce({ status: 'PENDING' } as any)
        .mockResolvedValueOnce({ id: 'tx-50', status: 'COMPLETED', senderId: 's1', receiverId: 'r1' } as any)
        .mockResolvedValueOnce({ status: 'REQUIRES_APPROVAL' } as any)
        .mockResolvedValueOnce({ id: 'tx-51', status: 'EXPIRED', senderId: 's2', receiverId: 'r2' } as any);
      jest.spyOn(simulatedWalletProvider, 'capture').mockResolvedValue(undefined);
      jest.spyOn(simulatedWalletProvider, 'release').mockResolvedValue(undefined);
      jest.spyOn(socketService, 'emitToUsers').mockImplementation(() => {});

      const summary = await reconcileStaleTransactions(50);

      expect(summary).toEqual({ scanned: 2, captured: 1, expired: 1, errors: 0 });
    });
  });
});
