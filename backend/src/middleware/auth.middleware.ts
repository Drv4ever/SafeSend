import { Request, Response, NextFunction } from 'express';
import jwt from 'jsonwebtoken';
import { prisma } from '../config/db.js';

const JWT_SECRET = process.env.JWT_SECRET || 'safesend-premium-wallet-super-secret-jwt-key-2026';

export interface TokenPayload {
  userId: string;
  email: string;
}

export async function requireAuth(req: Request, res: Response, next: NextFunction) {
  try {
    const authHeader = req.headers.authorization;
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      return res.status(401).json({ error: 'Authorization header missing or invalid' });
    }

    const token = authHeader.split(' ')[1];
    const decoded = jwt.verify(token, JWT_SECRET) as TokenPayload;

    const user = await prisma.user.findUnique({
      where: { id: decoded.userId },
      select: {
        id: true,
        name: true,
        email: true,
        safetyLimit: true,
        nomineeId: true,
      },
    });

    if (!user) {
      return res.status(401).json({ error: 'User not found or deleted' });
    }

    req.user = {
      id: user.id,
      name: user.name,
      email: user.email,
      safetyLimit: Number(user.safetyLimit),
      nomineeId: user.nomineeId,
    };

    next();
  } catch (error) {
    return res.status(401).json({ error: 'Invalid or expired token' });
  }
}
