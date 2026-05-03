import { readFileSync, writeFileSync, mkdirSync, existsSync } from 'fs';
import { execSync } from 'child_process';
import { createHash } from 'crypto';
import path from 'path';
import { fileURLToPath } from 'url';
import { log } from './logger.js';
import { generateTextAux } from './llm-adapter.js';
import { anonymizeProfile, deanonymize } from './anonymization.js';
import type { Profile } from './types.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const TAILORED_DIR = path.resolve(__dirname, '..', 'curriculos', '_tailored');

// Memory cache to avoid generating the same resume twice in the same execution
const generatedCache = new Map<string, string>();

// ========== BASE HTML TEMPLATE ==========

export function generateBaseHTML(profile: Profile): string {
  const experiencesHTML = (profile.experiences ?? []).map(exp => `
    <h3>${exp.empresa} — ${exp.cargo} <span class="period">(${exp.periodo})</span></h3>
    <ul>
      ${exp.descricao.split('. ').filter(Boolean).map(item => `<li>${item.trim().replace(/\.$/, '')}.</li>`).join('\n      ')}
    </ul>
  `).join('\n');

  const categorizedSkills = categorizeSkills(profile);

  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<style>
  @page { margin: 18mm 18mm 14mm 18mm; size: A4; }
  body { font-family: 'Segoe UI', Tahoma, Geneva, Verdana, sans-serif; color: #222; line-height: 1.5; margin: 0; padding: 28px 36px; max-width: 800px; }
  h1 { font-size: 26px; margin-bottom: 2px; color: #111; }
  .contact { font-size: 13px; color: #444; margin-bottom: 2px; }
  .contact a { color: #1a73e8; text-decoration: none; }
  h2 { font-size: 15px; margin: 14px 0 6px 0; color: #111; border-bottom: 1px solid #ccc; padding-bottom: 3px; text-transform: uppercase; letter-spacing: 0.5px; }
  h3 { font-size: 14px; margin: 10px 0 4px 0; color: #222; }
  .period { color: #555; font-weight: normal; font-size: 13px; }
  p { margin: 4px 0; font-size: 13.5px; }
  ul { margin: 4px 0 8px 18px; padding: 0; }
  li { font-size: 13px; margin-bottom: 3px; }
  .skills-line { font-size: 13px; margin: 3px 0; }
  .skills-line strong { color: #111; }
</style>
</head>
<body>

<h1>${profile.nome}</h1>
<div class="contact">${profile.telefone} | ${profile.email}</div>
<div class="contact"><a href="${profile.linkedin}">LinkedIn</a> | <a href="${profile.github}">GitHub</a>${profile.portfolio ? ` | <a href="${profile.portfolio}">Portfolio</a>` : ''}</div>

<h2>Professional Summary</h2>
<p>{{SUMMARY}}</p>

<h2>Professional Experience</h2>
{{EXPERIENCES}}

<h2>Technical Skills</h2>
{{SKILLS}}

<h2>Languages</h2>
<p>${profile.extra_info?.idiomas ?? 'English (fluent)'}</p>

</body>
</html>`.replace('{{EXPERIENCES}}', experiencesHTML)
    .replace('{{SKILLS}}', categorizedSkills);
}

function categorizeSkills(profile: Profile): string {
  const backend = ['Java', 'Node.js', 'Camunda BPM'];
  const frontend = ['React', 'Next.js', 'Tailwind'];
  const mobile = ['React Native', 'Expo'];
  const devops = ['Docker'];
  const databases = profile.databases ?? [];
  const methodologies = profile.methodologies ?? [];

  const filter = (list: string[]) =>
    list.filter(s => profile.main_stack.includes(s));

  const lines: string[] = [];

  const be = filter(backend);
  if (be.length) lines.push(`<p class="skills-line"><strong>Backend:</strong> ${be.join(', ')}</p>`);

  const fe = filter(frontend);
  if (fe.length) lines.push(`<p class="skills-line"><strong>Frontend:</strong> ${fe.join(', ')}</p>`);

  const mb = filter(mobile);
  if (mb.length) lines.push(`<p class="skills-line"><strong>Mobile:</strong> ${mb.join(', ')}</p>`);

  lines.push(`<p class="skills-line"><strong>Languages:</strong> ${profile.main_stack.filter(s => ['Java', 'TypeScript'].includes(s)).join(', ')}</p>`);

  if (databases.length) lines.push(`<p class="skills-line"><strong>Databases:</strong> ${databases.join(', ')}</p>`);

  const dv = filter(devops);
  if (dv.length) lines.push(`<p class="skills-line"><strong>DevOps:</strong> ${dv.join(', ')}, CI/CD, Git</p>`);

  if (methodologies.length) lines.push(`<p class="skills-line"><strong>Methodologies:</strong> ${methodologies.join(', ')}</p>`);

  return lines.join('\n');
}

// ========== PROMPT FOR GEMINI ==========

function buildTailoringPrompt(htmlBase: string, jobDescription: string, profile: Profile): string {
  return `You are an expert in resume optimization for ATS (Applicant Tracking System) systems.

Your task: receive an HTML resume and a job description, and REORGANIZE the resume to maximize compatibility with the job.

## ABSOLUTE RULES (VIOLATION = FAILURE)

1. ONLY use information that exists in the candidate profile below. You CANNOT invent ANYTHING.
2. DO NOT add technologies, frameworks, tools, or skills that the candidate DOES NOT possess.
3. DO NOT change dates, company names, or job titles.
4. DO NOT exaggerate responsibilities or invent projects.
5. DO NOT add certifications, courses, or education that do not exist in the profile.

## WHAT YOU CAN DO

1. REWRITE the professional summary to highlight relevant aspects for this specific job (using only real facts from the profile).
2. REORDER experience bullet points to put the most relevant ones first.
3. REWRITE bullet points to emphasize aspects that coincide with the job (without changing the meaning).
4. REORDER skill categories to put the most relevant ones first.
5. REMOVE irrelevant bullet points (keep at least 3 per experience).

## REAL CANDIDATE PROFILE (SOURCE OF TRUTH)

Real technologies: ${profile.main_stack.join(', ')}
Real databases: ${(profile.databases ?? []).join(', ')}
Real methodologies: ${(profile.methodologies ?? []).join(', ')}
Years of experience: ${profile.years_experience}
Experiences:
${(profile.experiences ?? []).map(e => `- ${e.empresa} (${e.cargo}, ${e.periodo}): ${e.descricao}`).join('\n')}

## JOB DESCRIPTION

${jobDescription}

## CURRENT HTML RESUME

${htmlBase}

## FINAL INSTRUCTION

Return ONLY the complete HTML of the optimized resume. No explanations, no markdown, no comments. Just the pure HTML (starting with <!DOCTYPE html> and ending with </html>).

FINAL REMINDER: If the job asks for a technology the candidate DOES NOT have, DO NOT add it. Just highlight the technologies they DO have that match the job.`;
}

// ========== RESUME GENERATION ==========

export async function generateTailoredResume(
  geminiApiKey: string,
  geminiModel: string,
  profile: Profile,
  jobDescription: string,
): Promise<{ pdfPath: string; htmlPath: string; source: 'generated' | 'cache' }> {
  // Generate description hash for cache
  const hash = createHash('md5').update(jobDescription.substring(0, 500)).digest('hex').substring(0, 12);
  const cacheKey = hash;

  // Check memory cache
  if (generatedCache.has(cacheKey)) {
    const pdfPath = generatedCache.get(cacheKey)!;
    log('TOOL', `Tailored resume found in cache: ${pdfPath}`);
    return { pdfPath, htmlPath: pdfPath.replace('.pdf', '.html'), source: 'cache' };
  }

  // Check disk cache
  if (!existsSync(TAILORED_DIR)) {
    mkdirSync(TAILORED_DIR, { recursive: true });
  }

  const pdfName = `resume_${hash}.pdf`;
  const htmlName = `resume_${hash}.html`;
  const pdfPath = path.join(TAILORED_DIR, pdfName);
  const htmlPath = path.join(TAILORED_DIR, htmlName);

  if (existsSync(pdfPath)) {
    log('TOOL', `Tailored resume found on disk: ${pdfName}`);
    generatedCache.set(cacheKey, pdfPath);
    return { pdfPath, htmlPath, source: 'cache' };
  }

  // Anonymize PII before sending to LLM
  const { profileAnonymous, map } = anonymizeProfile(profile);

  // Generate base HTML with anonymized data
  const baseHTML = generateBaseHTML(profileAnonymous);

  // Call LLM to optimize HTML
  log('TOOL', `Generating tailored resume for job (hash: ${hash})...`);

  const prompt = buildTailoringPrompt(baseHTML, jobDescription, profileAnonymous);

  let optimizedHTML: string;

  try {
    const response = await generateTextAux(prompt, 'curriculo_tailored');

    optimizedHTML = response.text;

    // Clean potential markdown artifacts
    if (optimizedHTML.startsWith('```html')) {
      optimizedHTML = optimizedHTML.slice(7);
    }
    if (optimizedHTML.startsWith('```')) {
      optimizedHTML = optimizedHTML.slice(3);
    }
    if (optimizedHTML.endsWith('```')) {
      optimizedHTML = optimizedHTML.slice(0, -3);
    }
    optimizedHTML = optimizedHTML.trim();

    if (!optimizedHTML.includes('<!DOCTYPE html') && !optimizedHTML.includes('<html')) {
      throw new Error('Gemini returned a response that is not valid HTML');
    }

    // Restore real data (name, email, phone, links) in HTML
    optimizedHTML = deanonymize(optimizedHTML, map);
  } catch (error) {
    const msg = error instanceof Error ? error.message : String(error);
    log('ERROR', `Failed to generate tailored resume: ${msg}`);
    throw error;
  }

  // Validate that the HTML does not contain fabricated skills
  const validation = validateHTML(optimizedHTML, profile);
  if (!validation.valid) {
    log('WARN', `Tailored resume rejected: ${validation.reason}`);
    log('WARN', 'Using base HTML without tailoring as a safety fallback.');
    optimizedHTML = baseHTML.replace('{{SUMMARY}}', profile.professional_summary);
    optimizedHTML = deanonymize(optimizedHTML, map);
  }

  // Save HTML
  writeFileSync(htmlPath, optimizedHTML);
  log('TOOL', `Tailored HTML saved: ${htmlName}`);

  // Convert HTML → PDF via headless Chrome
  try {
    const chromePath = detectChrome();
    execSync(
      `"${chromePath}" --headless=new --disable-gpu --no-sandbox --print-to-pdf="${pdfPath}" --no-pdf-header-footer "file://${htmlPath}"`,
      { timeout: 15000, stdio: 'pipe' },
    );
    log('TOOL', `Tailored PDF generated: ${pdfName}`);
  } catch (error) {
    const msg = error instanceof Error ? error.message : String(error);
    log('ERROR', `Failed to convert HTML→PDF: ${msg}`);
    log('WARN', 'Trying alternative method (HTML copy as fallback)...');
    throw new Error(`PDF conversion failed. HTML available at: ${htmlPath}`);
  }

  generatedCache.set(cacheKey, pdfPath);
  return { pdfPath, htmlPath, source: 'generated' };
}

// ========== ANTI-FABRICATION VALIDATION ==========

function validateHTML(html: string, profile: Profile): { valid: boolean; reason: string } {
  const htmlLower = html.toLowerCase();

  // List of suspicious technologies (that the candidate DOES NOT have)
  const suspiciousTechs = [
    'python', 'django', 'flask', 'fastapi',
    'golang', 'go lang', 'rust',
    'c#', 'c sharp', '.net', 'asp.net',
    'angular', 'vue.js', 'vuejs', 'svelte',
    'kubernetes', 'k8s', 'terraform', 'ansible',
    'aws certified', 'azure certified', 'gcp certified',
    'machine learning', 'deep learning', 'tensorflow', 'pytorch',
    'scala', 'kotlin', 'swift', 'objective-c',
    'php', 'laravel', 'symfony',
    'ruby', 'rails',
    'elasticsearch', 'redis', 'kafka', 'rabbitmq',
    'graphql',
    'spring boot', 'spring cloud', 'spring security',
    'microservices architecture', 'event-driven architecture',
    'clean architecture', 'hexagonal architecture', 'ddd',
  ];

  // Check skills the candidate actually has (to avoid false positives)
  const realSkills = [
    ...profile.main_stack,
    ...(profile.databases ?? []),
    ...(profile.methodologies ?? []),
    'api', 'rest', 'restful', 'ci/cd', 'git', 'oauth', 'keycloak',
    'firebase', 'clicksign', 'i18n', 'camunda', 'bpm',
  ].map(s => s.toLowerCase());

  const fabricated: string[] = [];
  for (const tech of suspiciousTechs) {
    if (htmlLower.includes(tech)) {
      // Check if it's not a real candidate skill
      const isReal = realSkills.some(s => s.toLowerCase().includes(tech) || tech.includes(s.toLowerCase()));
      if (!isReal) {
        fabricated.push(tech);
      }
    }
  }

  if (fabricated.length > 0) {
    return {
      valid: false,
      reason: `Fabricated technologies detected: ${fabricated.join(', ')}`,
    };
  }

  return { valid: true, reason: '' };
}

// ========== CHROME DETECTION ==========

function detectChrome(): string {
  const candidates = [
    'google-chrome',
    'google-chrome-stable',
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
    '/usr/bin/google-chrome',
    '/usr/bin/google-chrome-stable',
    'chromium-browser',
    'chromium',
  ];

  for (const candidate of candidates) {
    try {
      // For Windows, check if file exists directly since 'which' won't work
      if (candidate.includes(':\\')) {
        if (existsSync(candidate)) return candidate;
      } else {
        execSync(`which ${candidate}`, { stdio: 'pipe' });
        return candidate;
      }
    } catch {
      // Try next
    }
  }

  return 'google-chrome'; // Fallback
}
