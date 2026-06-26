import { prisma } from '../src/config/db.js';
import app from '../src/app.js';
import http from 'http';
import crypto from 'crypto';
import bcrypt from 'bcryptjs';
import { redisConnection, transferQueue, transferWorker } from '../src/services/queue.service.js';

const PORT = 3333;
const BASE_URL = `http://localhost:${PORT}`;

async function sleep(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

// Function to seed database for a run
async function seedDatabase() {
  console.log('Cleaning database...');
  await prisma.ledgerEntry.deleteMany({});
  await prisma.transaction.deleteMany({});
  await prisma.user.deleteMany({
    where: {
      email: {
        in: ['sender@loadtest.com', 'system@safesend.com', ...Array.from({ length: 100 }, (_, i) => `receiver_${i}@loadtest.com`)]
      }
    }
  });

  console.log('Seeding system user...');
  const system = await prisma.user.create({
    data: {
      id: '00000000-0000-0000-0000-000000000000',
      name: 'SafeSend System',
      email: 'system@safesend.com',
      passwordHash: 'SYSTEM_DUMMY_PASSWORD_HASH',
      balanceCache: 1000000000.00,
      safetyLimit: 1000000000.00,
    }
  });

  console.log('Seeding sender with ₹50,000...');
  const senderHash = bcrypt.hashSync('password123', 10);
  const sender = await prisma.user.create({
    data: {
      name: 'Load Test Sender',
      email: 'sender@loadtest.com',
      passwordHash: senderHash,
      balanceCache: 50000.00,
      safetyLimit: 10000.00,
    }
  });

  // Create seed transaction and ledger entries
  const seedTx = await prisma.transaction.create({
    data: {
      idempotencyKey: `seed-${sender.id}`,
      senderId: system.id,
      receiverId: sender.id,
      amount: 50000.00,
      status: 'COMPLETED',
      resolvedAt: new Date(),
    }
  });

  await prisma.ledgerEntry.createMany({
    data: [
      {
        transactionId: seedTx.id,
        userId: system.id,
        type: 'DEBIT',
        amount: 50000.00,
        balanceAfter: 999950000.00,
      },
      {
        transactionId: seedTx.id,
        userId: sender.id,
        type: 'CREDIT',
        amount: 50000.00,
        balanceAfter: 50000.00,
      }
    ]
  });

  console.log('Seeding 100 receivers...');
  const receiverData = Array.from({ length: 100 }, (_, i) => ({
    name: `Receiver ${i}`,
    email: `receiver_${i}@loadtest.com`,
    passwordHash: 'DUMMY_HASH',
    balanceCache: 0.00,
    safetyLimit: 10000.00,
  }));

  await prisma.user.createMany({
    data: receiverData
  });

  return sender;
}

// Function to run the 100 concurrent transfers test
async function runTest(label: string, disableRowLock: boolean) {
  console.log(`\n========================================`);
  console.log(`RUNNING TEST: ${label}`);
  console.log(`Disable Row Lock: ${disableRowLock}`);
  console.log(`========================================`);

  // Configure row lock state
  process.env.DISABLE_ROW_LOCK = disableRowLock ? 'true' : 'false';

  const sender = await seedDatabase();

  // Start temporary Express server
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(PORT, resolve));
  console.log(`Test server listening on port ${PORT}`);

  try {
    // 1. Log in to get token
    console.log('Logging in sender...');
    const loginRes = await fetch(`${BASE_URL}/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: 'sender@loadtest.com',
        password: 'password123'
      })
    });

    if (!loginRes.ok) {
      const err = await loginRes.json();
      throw new Error(`Login failed: ${JSON.stringify(err)}`);
    }

    const { token } = (await loginRes.json()) as { token: string };
    console.log('Login successful. Sourced JWT.');

    // 2. Fire 100 concurrent transfers of ₹600 each
    // Original balance is 50,000. Max transfers allowed = floor(50000 / 600) = 83.
    // Over-spend occurs if > 83 transfers succeed.
    console.log('Firing 100 concurrent POST /transfer requests...');
    const requests = Array.from({ length: 100 }, (_, i) => {
      const idempotencyKey = crypto.randomUUID();
      return fetch(`${BASE_URL}/transfer`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${token}`
        },
        body: JSON.stringify({
          receiverEmail: `receiver_${i}@loadtest.com`,
          amount: 600.00,
          idempotencyKey
        })
      });
    });

    const responses = await Promise.all(requests);

    // 3. Count successes and failures
    let successCount = 0;
    let failCount = 0;

    for (const res of responses) {
      if (res.status === 201) {
        successCount++;
      } else {
        failCount++;
      }
    }

    console.log(`\nResults:`);
    console.log(`- Successes: ${successCount}`);
    console.log(`- Failures: ${failCount}`);

    // Wait a brief moment for any async db queries to settle
    await sleep(1000);

    // 4. Verify Sender Balance in DB
    const senderDb = await prisma.user.findUnique({
      where: { email: 'sender@loadtest.com' }
    });

    if (!senderDb) throw new Error('Sender not found in DB');

    const finalBalanceCache = Number(senderDb.balanceCache);

    // Get ledger audit balance
    const credits = await prisma.ledgerEntry.aggregate({
      where: { userId: senderDb.id, type: 'CREDIT' },
      _sum: { amount: true },
    });
    const debits = await prisma.ledgerEntry.aggregate({
      where: { userId: senderDb.id, type: 'DEBIT' },
      _sum: { amount: true },
    });
    const ledgerBalance = (credits._sum.amount?.toNumber() || 0) - (debits._sum.amount?.toNumber() || 0);

    console.log(`Database Audit:`);
    console.log(`- Sender balanceCache: ₹${finalBalanceCache}`);
    console.log(`- Sender ledgerAuditBalance: ₹${ledgerBalance}`);
    console.log(`- Total money sent: ₹${successCount * 600}`);
    console.log(`- Initial Balance: ₹50,000`);

    if (finalBalanceCache < 0) {
      console.log(`❌ FAIL: Sender balance is NEGATIVE (₹${finalBalanceCache})! Double spend occurred.`);
    } else {
      console.log(`✅ SUCCESS: Sender balance is non-negative (₹${finalBalanceCache}). No double spend.`);
    }

    if (successCount > 83) {
      console.log(`❌ FAIL: Total successful transfers (${successCount}) exceeded budget of 83! Over-spend occurred.`);
    } else {
      console.log(`✅ SUCCESS: Total successful transfers (${successCount}) is within budget (max 83).`);
    }

    return {
      label,
      disableRowLock,
      successCount,
      failCount,
      finalBalanceCache,
      ledgerBalance
    };
  } finally {
    // Close server
    await new Promise<void>((resolve) => server.close(() => resolve()));
    console.log('Test server shut down.');
  }
}

async function runAll() {
  try {
    const results = [];
    
    // Run WITHOUT lock
    const resWithoutLock = await runTest('Without Row-Level Locking', true);
    results.push(resWithoutLock);

    // Run WITH lock
    const resWithLock = await runTest('With Row-Level Locking (SELECT FOR UPDATE)', false);
    results.push(resWithLock);

    console.log(`\n========================================`);
    console.log(`LOAD TEST SUMMARY`);
    console.log(`========================================`);
    console.table(results.map(r => ({
      Scenario: r.label,
      'Row Locking': r.disableRowLock ? 'DISABLED' : 'ENABLED',
      Successes: r.successCount,
      Failures: r.failCount,
      'Final BalanceCache': `₹${r.finalBalanceCache}`,
      'Ledger Audit': `₹${r.ledgerBalance}`,
      Status: r.finalBalanceCache < 0 || r.successCount > 83 ? '❌ DOUBLE-SPEND' : '✅ PROTECTED'
    })));

  } catch (error) {
    console.error('Error running load test:', error);
  } finally {
    // Close connections so process exits cleanly
    await transferWorker.close();
    await transferQueue.close();
    await redisConnection.quit();
    await prisma.$disconnect();
  }
}

runAll();
