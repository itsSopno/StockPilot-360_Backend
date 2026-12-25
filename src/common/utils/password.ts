import bcrypt from 'bcryptjs';

const SALT_ROUNDS = 10;

// Hash a plain password before saving it to the database
export async function hashPassword(plainPassword: string): Promise<string> {
  return bcrypt.hash(plainPassword, SALT_ROUNDS);
}

// Compare a login password with the stored hash
export async function verifyPassword(
  plainPassword: string,
  passwordHash: string,
): Promise<boolean> {
  return bcrypt.compare(plainPassword, passwordHash);
}
