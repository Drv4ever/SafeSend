import { User } from '@prisma/client';

declare global {
  namespace Express {
    interface Request {
      user?: {
        id: string;
        name: string;
        email: string;
        safetyLimit: number;
        nomineeId: string | null;
      };
    }
  }
}
export {};
