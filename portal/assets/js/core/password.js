// New-password rule shared by every form that sets a password (mirrors the backend, §21):
// at least 8 characters with at least one letter and one number. Never applied to sign-in.
export const PASSWORD_HELP = 'At least 8 characters, with a letter and a number.';

/** Problem message for a new password, or '' when it is fine (empty → '' so `required` handles it). */
export function passwordProblem(value) {
  const v = String(value || '');
  if (!v) return '';
  if (v.length < 8) return 'Use at least 8 characters.';
  if (!/[A-Za-z]/.test(v) || !/\d/.test(v)) return 'Include at least one letter and one number.';
  return '';
}

/** Keep the input's custom validity in sync with the rule (works with bindForm / formDialog validation). */
export function enforceStrongPassword(input) {
  if (!input) return;
  const sync = () => input.setCustomValidity(passwordProblem(input.value));
  input.addEventListener('input', sync);
  sync();
}
