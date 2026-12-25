import { z } from 'zod';

export const createTransferSchema = z.object({
  receiverEmail: z.string().email('Invalid receiver email address'),
  amount: z.number().positive('Amount must be greater than zero'),
  idempotencyKey: z.string().min(1, 'Idempotency key is required'),
  holdDurationSec: z.number().int().min(5, 'Minimum hold is 5 seconds').max(86400, 'Maximum hold is 24 hours').optional().default(60),
});

export const recallRequestSchema = z.object({
  reason: z.string().trim().min(3, 'Reason must be at least 3 characters long').max(300, 'Reason cannot exceed 300 characters'),
});

export const rejectRecallSchema = z.object({
  reason: z.string().trim().max(300, 'Reason cannot exceed 300 characters').optional(),
});

export const setNomineeSchema = z.object({
  nomineeEmail: z.string().email('Invalid nominee email address'),
  safetyLimit: z.number().positive('Safety limit must be greater than zero'),
});


// why particularly used zod 

// Q: Why did you use Zod instead of normal TypeScript interfaces?

// Answer:

// "TypeScript interfaces provide compile-time type checking, but incoming API requests come from external sources and cannot be trusted. TypeScript cannot guarantee that runtime data follows an interface. I used Zod to validate incoming request data at runtime, enforce business-related input constraints, and return meaningful validation errors before processing the request."