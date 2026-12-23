import { prisma } from '../src/config/db.js';
import app from '../src/app.js';
import http from 'http';
import crypto from 'crypto';
import bcrypt from 'bcryptjs';
import { redisConnection, transferQueue, transferWorker } from '../src/services/queue.service.js';

const PORT = 3333;
const BASE_URL = `http://localhost:${PORT}`;
const INITIAL_BALANCE = 50000.0;
const TRANSFER_AMOUNT = 600.0;
const TOTAL_REQUESTS = 100;
const MAX_ALLOWED_SUCCESSES = Math.floor(INITIAL_BALANCE / TRANSFER_AMOUNT); // 83

async function sleep(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function seedDatabase() {
  console.log('Cleaning database...');
  await prisma.ledgerEntry.deleteMany({});
  await prisma.transaction.deleteMany({});
  await prisma.user.deleteMany({
    where: {
      email: {
        in: [
          'sender@loadtest.com',
          'guardian@loadtest.com',
          'system@safesend.com',
          ...Array.from({ length: TOTAL_REQUESTS }, (_, i) => `receiver_${i}@loadtest.com`),
        ],
      },
    },
  });

  console.log('Seeding system user...');
  const system = await prisma.user.create({
    data: {
      id: '00000000-0000-0000-0000-000000000000',
      name: 'SafeSend System',
      email: 'system@safesend.com',
      passwordHash: 'SYSTEM_DUMMY_PASSWORD_HASH',
      balanceCache: 999950000.0,
      safetyLimit: 1000000000.0,
    },
  });

  console.log('Seeding guardian nominee (prevents velocity guard from blocking before hold)...');
  const guardian = await prisma.user.create({
    data: {
      name: 'Load Test Guardian',
      email: 'guardian@loadtest.com',
      passwordHash: 'DUMMY_HASH',
      balanceCache: 0.0,
      safetyLimit: 10000.0,
    },
  });

  console.log(`Seeding sender with ₹${INITIAL_BALANCE.toLocaleString('en-IN')} and nominee assigned...`);
  const senderHash = bcrypt.hashSync('password123', 10);
  const sender = await prisma.user.create({
    data: {
      name: 'Load Test Sender',
      email: 'sender@loadtest.com',
      passwordHash: senderHash,
      balanceCache: INITIAL_BALANCE,
      safetyLimit: 10000.0,
      nomineeId: guardian.id,
    },
  });

  const seedTx = await prisma.transaction.create({
    data: {
      idempotencyKey: `seed-${sender.id}`,
      senderId: system.id,
      receiverId: sender.id,
      amount: INITIAL_BALANCE,
      status: 'COMPLETED',
      reason: 'Load test welcome seed',
      resolvedAt: new Date(),
    },
  });

  await prisma.ledgerEntry.createMany({
    data: [
      {
        transactionId: seedTx.id,
        userId: system.id,
        type: 'DEBIT',
        amount: INITIAL_BALANCE,
        balanceAfter: 999950000.0,
      },
      {
        transactionId: seedTx.id,
        userId: sender.id,
        type: 'CREDIT',
        amount: INITIAL_BALANCE,
        balanceAfter: INITIAL_BALANCE,
      },
    ],
  });

  console.log(`Seeding ${TOTAL_REQUESTS} receivers...`);
  await prisma.user.createMany({
    data: Array.from({ length: TOTAL_REQUESTS }, (_, i) => ({
      name: `Receiver ${i}`,
      email: `receiver_${i}@loadtest.com`,
      passwordHash: 'DUMMY_HASH',
      balanceCache: 0.0,
      safetyLimit: 10000.0,
    })),
  });

  return sender;
}

async function runTest(label: string, disableRowLock: boolean) {
  console.log(`\n========================================`);
  console.log(`RUNNING TEST: ${label}`);
  console.log(`Disable Row Lock: ${disableRowLock}`);
  console.log(`========================================`);

  process.env.DISABLE_ROW_LOCK = disableRowLock ? 'true' : 'false';

  await seedDatabase();
  await redisConnection.flushall();

  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(PORT, resolve));
  console.log(`Test server listening on port ${PORT}`);

  try {
    const loginRes = await fetch(`${BASE_URL}/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: 'sender@loadtest.com',
        password: 'password123',
      }),
    });

    if (!loginRes.ok) {
      const err = await loginRes.json();
      throw new Error(`Login failed: ${JSON.stringify(err)}`);
    }

    const { token } = (await loginRes.json()) as { token: string };

    // Each request uses a 1-hour hold so delayed auto-capture does not interfere mid-benchmark.
    // Because sender has a nominee configured, velocity-flagged transfers still reach hold(),
    // ensuring all 100 requests contend on sender.balanceCache.
    console.log(`Firing ${TOTAL_REQUESTS} concurrent POST /transfer requests of ₹${TRANSFER_AMOUNT}...`);
    const responses = await Promise.all(
      Array.from({ length: TOTAL_REQUESTS }, (_, i) =>
        fetch(`${BASE_URL}/transfer`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify({
            receiverEmail: `receiver_${i}@loadtest.com`,
            amount: TRANSFER_AMOUNT,
            idempotencyKey: crypto.randomUUID(),
            holdDurationSec: 3600,
          }),
        })
      )
    );

    const successCount = responses.filter((res) => res.status === 201).length;
    const failCount = responses.length - successCount;

    await sleep(1000);

    const senderDb = await prisma.user.findUnique({ where: { email: 'sender@loadtest.com' } });
    if (!senderDb) throw new Error('Sender not found in DB');

    const finalBalanceCache = Number(senderDb.balanceCache);
    const expectedBalanceCache = INITIAL_BALANCE - successCount * TRANSFER_AMOUNT;
    const balanceDrift = finalBalanceCache - expectedBalanceCache;

    const doubleSpend = finalBalanceCache < 0 || successCount > MAX_ALLOWED_SUCCESSES;
    const lostUpdate = Math.abs(balanceDrift) > 0.01;
    const status = doubleSpend
      ? '❌ DOUBLE-SPEND'
      : lostUpdate
        ? '⚠️ LOST UPDATE'
        : '✅ PROTECTED';

    console.log(`- Successes: ${successCount} (max budget: ${MAX_ALLOWED_SUCCESSES})`);
    console.log(`- Failures: ${failCount}`);
    console.log(`- Final balanceCache: ₹${finalBalanceCache}`);
    console.log(`- Expected balanceCache: ₹${expectedBalanceCache} (drift: ₹${balanceDrift})`);
    console.log(`- Verdict: ${status}`);

    return {
      label,
      disableRowLock,
      successCount,
      failCount,
      finalBalanceCache,
      expectedBalanceCache,
      balanceDrift,
      status,
    };
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
}

async function runAll() {
  try {
    const results = [
      await runTest('Without Row-Level Locking', true),
      await runTest('With Row-Level Locking (SELECT FOR UPDATE)', false),
    ];

    console.log(`\n========================================`);
    console.log(`LOAD TEST SUMMARY`);
    console.log(`========================================`);
    console.table(
      results.map((r) => ({
        Scenario: r.label,
        'Row Locking': r.disableRowLock ? 'DISABLED' : 'ENABLED',
        Successes: r.successCount,
        Failures: r.failCount,
        'Final Balance': `₹${r.finalBalanceCache}`,
        'Expected Balance': `₹${r.expectedBalanceCache}`,
        Drift: `₹${r.balanceDrift}`,
        Status: r.status,
      }))
    );
  } catch (error) {
    console.error('Error running load test:', error);
    process.exitCode = 1;
  } finally {
    await transferWorker.close();
    await transferQueue.close();
    await redisConnection.quit();
    await prisma.$disconnect();
  }
}

runAll();
