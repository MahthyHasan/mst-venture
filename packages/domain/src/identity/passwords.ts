import { hash, verify } from '@node-rs/argon2';

// Argon2id (the library default) with the OWASP minimum settings:
// 19 MiB of memory, 2 passes, 1 lane. Each hash records its own settings.
const options = { memoryCost: 19_456, timeCost: 2, parallelism: 1 };

// Different keyboards can encode the same characters differently.
const normalize = (password: string) => password.normalize('NFKC');

export function hashPassword(password: string): Promise<string> {
  return hash(normalize(password), options);
}

let placeholder: Promise<string> | undefined;

/**
 * Checks a password. Without a stored hash it still does the same work and
 * returns false, so response time does not reveal whether an account exists.
 */
export async function verifyPassword(
  storedHash: string | undefined,
  password: string,
): Promise<boolean> {
  placeholder ??= hashPassword('placeholder for unknown accounts');
  const matches = await verify(
    storedHash ?? (await placeholder),
    normalize(password),
  );
  return storedHash !== undefined && matches;
}
