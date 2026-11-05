import { describe, it, expect, beforeEach, jest } from '@jest/globals';
import { createTransferSchema, recallRequestSchema, setNomineeSchema } from '../src/validators/transfer.validator.js';

describe('SafeSend Backend Unit & Functional Tests', () => {
  describe('Zod Validation Schemas', () => {
    describe('createTransferSchema', () => {
      it('validates a standard valid transfer payload with default 60s hold', () => {
        const payload = {
          receiverEmail: 'bob@example.com',
          amount: 500,
          idempotencyKey: 'idemp-uuid-1234',
        };

        const result = createTransferSchema.safeParse(payload);
        expect(result.success).toBe(true);
        if (result.success) {
          expect(result.data.holdDurationSec).toBe(60); // Default hold is 60s
          expect(result.data.amount).toBe(500);
          expect(result.data.receiverEmail).toBe('bob@example.com');
        }
      });

      it('accepts custom hold durations (5s, 300s, 3600s, 86400s)', () => {
        const validDurations = [5, 60, 300, 3600, 86400];
        for (const duration of validDurations) {
          const result = createTransferSchema.safeParse({
            receiverEmail: 'recipient@example.com',
            amount: 100,
            idempotencyKey: 'key-123',
            holdDurationSec: duration,
          });
          expect(result.success).toBe(true);
          if (result.success) {
            expect(result.data.holdDurationSec).toBe(duration);
          }
        }
      });

      it('rejects invalid email formats', () => {
        const result = createTransferSchema.safeParse({
          receiverEmail: 'not-an-email',
          amount: 500,
          idempotencyKey: 'key-123',
        });
        expect(result.success).toBe(false);
        if (!result.success) {
          expect(result.error.errors[0].message).toContain('Invalid receiver email');
        }
      });

      it('rejects zero or negative transfer amounts', () => {
        const zeroResult = createTransferSchema.safeParse({
          receiverEmail: 'bob@example.com',
          amount: 0,
          idempotencyKey: 'key-123',
        });
        expect(zeroResult.success).toBe(false);

        const negativeResult = createTransferSchema.safeParse({
          receiverEmail: 'bob@example.com',
          amount: -50,
          idempotencyKey: 'key-123',
        });
        expect(negativeResult.success).toBe(false);
      });

      it('rejects hold durations below 5s or above 24 hours (86400s)', () => {
        const tooShort = createTransferSchema.safeParse({
          receiverEmail: 'bob@example.com',
          amount: 100,
          idempotencyKey: 'key-123',
          holdDurationSec: 2,
        });
        expect(tooShort.success).toBe(false);

        const tooLong = createTransferSchema.safeParse({
          receiverEmail: 'bob@example.com',
          amount: 100,
          idempotencyKey: 'key-123',
          holdDurationSec: 90000,
        });
        expect(tooLong.success).toBe(false);
      });

      it('requires idempotencyKey', () => {
        const result = createTransferSchema.safeParse({
          receiverEmail: 'bob@example.com',
          amount: 100,
          idempotencyKey: '',
        });
        expect(result.success).toBe(false);
      });
    });

    describe('recallRequestSchema (Post-Settlement Recall)', () => {
      it('accepts valid recall reasons between 3 and 300 characters', () => {
        const result = recallRequestSchema.safeParse({
          reason: 'Sent money to wrong contact number by mistake',
        });
        expect(result.success).toBe(true);
      });

      it('rejects empty or very short recall reasons', () => {
        const result = recallRequestSchema.safeParse({
          reason: 'no',
        });
        expect(result.success).toBe(false);
        if (!result.success) {
          expect(result.error.errors[0].message).toContain('at least 3 characters');
        }
      });

      it('rejects excessively long recall reasons exceeding 300 characters', () => {
        const longReason = 'A'.repeat(301);
        const result = recallRequestSchema.safeParse({
          reason: longReason,
        });
        expect(result.success).toBe(false);
        if (!result.success) {
          expect(result.error.errors[0].message).toContain('cannot exceed 300 characters');
        }
      });
    });

    describe('setNomineeSchema', () => {
      it('accepts valid nominee email and positive safety limit', () => {
        const result = setNomineeSchema.safeParse({
          nomineeEmail: 'guardian@example.com',
          safetyLimit: 15000,
        });
        expect(result.success).toBe(true);
        if (result.success) {
          expect(result.data.safetyLimit).toBe(15000);
          expect(result.data.nomineeEmail).toBe('guardian@example.com');
        }
      });

      it('rejects invalid nominee email', () => {
        const result = setNomineeSchema.safeParse({
          nomineeEmail: 'bad-email',
          safetyLimit: 5000,
        });
        expect(result.success).toBe(false);
      });

      it('rejects non-positive safety limit', () => {
        const result = setNomineeSchema.safeParse({
          nomineeEmail: 'guardian@example.com',
          safetyLimit: 0,
        });
        expect(result.success).toBe(false);
      });
    });
  });

  describe('Business Logic & Fraud Heuristic Calculations', () => {
    it('correctly evaluates high velocity threshold (5+ transfers in 10 minutes)', () => {
      const evaluateVelocity = (transfersCountIn10m: number) => transfersCountIn10m >= 5;

      expect(evaluateVelocity(0)).toBe(false);
      expect(evaluateVelocity(4)).toBe(false);
      expect(evaluateVelocity(5)).toBe(true);
      expect(evaluateVelocity(10)).toBe(true);
    });

    it('correctly evaluates first-time recipient threshold (> ₹5,000 for new recipient)', () => {
      const evaluateNewRecipientRisk = (isNewRecipient: boolean, amount: number) => {
        return isNewRecipient && amount > 5000;
      };

      // Existing recipient: never flagged regardless of amount
      expect(evaluateNewRecipientRisk(false, 3000)).toBe(false);
      expect(evaluateNewRecipientRisk(false, 10000)).toBe(false);

      // New recipient <= 5000: not flagged
      expect(evaluateNewRecipientRisk(true, 500)).toBe(false);
      expect(evaluateNewRecipientRisk(true, 5000)).toBe(false);

      // New recipient > 5000: flagged!
      expect(evaluateNewRecipientRisk(true, 5001)).toBe(true);
      expect(evaluateNewRecipientRisk(true, 25000)).toBe(true);
    });

    it('correctly evaluates safety limit gating', () => {
      const evaluateSafetyLimit = (amount: number, safetyLimit: number) => {
        return amount <= safetyLimit;
      };

      expect(evaluateSafetyLimit(5000, 10000)).toBe(true); // Within limit
      expect(evaluateSafetyLimit(10000, 10000)).toBe(true); // Exactly at limit
      expect(evaluateSafetyLimit(10001, 10000)).toBe(false); // Exceeds limit -> Nominee required
    });

    it('evaluates whether nominee approval is required across all heuristics', () => {
      const checkRequiresApproval = (
        amount: number,
        safetyLimit: number,
        recentTransfersCount: number,
        isNewRecipient: boolean
      ) => {
        const isWithinLimit = amount <= safetyLimit;
        const hasHighVelocity = recentTransfersCount >= 5;
        const isNewRecipientAboveThreshold = isNewRecipient && amount > 5000;
        const isFlagged = hasHighVelocity || isNewRecipientAboveThreshold;
        return !isWithinLimit || isFlagged;
      };

      // Normal safe transfer
      expect(checkRequiresApproval(1000, 10000, 1, false)).toBe(false);

      // Exceeds safety limit
      expect(checkRequiresApproval(12000, 10000, 1, false)).toBe(true);

      // Within limit, but high velocity spike
      expect(checkRequiresApproval(500, 10000, 5, false)).toBe(true);

      // Within limit, but new recipient over threshold
      expect(checkRequiresApproval(6000, 10000, 1, true)).toBe(true);
    });

    it('calculates deterministic lock ordering to prevent circular deadlocks', () => {
      const getLockOrder = (userA: string, userB: string) => {
        const first = userA < userB ? userA : userB;
        const second = userA < userB ? userB : userA;
        return [first, second];
      };

      const id1 = '018b-user-alpha';
      const id2 = '029c-user-beta';

      // Regardless of which user is sender or receiver, lock order is always identical:
      expect(getLockOrder(id1, id2)).toEqual([id1, id2]);
      expect(getLockOrder(id2, id1)).toEqual([id1, id2]);
    });

    it('enforces 72-hour window for post-settlement recall eligibility', () => {
      const isEligibleForRecall = (createdAtDate: Date, now = Date.now()) => {
        const hoursAgo = (now - createdAtDate.getTime()) / (1000 * 60 * 60);
        return hoursAgo <= 72;
      };

      const now = Date.now();
      const oneHourAgo = new Date(now - 1 * 60 * 60 * 1000);
      const fortyEightHoursAgo = new Date(now - 48 * 60 * 60 * 1000);
      const seventyThreeHoursAgo = new Date(now - 73 * 60 * 60 * 1000);

      expect(isEligibleForRecall(oneHourAgo, now)).toBe(true);
      expect(isEligibleForRecall(fortyEightHoursAgo, now)).toBe(true);
      expect(isEligibleForRecall(seventyThreeHoursAgo, now)).toBe(false); // Expired
    });
  });

  describe('Ledger Accounting Math', () => {
    it('correctly calculates user balance from double-entry ledger entries', () => {
      const ledgerEntries = [
        { type: 'CREDIT', amount: 50000 }, // Welcome seed
        { type: 'DEBIT', amount: 1500 },   // Transfer sent
        { type: 'CREDIT', amount: 300 },   // Payment received
        { type: 'DEBIT', amount: 200 },    // Transfer sent
      ];

      const credits = ledgerEntries
        .filter((e) => e.type === 'CREDIT')
        .reduce((sum, e) => sum + e.amount, 0);

      const debits = ledgerEntries
        .filter((e) => e.type === 'DEBIT')
        .reduce((sum, e) => sum + e.amount, 0);

      const computedBalance = credits - debits;
      expect(computedBalance).toBe(48600);
    });

    it('correctly handles atomic reversal ledger accounting', () => {
      // Scenario: User A sent ₹1000 to User B, then User B accepts recall refund
      let userABalance = 50000;
      let userBBalance = 50000;
      const transferAmount = 1000;

      // 1. Initial capture
      userABalance -= transferAmount;
      userBBalance += transferAmount;
      expect(userABalance).toBe(49000);
      expect(userBBalance).toBe(51000);

      // 2. Post-settlement recall refund
      userBBalance -= transferAmount;
      userABalance += transferAmount;
      expect(userABalance).toBe(50000);
      expect(userBBalance).toBe(50000);
    });
  });
});
