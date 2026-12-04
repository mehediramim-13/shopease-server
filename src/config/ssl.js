/**
 * Supabase requires TLS. The session pooler and direct host both expose
 * *.supabase.com certificates, so rejectUnauthorized: false is intentional
 * (the alternative is an unverified TLS error on local development machines).
 */
export function sslFor(connectionString) {
  return new URL(connectionString).hostname.endsWith(".supabase.com")
    ? { rejectUnauthorized: false }
    : undefined;
}
