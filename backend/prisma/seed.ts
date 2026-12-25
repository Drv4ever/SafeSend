
// A seed script is a script that automatically inserts initial or sample data into your database.
import bcrypt from 'bcryptjs';
import { prisma } from '../src/config/db.js';

const SYSTEM_USER_ID = '00000000-0000-0000-0000-000000000000';
const SYSTEM_INITIAL_BALANCE = 1000000000.0;
const SEED_AMOUNT = 50000.0;
// SEE ALREADY EXISTING USER FROM THE PREVIOUS USERE 
async function ensureDemoUser(name: string, email: string, passwordHash: string) {
  const existing = await prisma.user.findUnique({ where: { email } });
  if (existing) {
    return existing;
  }

  return prisma.$transaction(async (tx) => {
    const systemRows = await tx.$queryRaw<any[]>`
      SELECT id, "balanceCache" FROM "User" WHERE email = 'system@safesend.com' FOR UPDATE
    `;
    const systemId = systemRows[0].id as string;
    const systemBalanceAfter = Number(systemRows[0].balanceCache) - SEED_AMOUNT;

    await tx.$executeRaw`
      UPDATE "User" SET "balanceCache" = ${systemBalanceAfter} WHERE id = ${systemId}
    `;

    const user = await tx.user.create({
      data: {
        name,
        email,
        passwordHash,
        balanceCache: SEED_AMOUNT,
        safetyLimit: 10000.0,
      },
    });

    const seedTx = await tx.transaction.create({
      data: {
        idempotencyKey: `seed-${user.id}`,
        senderId: systemId,
        receiverId: user.id,
        amount: SEED_AMOUNT,
        status: 'COMPLETED',
        reason: 'Welcome balance seed',
        settlesAt: new Date(),
        resolvedAt: new Date(),
      },
    });

    await tx.ledgerEntry.createMany({
      data: [
        {
          transactionId: seedTx.id,
          userId: systemId,
          type: 'DEBIT',
          amount: SEED_AMOUNT,
          balanceAfter: systemBalanceAfter,
        },
        {
          transactionId: seedTx.id,
          userId: user.id,
          type: 'CREDIT',
          amount: SEED_AMOUNT,
          balanceAfter: SEED_AMOUNT,
        },
      ],
    });

    return user;
  });
}
// initialize everythig properly 

async function main() {
  console.log('Seeding SafeSend demo accounts...');

  await prisma.user.upsert({
    where: { email: 'system@safesend.com' },
    update: {},
    create: {
      id: SYSTEM_USER_ID,
      name: 'SafeSend System',
      email: 'system@safesend.com',
      passwordHash: 'SYSTEM_DUMMY_PASSWORD_HASH',
      balanceCache: SYSTEM_INITIAL_BALANCE,
      safetyLimit: SYSTEM_INITIAL_BALANCE,
    },
  });

  const passwordHash = await bcrypt.hash('password123', 10);

  const alice = await ensureDemoUser('Alice (Sender)', 'alice@safesend.com', passwordHash);
  await ensureDemoUser('Bob (Receiver)', 'bob@safesend.com', passwordHash);
  const guardian = await ensureDemoUser('Guardian (Nominee)', 'guardian@safesend.com', passwordHash);

  if (alice.nomineeId !== guardian.id) {
    await prisma.user.update({
      where: { id: alice.id },
      data: { nomineeId: guardian.id },
    });
  }

  console.log('Demo seed complete:');
  console.log('  - alice@safesend.com / password123 (nominee: guardian@safesend.com)');
  console.log('  - bob@safesend.com / password123');
  console.log('  - guardian@safesend.com / password123');
}


// Script end mein Prisma disconnect karta hai; failure par error print karke non-zero exit set karta hai.

main()
  .catch((err) => {
    console.error('Seed failed:', err);
    throw err;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
