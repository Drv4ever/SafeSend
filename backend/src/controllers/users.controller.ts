import { Request, Response } from 'express';
import { prisma } from '../config/db.js';
import { setNomineeSchema } from '../validators/transfer.validator.js';



// getMe() current user + nominee details laata hai.

export async function getMe(req: Request, res: Response) {
  try {
    if (!req.user) {
      return res.status(401).json({ error: 'Unauthorized' });
    }

    const user = await prisma.user.findUnique({
      where: { id: req.user.id },
      include: {
        nominee: {
          select: {
            id: true,
            name: true,
            email: true,
          },
        },
      },
    });

    if (!user) {
      return res.status(404).json({ error: 'User not found' });
    }

    // Verify cache vs ledger for audit verification
    // credit and debit ka sum should be equal 
    
    const credits = await prisma.ledgerEntry.aggregate({
      where: { userId: user.id, type: 'CREDIT' },
      _sum: { amount: true },
    });
    const debits = await prisma.ledgerEntry.aggregate({
      where: { userId: user.id, type: 'DEBIT' },
      _sum: { amount: true },
    });
    const actualBalance = (credits._sum.amount?.toNumber() || 0) - (debits._sum.amount?.toNumber() || 0);

    return res.status(200).json({
      user: {
        id: user.id,
        name: user.name,
        email: user.email,
        balance: Number(user.balanceCache),
        auditBalance: actualBalance,
        safetyLimit: Number(user.safetyLimit),
        nominee: user.nominee,
      },
    });
  } catch (error) {
    console.error('getMe error:', error);
    return res.status(500).json({ error: 'Failed to retrieve profile' });
  }
}

export async function setNominee(req: Request, res: Response) {
  try {
    if (!req.user) {
      return res.status(401).json({ error: 'Unauthorized' });
    }

    const validation = setNomineeSchema.safeParse(req.body);
    if (!validation.success) {
      return res.status(400).json({ error: validation.error.errors[0].message });
    }

    const { nomineeEmail, safetyLimit } = validation.data;

    if (nomineeEmail === req.user.email) {
      return res.status(400).json({ error: 'You cannot set yourself as your nominee' });
    }

    // Find nominee
    const nominee = await prisma.user.findUnique({
      where: { email: nomineeEmail },
    });

    if (!nominee) {
      return res.status(404).json({ error: 'Nominee user not found. Please verify the email.' });
    }

    // Update user
    const updatedUser = await prisma.user.update({
      where: { id: req.user.id },
      data: {
        nomineeId: nominee.id,
        safetyLimit: Number(safetyLimit),
      },
      include: {
        nominee: {
          select: {
            id: true,
            name: true,
            email: true,
          },
        },
      },
    });

    return res.status(200).json({
      message: 'Nominee and safety limit updated successfully',
      user: {
        id: updatedUser.id,
        name: updatedUser.name,
        email: updatedUser.email,
        balance: Number(updatedUser.balanceCache),
        safetyLimit: Number(updatedUser.safetyLimit),
        nominee: updatedUser.nominee,
      },
    });
  } catch (error) {
    console.error('setNominee error:', error);
    return res.status(500).json({ error: 'Failed to update nominee settings' });
  }
}
