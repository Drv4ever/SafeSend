import { describe, it, expect, afterEach, jest } from '@jest/globals';
import { Request, Response } from 'express';
import {
  createTransferSchema,
  recallRequestSchema,
  rejectRecallSchema,
  setNomineeSchema,
} from '../src/validators/transfer.validator.js';
import { signupSchema, loginSchema } from '../src/validators/auth.validator.js';
import { prisma } from '../src/config/db.js';
import { setNominee, getMe } from '../src/controllers/users.controller.js';
import { signup, login } from '../src/controllers/auth.controller.js';
import { socketService } from '../src/services/socket.service.js';

interface MockResponse {
  statusCode: number;
  data: any;
  status(code: number): MockResponse;
  json(payload: any): MockResponse;
}

function createMockContext(user?: any, body = {}, params = {}, query = {}) {
  const req = { user, body, params, query } as unknown as Request;
  const res: MockResponse = {
    statusCode: 200,
    data: null,
    status(code: number) {
      this.statusCode = code;
      return this;
    },
    json(payload: any) {
      this.data = payload;
      return this;
    },
  };
  return { req, res: res as unknown as Response & MockResponse };
}

describe('SafeSend Validators & Real Controller Unit Tests', () => {
  afterEach(() => {
    jest.restoreAllMocks();
    socketService.shutdown();
  });

  describe('Zod Validation Schemas', () => {
    describe('createTransferSchema', () => {
      it('validates a standard transfer payload with default 60s hold', () => {
        const result = createTransferSchema.safeParse({
          receiverEmail: 'bob@example.com',
          amount: 500,
          idempotencyKey: 'idemp-uuid-1234',
        });
        expect(result.success).toBe(true);
        if (result.success) {
          expect(result.data.holdDurationSec).toBe(60);
          expect(result.data.amount).toBe(500);
          expect(result.data.receiverEmail).toBe('bob@example.com');
        }
      });

      it('accepts custom hold durations (5s, 300s, 3600s, 86400s)', () => {
        for (const duration of [5, 60, 300, 3600, 86400]) {
          const result = createTransferSchema.safeParse({
            receiverEmail: 'recipient@example.com',
            amount: 100,
            idempotencyKey: 'key-123',
            holdDurationSec: duration,
          });
          expect(result.success).toBe(true);
        }
      });

      it('rejects invalid email, non-positive amounts, out-of-range holds, and empty idempotency keys', () => {
        expect(
          createTransferSchema.safeParse({ receiverEmail: 'bad', amount: 500, idempotencyKey: 'k' }).success
        ).toBe(false);
        expect(
          createTransferSchema.safeParse({ receiverEmail: 'bob@example.com', amount: 0, idempotencyKey: 'k' }).success
        ).toBe(false);
        expect(
          createTransferSchema.safeParse({ receiverEmail: 'bob@example.com', amount: -50, idempotencyKey: 'k' }).success
        ).toBe(false);
        expect(
          createTransferSchema.safeParse({
            receiverEmail: 'bob@example.com',
            amount: 100,
            idempotencyKey: 'k',
            holdDurationSec: 2,
          }).success
        ).toBe(false);
        expect(
          createTransferSchema.safeParse({
            receiverEmail: 'bob@example.com',
            amount: 100,
            idempotencyKey: 'k',
            holdDurationSec: 90000,
          }).success
        ).toBe(false);
        expect(
          createTransferSchema.safeParse({ receiverEmail: 'bob@example.com', amount: 100, idempotencyKey: '' }).success
        ).toBe(false);
      });
    });

    describe('recallRequestSchema & rejectRecallSchema', () => {
      it('enforces recall reason length bounds (3..300)', () => {
        expect(recallRequestSchema.safeParse({ reason: 'Sent to wrong contact' }).success).toBe(true);
        expect(recallRequestSchema.safeParse({ reason: 'no' }).success).toBe(false);
        expect(recallRequestSchema.safeParse({ reason: 'A'.repeat(301) }).success).toBe(false);
      });

      it('allows optional reason on rejectRecallSchema and rejects > 300 chars', () => {
        expect(rejectRecallSchema.safeParse({}).success).toBe(true);
        expect(rejectRecallSchema.safeParse({ reason: 'Goods already delivered' }).success).toBe(true);
        expect(rejectRecallSchema.safeParse({ reason: 'X'.repeat(301) }).success).toBe(false);
      });
    });

    describe('setNomineeSchema', () => {
      it('validates nomineeEmail and positive safetyLimit', () => {
        expect(setNomineeSchema.safeParse({ nomineeEmail: 'g@example.com', safetyLimit: 15000 }).success).toBe(true);
        expect(setNomineeSchema.safeParse({ nomineeEmail: 'bad', safetyLimit: 5000 }).success).toBe(false);
        expect(setNomineeSchema.safeParse({ nomineeEmail: 'g@example.com', safetyLimit: 0 }).success).toBe(false);
      });
    });

    describe('signupSchema & loginSchema', () => {
      it('validates signup and login payloads cleanly', () => {
        expect(
          signupSchema.safeParse({ name: 'Alice', email: 'alice@example.com', password: 'password123' }).success
        ).toBe(true);
        expect(
          signupSchema.safeParse({ name: '   ', email: 'alice@example.com', password: 'password123' }).success
        ).toBe(false);
        expect(
          signupSchema.safeParse({ name: 'Alice', email: 'alice@example.com', password: '123' }).success
        ).toBe(false);
        expect(loginSchema.safeParse({ email: 'alice@example.com', password: 'pw' }).success).toBe(true);
        expect(loginSchema.safeParse({ email: 'bad', password: '' }).success).toBe(false);
      });
    });
  });

  describe('Auth & Users Controller Behavior (Real Imports)', () => {
    it('signup rejects invalid body via Zod without hitting the database', async () => {
      const findSpy = jest.spyOn(prisma.user, 'findUnique');
      const { req, res } = createMockContext(undefined, { name: '', email: 'bad', password: '12' });

      await signup(req, res);

      expect(res.statusCode).toBe(400);
      expect(findSpy).not.toHaveBeenCalled();
    });

    it('login rejects invalid email format via Zod without hitting the database', async () => {
      const findSpy = jest.spyOn(prisma.user, 'findUnique');
      const { req, res } = createMockContext(undefined, { email: 'not-an-email', password: 'password123' });

      await login(req, res);

      expect(res.statusCode).toBe(400);
      expect(findSpy).not.toHaveBeenCalled();
    });

    it('setNominee prevents self-nomination', async () => {
      const { req, res } = createMockContext(
        { id: 'u1', name: 'Alice', email: 'alice@example.com', safetyLimit: 10000, nomineeId: null },
        { nomineeEmail: 'alice@example.com', safetyLimit: 5000 }
      );

      await setNominee(req, res);

      expect(res.statusCode).toBe(400);
      expect(res.data.error).toContain('cannot set yourself');
    });

    it('getMe computes ledger auditBalance from CREDIT minus DEBIT sums', async () => {
      jest.spyOn(prisma.user, 'findUnique').mockResolvedValueOnce({
        id: 'u1',
        name: 'Alice',
        email: 'alice@example.com',
        balanceCache: 48600,
        safetyLimit: 10000,
        nominee: null,
      } as any);
      jest
        .spyOn(prisma.ledgerEntry, 'aggregate')
        .mockResolvedValueOnce({ _sum: { amount: { toNumber: () => 50300 } } } as any)
        .mockResolvedValueOnce({ _sum: { amount: { toNumber: () => 1700 } } } as any);

      const { req, res } = createMockContext({ id: 'u1' });

      await getMe(req, res);

      expect(res.statusCode).toBe(200);
      expect(res.data.user.balance).toBe(48600);
      expect(res.data.user.auditBalance).toBe(48600);
    });
  });

  describe('SocketService Countdown Lifecycle (Real Import)', () => {
    it('tracks and clears countdown intervals safely on cancel or shutdown', () => {
      jest.useFakeTimers();
      try {
        socketService.startCountdown('tx-race', 'sender-1', 'receiver-1', 10);
        socketService.clearCountdown('tx-race');
        socketService.clearCountdown('non-existent'); // Safe idempotent call
        jest.advanceTimersByTime(15000);
      } finally {
        jest.useRealTimers();
      }
    });
  });
});
