/** Rules for the password of the cloud account; used by the app and by the Worker. */
export const MIN_PASSWORD_LENGTH = 10;
const MAX_PASSWORD_LENGTH = 200;

/**
 * Low on purpose: the free Workers plan allows about 10 ms CPU per request. The length above and the limit on wrong
 * tries keep the account safe; the hash itself is stored beside the data it protects.
 */
export const PASSWORD_ITERATIONS = 10_000;

/** Phones and computers can write the same letter in two ways, and a pasted text can bring spaces along. */
export const normalizePassword = (password: string): string => password.normalize('NFC').trim();

export function isAllowedPassword(password: unknown): password is string {
  if (typeof password !== 'string') return false;
  const { length } = normalizePassword(password);
  return length >= MIN_PASSWORD_LENGTH && length <= MAX_PASSWORD_LENGTH;
}
