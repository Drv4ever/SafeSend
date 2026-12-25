import { User } from '@prisma/client';

// Express Request type extend karke optional req.user ka shape declare karta hai.
// Isse controllers/middleware mein user ID, email, limit aur nominee ID typed hote hain.


// Why is there a ? after user?
// user?

// It means this property is optional.

// Why?

// Because not every request is authenticated.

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
