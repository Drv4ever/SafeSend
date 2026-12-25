import { z } from 'zod';

export const signupSchema = z.object({
  name: z.string().trim().min(1, 'Name is required').max(120, 'Name cannot exceed 120 characters'),
  email: z.string().trim().email('Invalid email address'),
  password: z.string().min(6, 'Password must be at least 6 characters'),
});

export const loginSchema = z.object({
  email: z.string().trim().email('Invalid email address'),
  password: z.string().min(1, 'Password is required'),
});




// why particularly used zod 

// Q: Why did you use Zod instead of normal TypeScript interfaces?

// Answer:

// "TypeScript interfaces provide compile-time type checking, but incoming API requests come from external sources and cannot be trusted. TypeScript cannot guarantee that runtime data follows an interface. I used Zod to validate incoming request data at runtime, enforce business-related input constraints, and return meaningful validation errors before processing the request."