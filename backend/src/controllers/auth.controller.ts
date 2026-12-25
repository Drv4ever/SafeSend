import { Request, Response } from 'express';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import { prisma } from '../config/db.js';
import { env } from '../config/env.js';
import { loginSchema, signupSchema } from '../validators/auth.validator.js';

const SEED_AMOUNT = 50000.0;
const SYSTEM_USER_ID = '00000000-0000-0000-0000-000000000000';
const SYSTEM_INITIAL_BALANCE = 1000000000.0;

export async function signup(req: Request, res: Response) {
  try {
    const validation = signupSchema.safeParse(req.body);
    if (!validation.success) {
      return res.status(400).json({ error: validation.error.errors[0].message });
    }

    const { name, email, password } = validation.data;

    const existingUser = await prisma.user.findUnique({ where: { email } });
    if (existingUser) {
      return res.status(400).json({ error: 'Email already registered' });
    }

    const passwordHash = await bcrypt.hash(password, 10);

    const newUser = await prisma.$transaction(async (tx) => {
      // 1. Ensure system user exists
      await tx.user.upsert({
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

      // 2. Lock and decrement the system treasury balance accurately
      //  use for update to prevent race condition 
      
      const systemRows = await tx.$queryRaw<any[]>`
        SELECT id, "balanceCache" FROM "User" WHERE email = 'system@safesend.com' FOR UPDATE
      `;
      const systemId = systemRows[0].id as string;
      const systemBalanceAfter = Number(systemRows[0].balanceCache) - SEED_AMOUNT;

      await tx.$executeRaw`
        UPDATE "User" SET "balanceCache" = ${systemBalanceAfter} WHERE id = ${systemId}
      `;

      // 3. Create the new user
      const user = await tx.user.create({
        data: {
          name,
          email,
          passwordHash,
          balanceCache: SEED_AMOUNT,
          safetyLimit: 10000.0,
        },
      });

      // 4. Create a completed seed transaction from System to User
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

      // 5. Create Ledger entries (Debit System, Credit User)
      await tx.ledgerEntry.create({
        data: {
          transactionId: seedTx.id,
          userId: systemId,
          type: 'DEBIT',
          amount: SEED_AMOUNT,
          balanceAfter: systemBalanceAfter,
        },
      });

      await tx.ledgerEntry.create({
        data: {
          transactionId: seedTx.id,
          userId: user.id,
          type: 'CREDIT',
          amount: SEED_AMOUNT,
          balanceAfter: SEED_AMOUNT,
        },
      });

      return user;
    });

    const token = jwt.sign(
      { userId: newUser.id, email: newUser.email },
      env.JWT_SECRET,
      { expiresIn: '24h' }
    );

    return res.status(201).json({
      message: 'Signup successful',
      token,
      user: {
        id: newUser.id,
        name: newUser.name,
        email: newUser.email,
        balance: SEED_AMOUNT,
        safetyLimit: 10000.0,
      },
    });
  } catch (error) {
    console.error('Signup error:', error);
    return res.status(500).json({ error: 'Failed to create user' });
  }
}

export async function login(req: Request, res: Response) {
  try {
    const validation = loginSchema.safeParse(req.body);
    if (!validation.success) {
      return res.status(400).json({ error: validation.error.errors[0].message });
    }

    const { email, password } = validation.data;

    const user = await prisma.user.findUnique({ where: { email } });
    if (!user) {
      return res.status(401).json({ error: 'Invalid email or password' });
    }

    const isMatch = await bcrypt.compare(password, user.passwordHash);
    if (!isMatch) {
      return res.status(401).json({ error: 'Invalid email or password' });
    }

    const token = jwt.sign(
      { userId: user.id, email: user.email },
      env.JWT_SECRET,
      { expiresIn: '24h' }
    );

    return res.status(200).json({
      message: 'Login successful',
      token,
      user: {
        id: user.id,
        name: user.name,
        email: user.email,
        balance: Number(user.balanceCache),
        safetyLimit: Number(user.safetyLimit),
        nomineeId: user.nomineeId,
      },
    });
  } catch (error) {
    console.error('Login error:', error);
    return res.status(500).json({ error: 'Failed to authenticate user' });
  }
}
