import request from 'supertest';
import app from '../src/app.js';
import { prisma } from '../src/config/db.js';
import { simulatedWalletProvider } from '../src/services/payment-provider.js';
import { redisConnection, transferQueue, transferWorker } from '../src/services/queue.service.js';
import crypto from 'crypto';

describe('Transfer 60s Shield Integration Tests', () => {
  let userAToken: string;
  let userBEmail = 'receiver@shieldtest.com';
  let userAId: string;
  let userBId: string;

  beforeAll(async () => {
    process.env.NODE_ENV = 'test';

    // 1. Flush Redis to purg e any hanging BullMQ jobs from prior runs
    try {
      await redisConnection.flushall();
    } catch (err) {
      console.warn('Failed to flush redis:', err);
    }

    // 2. Clean DB (deleting child records first to respect FK constraints)
    await prisma.ledgerEntry.deleteMany({});
    await prisma.transaction.deleteMany({});
    await prisma.user.deleteMany({
      where: {
        email: { in: ['sender@shieldtest.com', 'receiver@shieldtest.com', 'system@safesend.com'] }
      }
    });

    // 2. Signup User A (Sender)
    const signupARes = await request(app)
      .post('/auth/signup')
      .send({
        name: 'Sender A',
        email: 'sender@shieldtest.com',
        password: 'password123',
      });
    
    expect(signupARes.status).toBe(201);
    userAToken = signupARes.body.token;
    userAId = signupARes.body.user.id;

    // 3. Signup User B (Receiver)
    const signupBRes = await request(app)
      .post('/auth/signup')
      .send({
        name: 'Receiver B',
        email: userBEmail,
        password: 'password123',
      });
    expect(signupBRes.status).toBe(201);
    userBId = signupBRes.body.user.id;
  });

  afterAll(async () => {
    // Clean up connections so Jest can exit cleanly
    await transferWorker.close();
    await transferQueue.close();
    await redisConnection.quit();
    await prisma.$disconnect();
  });

  test('Initiate a transfer below limit, then immediately cancel it (undo)', async () => {
    const amount = 1000.00;
    const idempotencyKey = crypto.randomUUID();

    // 1. Send transfer (starts as PENDING)
    const sendRes = await request(app)
      .post('/transfer')
      .set('Authorization', `Bearer ${userAToken}`)
      .send({
        receiverEmail: userBEmail,
        amount,
        idempotencyKey,
      });

    expect(sendRes.status).toBe(201);
    expect(sendRes.body.transaction.status).toBe('PENDING');
    const txId = sendRes.body.transaction.id;

    // Verify sender balanceCache has been decremented (hold active)
    const senderBeforeCancel = await prisma.user.findUnique({ where: { id: userAId } });
    expect(Number(senderBeforeCancel?.balanceCache)).toBe(49000.00); // 50,000 initial - 1,000 hold

    // 2. Cancel the transfer
    const cancelRes = await request(app)
      .post(`/transfer/${txId}/cancel`)
      .set('Authorization', `Bearer ${userAToken}`);

    expect(cancelRes.status).toBe(200);
    expect(cancelRes.body.transaction.status).toBe('CANCELLED');

    // Verify sender balanceCache has been refunded (hold released)
    const senderAfterCancel = await prisma.user.findUnique({ where: { id: userAId } });
    expect(Number(senderAfterCancel?.balanceCache)).toBe(50000.00); // Refunded back to 50,000

    // Verify receiver balanceCache is still 50,000 (no credit)
    const receiverAfterCancel = await prisma.user.findUnique({ where: { id: userBId } });
    expect(Number(receiverAfterCancel?.balanceCache)).toBe(50000.00); // Initial welcome seed of 50,000

    // Verify no ledger entries were created for this cancelled transaction
    const ledgerEntries = await prisma.ledgerEntry.findMany({ where: { transactionId: txId } });
    expect(ledgerEntries.length).toBe(0);
  });

  test('Initiate a transfer below limit and let it settle (auto-capture)', async () => {
    const amount = 2000.00;
    const idempotencyKey = crypto.randomUUID();

    // 1. Send transfer (starts as PENDING, test delay is 500ms)
    const sendRes = await request(app)
      .post('/transfer')
      .set('Authorization', `Bearer ${userAToken}`)
      .send({
        receiverEmail: userBEmail,
        amount,
        idempotencyKey,
      });

    expect(sendRes.status).toBe(201);
    const txId = sendRes.body.transaction.id;

    // Verify balance held
    const senderHeld = await prisma.user.findUnique({ where: { id: userAId } });
    expect(Number(senderHeld?.balanceCache)).toBe(48000.00); // 50,000 - 2,000 hold

    // 2. Wait for the 500ms delay + a bit of buffer (1000ms total) for worker to capture
    await new Promise((resolve) => setTimeout(resolve, 1000));

    // 3. Verify transaction is COMPLETED
    const txAfter = await prisma.transaction.findUnique({ where: { id: txId } });
    expect(txAfter?.status).toBe('COMPLETED');

    // Verify sender balanceCache is still 48,000 (capture doesn't deduct again)
    const senderFinal = await prisma.user.findUnique({ where: { id: userAId } });
    expect(Number(senderFinal?.balanceCache)).toBe(48000.00);

    // Verify receiver balanceCache is 52,000 (credited)
    const receiverFinal = await prisma.user.findUnique({ where: { id: userBId } });
    expect(Number(receiverFinal?.balanceCache)).toBe(52000.00); // 50,000 + 2,000 capture

    // Verify double-entry ledger rows exist
    const ledgerEntries = await prisma.ledgerEntry.findMany({ where: { transactionId: txId } });
    expect(ledgerEntries.length).toBe(2);

    const debitEntry = ledgerEntries.find(e => e.type === 'DEBIT');
    expect(debitEntry?.userId).toBe(userAId);
    expect(Number(debitEntry?.amount)).toBe(2000.00);
    expect(Number(debitEntry?.balanceAfter)).toBe(48000.00);

    const creditEntry = ledgerEntries.find(e => e.type === 'CREDIT');
    expect(creditEntry?.userId).toBe(userBId);
    expect(Number(creditEntry?.amount)).toBe(2000.00);
    expect(Number(creditEntry?.balanceAfter)).toBe(52000.00);
  });

  test('Nominee approval: set nominee, initiate transfer > safetyLimit, and approve', async () => {
    // 1. Get User B token
    const loginBRes = await request(app)
      .post('/auth/login')
      .send({ email: userBEmail, password: 'password123' });
    expect(loginBRes.status).toBe(200);
    const userBToken = loginBRes.body.token;

    // 2. Set User B as nominee for User A with safetyLimit = 5000
    const setNomineeRes = await request(app)
      .patch('/users/me/nominee')
      .set('Authorization', `Bearer ${userAToken}`)
      .send({
        nomineeEmail: userBEmail,
        safetyLimit: 5000
      });
    expect(setNomineeRes.status).toBe(200);
    expect(setNomineeRes.body.user.nominee.email).toBe(userBEmail);
    expect(setNomineeRes.body.user.safetyLimit).toBe(5000);

    // 3. Send 8000 (exceeds safetyLimit of 5000)
    const amount = 8000.00;
    const idempotencyKey = crypto.randomUUID();

    const sendRes = await request(app)
      .post('/transfer')
      .set('Authorization', `Bearer ${userAToken}`)
      .send({
        receiverEmail: userBEmail,
        amount,
        idempotencyKey,
      });

    expect(sendRes.status).toBe(201);
    expect(sendRes.body.transaction.status).toBe('REQUIRES_APPROVAL');
    const txId = sendRes.body.transaction.id;

    // Verify balance is held
    const senderHeld = await prisma.user.findUnique({ where: { id: userAId } });
    expect(Number(senderHeld?.balanceCache)).toBe(40000.00); // 48,000 (from previous test) - 8,000 hold

    // 4. Approve the transfer using User B token
    const approveRes = await request(app)
      .post(`/transfer/${txId}/approve`)
      .set('Authorization', `Bearer ${userBToken}`);

    expect(approveRes.status).toBe(200);
    expect(approveRes.body.transaction.status).toBe('COMPLETED');

    // Verify receiver is credited (52,000 from previous test + 8,000 = 60,000)
    const receiverFinal = await prisma.user.findUnique({ where: { id: userBId } });
    expect(Number(receiverFinal?.balanceCache)).toBe(60000.00);

    // Verify double-entry ledger entries exist
    const ledgerEntries = await prisma.ledgerEntry.findMany({ where: { transactionId: txId } });
    expect(ledgerEntries.length).toBe(2);
  });

  test('Nominee rejection: initiate transfer > safetyLimit and reject', async () => {
    // 1. Get User B token
    const loginBRes = await request(app)
      .post('/auth/login')
      .send({ email: userBEmail, password: 'password123' });
    const userBToken = loginBRes.body.token;

    // 2. Send 6000 (exceeds safetyLimit of 5000)
    const amount = 6000.00;
    const idempotencyKey = crypto.randomUUID();

    const sendRes = await request(app)
      .post('/transfer')
      .set('Authorization', `Bearer ${userAToken}`)
      .send({
        receiverEmail: userBEmail,
        amount,
        idempotencyKey,
      });

    expect(sendRes.status).toBe(201);
    expect(sendRes.body.transaction.status).toBe('REQUIRES_APPROVAL');
    const txId = sendRes.body.transaction.id;

    // Verify balance held (40,000 - 6,000 = 34,000)
    const senderHeld = await prisma.user.findUnique({ where: { id: userAId } });
    expect(Number(senderHeld?.balanceCache)).toBe(34000.00);

    // 3. Reject transfer using User B token
    const rejectRes = await request(app)
      .post(`/transfer/${txId}/reject`)
      .set('Authorization', `Bearer ${userBToken}`);

    expect(rejectRes.status).toBe(200);
    expect(rejectRes.body.transaction.status).toBe('REJECTED');

    // Verify balance refunded (34,000 + 6,000 = 40,000)
    const senderRefunded = await prisma.user.findUnique({ where: { id: userAId } });
    expect(Number(senderRefunded?.balanceCache)).toBe(40000.00);

    // Verify no ledger entries written
    const ledgerEntries = await prisma.ledgerEntry.findMany({ where: { transactionId: txId } });
    expect(ledgerEntries.length).toBe(0);
  });

  test('Fraud detection: velocity check triggers nominee approval on 6th transfer', async () => {
    // Clean database transactions first to ensure we start from exactly 0 transactions
    await prisma.ledgerEntry.deleteMany({});
    await prisma.transaction.deleteMany({});
    
    // User A has nominee configured (User B) from previous test.
    const amount = 1.00;

    // Send 5 rapid transfers
    for (let i = 0; i < 5; i++) {
      const res = await request(app)
        .post('/transfer')
        .set('Authorization', `Bearer ${userAToken}`)
        .send({
          receiverEmail: userBEmail,
          amount,
          idempotencyKey: crypto.randomUUID(),
        });
      expect(res.status).toBe(201);
      // Depending on timing, the first ones are PENDING
      expect(res.body.transaction.status).toBe('PENDING');
    }

    // Now fire the 6th transfer. This must trigger the velocity check and return REQUIRES_APPROVAL!
    const sixthRes = await request(app)
      .post('/transfer')
      .set('Authorization', `Bearer ${userAToken}`)
      .send({
        receiverEmail: userBEmail,
        amount,
        idempotencyKey: crypto.randomUUID(),
      });

    expect(sixthRes.status).toBe(201);
    expect(sixthRes.body.transaction.status).toBe('REQUIRES_APPROVAL');
    expect(sixthRes.body.transaction.reason).toBe('Flagged: high velocity (5+ transfers in 10m)');
  });
  test('Nominee offline inbox: fetches pending approvals via GET /transfers/pending-approvals', async () => {
    const loginBRes = await request(app)
      .post('/auth/login')
      .send({ email: userBEmail, password: 'password123' });
    const userBToken = loginBRes.body.token;

    const inboxRes = await request(app)
      .get('/transfers/pending-approvals')
      .set('Authorization', `Bearer ${userBToken}`);

    expect(inboxRes.status).toBe(200);
    expect(Array.isArray(inboxRes.body.pendingApprovals)).toBe(true);
    expect(inboxRes.body.pendingApprovals.length).toBeGreaterThan(0);
  });

  test('Post-settlement recall protocol: request recall and receiver accepts refund', async () => {
    const idempotencyKey = crypto.randomUUID();
    const sendRes = await request(app)
      .post('/transfer')
      .set('Authorization', `Bearer ${userAToken}`)
      .send({
        receiverEmail: userBEmail,
        amount: 500.00,
        idempotencyKey,
        holdDurationSec: 60,
      });

    expect(sendRes.status).toBe(201);
    const txId = sendRes.body.transaction.id;

    // Wait for auto-capture (test delay is 500ms)
    await new Promise((resolve) => setTimeout(resolve, 1000));

    const txCompleted = await prisma.transaction.findUnique({ where: { id: txId } });
    expect(txCompleted?.status).toBe('COMPLETED');

    // 2. Sender requests recall
    const recallRes = await request(app)
      .post(`/transfer/${txId}/recall`)
      .set('Authorization', `Bearer ${userAToken}`)
      .send({ reason: 'Sent to wrong contact by mistake' });

    expect(recallRes.status).toBe(200);
    expect(recallRes.body.transaction.status).toBe('RECALL_REQUESTED');
    expect(recallRes.body.transaction.recallReason).toBe('Sent to wrong contact by mistake');

    // 3. Receiver accepts recall
    const loginBRes = await request(app)
      .post('/auth/login')
      .send({ email: userBEmail, password: 'password123' });
    const userBToken = loginBRes.body.token;

    const acceptRes = await request(app)
      .post(`/transfer/${txId}/recall/accept`)
      .set('Authorization', `Bearer ${userBToken}`);

    expect(acceptRes.status).toBe(200);
    expect(acceptRes.body.transaction.status).toBe('RECALL_ACCEPTED');

    const ledgerEntries = await prisma.ledgerEntry.findMany({ where: { transactionId: txId } });
    expect(ledgerEntries.length).toBe(4);
  });

  test('Race condition: concurrent cancel vs capture allows exactly one winner', async () => {
    // Clear recent transactions so the velocity rule does not route this to REQUIRES_APPROVAL
    await prisma.ledgerEntry.deleteMany({});
    await prisma.transaction.deleteMany({});

    const senderBefore = await prisma.user.findUnique({ where: { id: userAId } });
    const receiverBefore = await prisma.user.findUnique({ where: { id: userBId } });
    const amount = 250.0;

    // NODE_ENV=test overrides hold delay to 500ms, so race immediately after creation.
    const sendRes = await request(app)
      .post('/transfer')
      .set('Authorization', `Bearer ${userAToken}`)
      .send({
        receiverEmail: userBEmail,
        amount,
        idempotencyKey: crypto.randomUUID(),
        holdDurationSec: 60,
      });

    expect(sendRes.status).toBe(201);
    const txId = sendRes.body.transaction.id;

    // Fire HTTP cancel and direct worker capture concurrently against the same row lock
    const [cancelOutcome, captureOutcome] = await Promise.allSettled([
      request(app)
        .post(`/transfer/${txId}/cancel`)
        .set('Authorization', `Bearer ${userAToken}`),
      simulatedWalletProvider.capture(txId),
    ]);

    const cancelWon = cancelOutcome.status === 'fulfilled' && cancelOutcome.value.status === 200;
    const captureWon = captureOutcome.status === 'fulfilled';

    // Exactly one state transition must win
    expect(cancelWon !== captureWon).toBe(true);

    const finalTx = await prisma.transaction.findUnique({ where: { id: txId } });
    const ledgerEntries = await prisma.ledgerEntry.findMany({ where: { transactionId: txId } });
    const senderAfter = await prisma.user.findUnique({ where: { id: userAId } });
    const receiverAfter = await prisma.user.findUnique({ where: { id: userBId } });

    if (cancelWon) {
      expect(finalTx?.status).toBe('CANCELLED');
      expect(ledgerEntries.length).toBe(0);
      expect(Number(senderAfter?.balanceCache)).toBe(Number(senderBefore?.balanceCache));
      expect(Number(receiverAfter?.balanceCache)).toBe(Number(receiverBefore?.balanceCache));
    } else {
      expect(finalTx?.status).toBe('COMPLETED');
      expect(ledgerEntries.length).toBe(2);
      expect(Number(senderAfter?.balanceCache)).toBe(Number(senderBefore?.balanceCache) - amount);
      expect(Number(receiverAfter?.balanceCache)).toBe(Number(receiverBefore?.balanceCache) + amount);
    }
  });
});
