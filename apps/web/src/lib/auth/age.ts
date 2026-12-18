/**
 * Age gating for account registration. Clouds.exchange offers leveraged-risk
 * crypto trading and is restricted to adults: the Terms require users to be
 * at least 18. Validation happens server-side on a self-declared birth date —
 * this is an attestation, not identity verification.
 */

export const MINIMUM_AGE_YEARS = 18;
export const MAXIMUM_AGE_YEARS = 120;

const BIRTH_DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

/** Returns an error message, or null when the birth date is acceptable. */
export function birthDateIssue(value: string, now: Date = new Date()): string | null {
  const match = BIRTH_DATE_RE.exec(value.trim());
  if (!match) return "Enter your date of birth as YYYY-MM-DD.";
  const [, y, m, d] = match;
  const year = Number(y);
  const month = Number(m);
  const day = Number(d);
  const date = new Date(Date.UTC(year, month - 1, day));
  // Reject rolled-over dates like 2001-02-31.
  if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) {
    return "Enter a valid date of birth.";
  }
  let age = now.getUTCFullYear() - year;
  const beforeBirthday =
    now.getUTCMonth() < month - 1 || (now.getUTCMonth() === month - 1 && now.getUTCDate() < day);
  if (beforeBirthday) age -= 1;
  if (age < MINIMUM_AGE_YEARS) return "You must be at least 18 years old to create an account.";
  if (age > MAXIMUM_AGE_YEARS) return "Enter a valid date of birth.";
  return null;
}
