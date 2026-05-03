import { createHash } from 'crypto';
import { log } from './logger.js';
import { gerarTextoAux } from './llm-adapter.js';
import { anonimizarProfile, desanonimizar } from './anonymization.js';
import type { Profile } from './types.js';

// Memory cache to avoid generating the same cover letter twice
const generatedCache = new Map<string, string>();

// ========== PROMPT ==========

function buildCoverLetterPrompt(profile: Profile, jobDescription: string, company: string, jobTitle: string): string {
  return `You are a professional cover letter writer for job applications.

Your task: write a short, natural, and personalized cover letter for the position described below.

## ABSOLUTE RULES

1. Use ONLY real information from the candidate profile. DO NOT invent experiences, projects, or skills.
2. The letter should have between 3 to 5 short paragraphs (maximum 150 words total).
3. Write in professional yet human English — avoid clichés like "I am passionate about technology" or "I am looking for new challenges".
4. DO NOT repeat the entire resume. Highlight only 2-3 most relevant points for THIS job.
5. Mention the company name and the job title to show that the letter is personalized.
6. End with availability for a conversation, without being sycophantic.

## REAL CANDIDATE PROFILE

Name: ${profile.nome}
Title: ${profile.professional_title}
Experience: ${profile.years_experience} year(s)
Stack: ${profile.main_stack.join(', ')}
Databases: ${(profile.databases ?? []).join(', ')}
Summary: ${profile.professional_summary}
Experiences:
${(profile.experiences ?? []).map(e => `- ${e.empresa} (${e.cargo}, ${e.periodo}): ${e.descricao}`).join('\n')}

## JOB

Company: ${company}
Role: ${jobTitle}
Description:
${jobDescription}

## FINAL INSTRUCTION

Return ONLY the text of the cover letter. No formal greeting ("Dear hiring manager"), no "Sincerely" at the end — just the direct content the candidate would paste into a form text field.

REMINDER: If the job asks for a technology the candidate DOES NOT have, DO NOT mention it. Focus on the intersections between the profile and the job.`;
}

// ========== GENERATION ==========

export async function generateCoverLetter(
  geminiApiKey: string,
  geminiModel: string,
  profile: Profile,
  jobDescription: string,
  company: string,
  jobTitle: string,
): Promise<{ text: string; source: 'generated' | 'cache' }> {
  // Hash cache
  const hash = createHash('md5')
    .update(`${company}|${jobTitle}|${jobDescription.substring(0, 300)}`)
    .digest('hex')
    .substring(0, 12);

  if (generatedCache.has(hash)) {
    log('TOOL', `Cover letter found in cache (hash: ${hash})`);
    return { text: generatedCache.get(hash)!, source: 'cache' };
  }

  log('TOOL', `Generating cover letter for ${jobTitle} at ${company}...`);

  // Anonymize PII before sending to LLM
  const { profileAnonymous, map } = anonymizeProfile(profile);

  const prompt = buildCoverLetterPrompt(profileAnonymous, jobDescription, company, jobTitle);
  const response = await generateTextAux(prompt, 'cover_letter');

  let text = deanonymize(response.text, map);

  // Clean potential markdown artifacts
  if (text.startsWith('```')) {
    text = text.replace(/^```\w*\n?/, '').replace(/\n?```$/, '').trim();
  }

  if (!text || text.length < 50) {
    throw new Error('Generated cover letter is too short or empty');
  }

  // Validation: check if skills were fabricated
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
    log('WARN', `Cover letter mentioned fabricated skills: ${fabricated.join(', ')}. Regenerating...`);
    const response2 = await generateTextAux(
      prompt + '\n\nRENEWED ATTENTION: You ERRED in the previous attempt and mentioned technologies the candidate DOES NOT possess. Use ONLY: ' + profile.main_stack.join(', '),
      'cover_letter_retry',
    );
    text = deanonymize(response2.text, map);
    if (text.startsWith('```')) {
      text = text.replace(/^```\w*\n?/, '').replace(/\n?```$/, '').trim();
    }
  }

  generatedCache.set(hash, text);
  log('TOOL', `Cover letter generated (${text.length} chars)`);

  return { text, source: 'generated' };
}
