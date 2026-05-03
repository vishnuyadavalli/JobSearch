// Generation of personalized messages for recruiters/hiring managers.
// Separate module that generates short, personalized messages
// to send via LinkedIn (connection request with note).
//
// LinkedIn limit: 300 characters for connection note.

import { createHash } from 'crypto';
import { log } from './logger.js';
import { generateTextAux } from './llm-adapter.js';
import { anonymizeProfile, deanonymize } from './anonymization.js';
import type { Profile } from './types.js';

// Memory cache to avoid generating the same message twice
const generatedCache = new Map<string, string>();

// ========== PROMPT ==========

function buildRecruiterMessagePrompt(
  profile: Profile,
  recruiterName: string,
  recruiterRole: string,
  company: string,
  jobTitle: string,
  jobDescription: string,
): string {
  return `You are an expert in professional networking on LinkedIn.

Your task: write a SHORT and personalized note to send with a LinkedIn connection request to the recruiter/hiring manager of a job.

## ABSOLUTE RULES

1. MAXIMUM 280 characters (LinkedIn limit is 300, but leave a margin).
2. Use ONLY real information from the candidate profile. DO NOT invent anything.
3. Write in professional and direct English.
4. Mention the recruiter's NAME to personalize (if available).
5. Mention the specific JOB to show it's not spam.
6. Highlight 1-2 skills that match the job.
7. End with interest in talking, without being sycophantic.
8. DO NOT use formal greetings ("Dear"), DO NOT use "Sincerely".
9. DO NOT use emojis. DO NOT use excessive exclamation points.
10. Don't sound like a bot — sound like a real professional networking.

## REAL CANDIDATE PROFILE

Name: ${profile.nome}
Title: ${profile.professional_title}
Experience: ${profile.years_experience} year(s)
Stack: ${profile.main_stack.join(', ')}
Summary: ${profile.professional_summary}

## RECRUITER/HIRING MANAGER

Name: ${recruiterName || 'not provided'}
Role: ${recruiterRole || 'not provided'}
Company: ${company}

## JOB

Role: ${jobTitle}
Description (summary):
${jobDescription.substring(0, 500)}

## EXAMPLES OF GOOD NOTES (for tone/style reference)

- "Hi Maria, I saw the Backend Dev role at Company X and am interested. I've worked with Java and Node.js for 2 years and have experience with REST APIs. I'd love to chat about the opportunity."
- "Hello John, I applied for Fullstack at Company Y. My React + TypeScript background is relevant to the position. Happy to share more details if you're interested."

## FINAL INSTRUCTION

Return ONLY the text of the note. No quotes, no formatting, no explanation.
Count the characters — MAXIMUM 280. If it's over, rewrite it shorter.

REMINDER: If the job asks for a technology the candidate DOES NOT have, DO NOT mention it. Focus on intersections.`;
}

// ========== GENERATION ==========

export async function generateRecruiterMessage(
  geminiApiKey: string,
  geminiModel: string,
  profile: Profile,
  args: {
    recruiterName: string;
    recruiterRole: string;
    company: string;
    jobTitle: string;
    jobDescription: string;
  },
): Promise<string> {
  const { recruiterName, recruiterRole, company, jobTitle, jobDescription } = args;

  // Hash cache
  const hash = createHash('md5')
    .update(`msg|${recruiterName}|${company}|${jobTitle}`)
    .digest('hex')
    .substring(0, 12);

  if (generatedCache.has(hash)) {
    log('TOOL', `Recruiter message found in cache (hash: ${hash})`);
    return generatedCache.get(hash)!;
  }

  log('TOOL', `Generating message for recruiter ${recruiterName || '(no name)'} at ${company}...`);

  // Anonymize PII before sending to LLM
  const { profileAnonymous, map } = anonymizeProfile(profile);

  const prompt = buildRecruiterMessagePrompt(
    profileAnonymous, recruiterName, recruiterRole, company, jobTitle, jobDescription,
  );

  const response = await generateTextAux(prompt, 'recruiter_message');

  let text = deanonymize(response.text, map);

  // Clean potential markdown artifacts
  if (text.startsWith('```')) {
    text = text.replace(/^```\w*\n?/, '').replace(/\n?```$/, '').trim();
  }

  // Remove surrounding quotes
  if ((text.startsWith('"') && text.endsWith('"')) || (text.startsWith("'") && text.endsWith("'"))) {
    text = text.slice(1, -1);
  }

  if (!text || text.length < 20) {
    throw new Error('Generated recruiter message is too short or empty');
  }

  // Truncate if over limit (280 chars)
  if (text.length > 280) {
    log('WARN', `Recruiter message with ${text.length} chars — truncating to 280`);
    const truncated = text.substring(0, 280);
    const lastPunctuation = Math.max(
      truncated.lastIndexOf('.'),
      truncated.lastIndexOf('!'),
      truncated.lastIndexOf('?'),
    );
    text = lastPunctuation > 200 ? truncated.substring(0, lastPunctuation + 1) : truncated;
  }

  // Anti-fabrication validation
  const textLower = text.toLowerCase();
  const fabricatedSkills = [
    'python', 'django', 'golang', 'rust', 'c#', '.net',
    'angular', 'vue.js', 'svelte', 'kubernetes', 'terraform',
    'machine learning', 'deep learning', 'scala', 'kotlin',
    'php', 'laravel', 'ruby', 'rails',
  ];

  const realSkills = profile.main_stack.map(s => s.toLowerCase());
  const fabricated = fabricatedSkills.filter(s =>
    textLower.includes(s) && !realSkills.some(r => r.includes(s)),
  );

  if (fabricated.length > 0) {
    log('WARN', `Recruiter message mentioned fabricated skills: ${fabricated.join(', ')}. Regenerating...`);
    const response2 = await generateTextAux(
      prompt + '\n\nATTENTION: You mentioned FALSE technologies. Use ONLY: ' + profile.main_stack.join(', ') + '. MAXIMUM 280 characters.',
      'recruiter_message_retry',
    );
    text = deanonymize(response2.text, map);
    if (text.startsWith('```')) {
      text = text.replace(/^```\w*\n?/, '').replace(/\n?```$/, '').trim();
    }
    if (text.length > 280) {
      text = text.substring(0, 280);
    }
  }

  generatedCache.set(hash, text);
  log('TOOL', `Recruiter message generated (${text.length} chars)`);

  return text;
}
