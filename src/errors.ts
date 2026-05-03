// Failure classification adapted from ApplyPilot
// https://github.com/nicognaW/ApplyPilot

// ========== PERMANENT FAILURES ==========
// Never retry — the job or situation will not change.
export const PERMANENT_FAILURES = new Set([
  'job_expired',            // Job closed or no longer exists
  'captcha',                // CAPTCHA detected (no handler yet)
  'session_expired',        // Login/session expired — needs re-login
  'ineligible_location',    // On-site/hybrid outside preferred area
  'already_applied',        // Candidate already applied to this job
  'account_needed',         // Needs to create account on specific platform
  'not_a_job',              // Page is not a job opening
  'sso_mandatory',          // Requires SSO (Google, Microsoft, etc.)
  'site_blocked',           // Site blocked access (ban, IP block)
  'cloudflare',             // Cloudflare/anti-bot protection active
  'incompatible_form',      // Form that the bot cannot fill
  'internal_job',           // Exclusive for internal employees
  'incompatible_language',  // Job requires language candidate doesn't have
]);

// ========== RETRYABLE FAILURES ==========
// Worth trying again — problem may be temporary.
export const RETRYABLE_FAILURES = new Set([
  'timeout',                // Network timeout
  'network_error',          // Connection error (DNS, TCP, etc.)
  'page_not_loaded',        // Page did not load correctly
  'server_error',           // HTTP 500, 502, 503, 504
  'element_not_found',      // Element disappeared from page (race condition)
  'upload_error',           // Failed to upload resume/file
  'mcp_error',              // Communication error with Playwright MCP
]);

export const MAX_ATTEMPTS = 3;

export function isPermanentFailure(failureCode: string): boolean {
  return PERMANENT_FAILURES.has(failureCode);
}

export function isRetryableFailure(failureCode: string): boolean {
  return RETRYABLE_FAILURES.has(failureCode);
}

// Exponential backoff: 5s → 15s → 45s
export function calculateBackoff(attempt: number): number {
  return 5000 * Math.pow(3, attempt - 1);
}

// Classifies API/network errors caught in the agent's catch block
export function classifyAPIError(message: string): 'rate_limit' | 'network' | 'fatal' {
  const msg = message.toLowerCase();

  if (msg.includes('429') || msg.includes('rate_limit') || msg.includes('resource_exhausted')) {
    return 'rate_limit';
  }

  if (
    msg.includes('econnrefused') ||
    msg.includes('econnreset') ||
    msg.includes('etimedout') ||
    msg.includes('enotfound') ||
    msg.includes('fetch failed') ||
    msg.includes('network') ||
    msg.includes('socket hang up') ||
    msg.includes('503') ||
    msg.includes('502') ||
    msg.includes('504')
  ) {
    return 'network';
  }

  return 'fatal';
}

// Backoff delay for rate limit (60s base, 120s, 240s)
export function calculateBackoffRateLimit(attempt: number): number {
  return 60000 * Math.pow(2, attempt - 1);
}
