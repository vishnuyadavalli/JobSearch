// Anonymization of personal data (PII) before sending to LLM.
// Replaces real data with placeholders, and restores it after receiving the LLM response.
//
// Objective: protect name, email, phone, LinkedIn, GitHub, and portfolio
// from being stored/trained by external LLM providers.

import { log } from './logger.js';
import type { Profile } from './types.js';

export interface AnonymizationMap {
  [realValue: string]: string;
}

// Fixed placeholders (deterministic to facilitate de-anonymization)
const PLACEHOLDERS = {
  name: '[CANDIDATE]',
  email: 'candidate@email.example',
  phone: '(00) 00000-0000',
  linkedin: 'https://linkedin.com/in/candidate',
  github: 'https://github.com/candidate',
  portfolio: 'https://candidate.dev',
} as const;

/**
 * Creates a copy of the profile with PII replaced by placeholders.
 * Returns the anonymized profile + map to revert.
 */
export function anonymizeProfile(profile: Profile): { profileAnonymous: Profile; map: AnonymizationMap } {
  const map: AnonymizationMap = {};

  // Only add to the map if the field has a real (non-empty) value
  if (profile.name) map[profile.name] = PLACEHOLDERS.name;
  if (profile.email) map[profile.email] = PLACEHOLDERS.email;
  if (profile.phone) map[profile.phone] = PLACEHOLDERS.phone;
  if (profile.linkedin) map[profile.linkedin] = PLACEHOLDERS.linkedin;
  if (profile.github) map[profile.github] = PLACEHOLDERS.github;
  if (profile.portfolio) map[profile.portfolio] = PLACEHOLDERS.portfolio;

  const profileAnonymous: Profile = {
    ...profile,
    name: PLACEHOLDERS.name,
    email: PLACEHOLDERS.email,
    phone: PLACEHOLDERS.phone,
    linkedin: PLACEHOLDERS.linkedin,
    github: PLACEHOLDERS.github,
    portfolio: PLACEHOLDERS.portfolio,
  };

  log('TOOL', `Profile anonymized for LLM submission (${Object.keys(map).length} fields replaced)`);

  return { profileAnonymous, map };
}

/**
 * Replaces placeholders back to real values in LLM-generated text.
 * Iterates through the inverted map (placeholder → real value) and performs global replacement.
 */
export function deanonymize(text: string, map: AnonymizationMap): string {
  let result = text;

  // Invert map: placeholder → real value
  for (const [realValue, placeholder] of Object.entries(map)) {
    // Global replacement (LLM might have used placeholder multiple times)
    result = result.replaceAll(placeholder, realValue);
  }

  return result;
}

/**
 * Creates a version of the profile for the main agent's system prompt.
 * Removes contact PII but keeps professional data + name.
 */
export function profileForSystemPrompt(profile: Profile): Record<string, unknown> {
  const { email, phone, linkedin, github, portfolio, resume_path, ...rest } = profile;
  return {
    ...rest,
    _note: 'Contact details omitted from prompt. Use the get_candidate_profile tool when you need to fill in email, phone, or links in forms.',
  };
}
