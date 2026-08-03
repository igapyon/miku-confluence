export function redactSensitiveText(value: string, secrets: readonly string[]): string {
  let redacted = value;
  for (const secret of secrets) {
    if (secret.length === 0) continue;
    redacted = redacted.replaceAll(secret, "[REDACTED]");
  }
  return redacted;
}
