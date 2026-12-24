import dotenv from 'dotenv';

dotenv.config();

function getJwtSecret(): string {
  const secret = process.env.JWT_SECRET?.trim();
  if (secret) {
    return secret;
  }

  if (process.env.NODE_ENV === 'test') {
    return 'safesend-test-jwt-secret-only';
  }

  throw new Error('Missing required environment variable: JWT_SECRET');
}

export const env = {
  PORT: Number(process.env.PORT) || 3000,
  JWT_SECRET: getJwtSecret(),
  REDIS_URL: process.env.REDIS_URL?.trim() || undefined,
  REDIS_HOST: process.env.REDIS_HOST || 'localhost',
  REDIS_PORT: Number(process.env.REDIS_PORT) || 6380,
};
