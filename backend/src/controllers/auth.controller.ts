import { Request, Response } from 'express';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import { prisma } from '../config/db.js';

const JWT_SECRET = process.env.JWT_SECRET || 'safesend-premium-wallet-super-secret-jwt-key-2026';

export async function signup(req: Request, res: Response) {
  try {
    const { name, email, password } = req.body;

    if (!name || !email || !password) {
      return res.status(400).json({ error: 'Name, email, and password are required' });
    }

    if (password.length < 6) {
      return res.status(400).json({ error: 'Password must be at least 6 characters' });
    }

    const existingUser = await prisma.user.findUnique({ where: { email } });
    if (existingUser) {
      return res.status(400).json({ error: 'Email already registered' });
    }

    const passwordHash = await bcrypt.hash(password, 10);

    const newUser = await prisma.$transaction(async (tx) => {
      // 1. Ensure system user exists
      const system = await tx.user.upsert({
        where: { email: 'system@safesend.com' },
        update: {},
        create: {
          id: '00000000-0000-0000-0000-000000000000',
          name: 'SafeSend System',
          email: 'system@safesend.com',
          passwordHash: 'SYSTEM_DUMMY_PASSWORD_HASH',
          balanceCache: 1000000000.00,
          safetyLimit: 1000000000.00,
        },
      });

      // 2. Create the new user
      const user = await tx.user.create({
        data: {
          name,
          email,
          passwordHash,
          balanceCache: 50000.00,
          safetyLimit: 10000.00,
        },
      });

      // 3. Create a completed seed transaction from System to User
      const seedTx = await tx.transaction.create({
        data: {
          idempotencyKey: `seed-${user.id}`,
          senderId: system.id,
          receiverId: user.id,
          amount: 50000.00,
          status: 'COMPLETED',
          reason: 'Welcome balance seed',
          settlesAt: new Date(),
          resolvedAt: new Date(),
        },
      });

      // 4. Create Ledger entries (Debit System, Credit User)
      await tx.ledgerEntry.create({
        data: {
          transactionId: seedTx.id,
          userId: system.id,
          type: 'DEBIT',
          amount: 50000.00,
          balanceAfter: 999950000.00, // System balance after
        },
      });

      await tx.ledgerEntry.create({
        data: {
          transactionId: seedTx.id,
          userId: user.id,
          type: 'CREDIT',
          amount: 50000.00,
          balanceAfter: 50000.00,
        },
      });

      return user;
    });

    const token = jwt.sign(
      { userId: newUser.id, email: newUser.email },
      JWT_SECRET,
      { expiresIn: '24h' }
    );

    return res.status(201).json({
      message: 'Signup successful',
      token,
      user: {
        id: newUser.id,
        name: newUser.name,
        email: newUser.email,
        balance: 50000.00,
        safetyLimit: 10000.00,
      },
    });
  } catch (error) {
    console.error('Signup error:', error);
    return res.status(500).json({ error: 'Failed to create user' });
  }
}

export async function login(req: Request, res: Response) {
  try {
    const { email, password } = req.body;

    if (!email || !password) {
      return res.status(400).json({ error: 'Email and password are required' });
    }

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
      JWT_SECRET,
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
