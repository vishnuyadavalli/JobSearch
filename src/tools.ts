import { Type, type FunctionDeclaration } from '@google/genai';
import { readFileSync, mkdirSync, existsSync, writeFileSync } from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import {
  verifyAlreadyApplied,
  registerApplication,
  countTodayApplications,
  listApplications,
  registerJobSeen,
  verifyJobAlreadySeen,
  updateScreenshot,
  findAnswerCache,
  findCacheCandidates,
  saveAnswerCache,
  verifyRecruiterAlreadyContacted,
  registerRecruiterMessage,
  countTodayMessages,
} from './database.js';
import { log } from './logger.js';
import { notifyApplication, requestCaptchaResolution } from './notifications.js';
import { generateTailoredResume } from './tailored-resume.js';
import { generateCoverLetter } from './cover-letter.js';
import { generateRecruiterMessage } from './recruiter-message.js';
import {
  isPermanentFailure,
  isRetryableFailure,
  calculateBackoff,
  MAX_ATTEMPTS,
} from './errors.js';
import type { Profile, PredefinedAnswers } from './types.js';

let _geminiApiKey = '';
let _geminiModel = '';

const attemptsPerUrl = new Map<string, number>();

const __dirname = path.dirname(fileURLToPath(import.meta.url));

interface ResumeEntry {
  id: string;
  file: string;
  focus: string;
  use_when: string;
}

interface ResumesConfig {
  fallback: ResumeEntry;
  resumes: ResumeEntry[];
}

function loadResumes(): ResumesConfig {
  const filePath = path.resolve(__dirname, '..', 'config', 'resumes.json');
  return JSON.parse(readFileSync(filePath, 'utf-8'));
}

export const customToolDeclarations: FunctionDeclaration[] = [
  {
    name: 'get_candidate_profile',
    description: 'Returns all personal and professional candidate data.',
    parameters: { type: Type.OBJECT, properties: {} },
  },
  {
    name: 'verify_already_applied',
    description: 'Checks if candidate already applied to a job URL.',
    parameters: {
      type: Type.OBJECT,
      properties: { url: { type: Type.STRING, description: 'Job URL' } },
      required: ['url'],
    },
  },
  {
    name: 'register_application',
    description: 'Registers a successful application.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        platform: { type: Type.STRING },
        job_title: { type: Type.STRING },
        company: { type: Type.STRING },
        url: { type: Type.STRING },
        message_sent: { type: Type.BOOLEAN },
        score: { type: Type.NUMBER },
        dry_run: { type: Type.BOOLEAN },
      },
      required: ['platform', 'job_title', 'company', 'url'],
    },
  },
  {
    name: 'count_today_applications',
    description: 'Returns application count for today.',
    parameters: { type: Type.OBJECT, properties: {} },
  },
  {
    name: 'score_job',
    description: 'Evaluates job compatibility (1-10).',
    parameters: {
      type: Type.OBJECT,
      properties: {
        job_title: { type: Type.STRING },
        requested_technologies: { type: Type.STRING },
        seniority: { type: Type.STRING },
        work_model: { type: Type.STRING },
        location: { type: Type.STRING },
      },
      required: ['job_title', 'requested_technologies'],
    },
  },
  {
    name: 'choose_resume',
    description: 'Selects the best resume for the job.',
    parameters: {
      type: Type.OBJECT,
      properties: { job_description: { type: Type.STRING } },
      required: ['job_description'],
    },
  },
  {
    name: 'wait',
    description: 'Waits a random time (human simulation).',
    parameters: {
      type: Type.OBJECT,
      properties: { min_ms: { type: Type.NUMBER }, max_ms: { type: Type.NUMBER } },
    },
  },
  {
    name: 'save_screenshot',
    description: 'Saves proof of application.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        job_url: { type: Type.STRING },
        screenshot_base64: { type: Type.STRING },
        company: { type: Type.STRING },
      },
      required: ['job_url', 'screenshot_base64', 'company'],
    },
  },
  {
    name: 'verify_job_already_seen',
    description: 'Checks if job was already analyzed.',
    parameters: {
      type: Type.OBJECT,
      properties: { url: { type: Type.STRING } },
      required: ['url'],
    },
  },
  {
    name: 'register_job_seen',
    description: 'Marks job as seen/skipped.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        url: { type: Type.STRING },
        job_title: { type: Type.STRING },
        company: { type: Type.STRING },
        platform: { type: Type.STRING },
        score: { type: Type.NUMBER },
        skip_reason: { type: Type.STRING },
      },
      required: ['url'],
    },
  },
  {
    name: 'get_predefined_answers',
    description: 'Returns pre-defined form answers.',
    parameters: { type: Type.OBJECT, properties: {} },
  },
  {
    name: 'generate_tailored_resume',
    description: 'Generates a personalized PDF resume.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        job_description: { type: Type.STRING },
        job_title: { type: Type.STRING },
        company: { type: Type.STRING },
      },
      required: ['job_description'],
    },
  },
  {
    name: 'generate_cover_letter',
    description: 'Generates a personalized cover letter.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        job_description: { type: Type.STRING },
        job_title: { type: Type.STRING },
        company: { type: Type.STRING },
      },
      required: ['job_description', 'company', 'job_title'],
    },
  },
  {
    name: 'find_answer_cache',
    description: 'Searches cache for form questions.',
    parameters: {
      type: Type.OBJECT,
      properties: { question: { type: Type.STRING }, field_type: { type: Type.STRING } },
      required: ['question', 'field_type'],
    },
  },
  {
    name: 'save_answer_cache',
    description: 'Saves answer in cache.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        question: { type: Type.STRING },
        field_type: { type: Type.STRING },
        answer: { type: Type.STRING },
        current_company: { type: Type.STRING },
      },
      required: ['question', 'field_type', 'answer'],
    },
  },
  {
    name: 'report_failure',
    description: 'Reports an application failure.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        job_url: { type: Type.STRING },
        failure_code: { type: Type.STRING },
        description: { type: Type.STRING },
        job_title: { type: Type.STRING },
        company: { type: Type.STRING },
        platform: { type: Type.STRING },
      },
      required: ['job_url', 'failure_code', 'description'],
    },
  },
  {
    name: 'resolve_captcha_telegram',
    description: 'Requests CAPTCHA resolution via Telegram.',
    parameters: {
      type: Type.OBJECT,
      properties: { screenshot_base64: { type: Type.STRING }, job_url: { type: Type.STRING } },
      required: ['screenshot_base64', 'job_url'],
    },
  },
  {
    name: 'generate_recruiter_message',
    description: 'Generates LinkedIn recruiter message.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        recruiter_name: { type: Type.STRING },
        recruiter_role: { type: Type.STRING },
        company: { type: Type.STRING },
        job_title: { type: Type.STRING },
        job_description: { type: Type.STRING },
      },
      required: ['recruiter_name', 'company', 'job_title', 'job_description'],
    },
  },
  {
    name: 'verify_recruiter_already_contacted',
    description: 'Checks if recruiter was already contacted.',
    parameters: {
      type: Type.OBJECT,
      properties: { profile_url: { type: Type.STRING } },
      required: ['profile_url'],
    },
  },
  {
    name: 'register_recruiter_message',
    description: 'Registers a sent recruiter message.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        recruiter_name: { type: Type.STRING },
        recruiter_role: { type: Type.STRING },
        company: { type: Type.STRING },
        profile_url: { type: Type.STRING },
        job_url: { type: Type.STRING },
        job_title: { type: Type.STRING },
        message: { type: Type.STRING },
        job_score: { type: Type.NUMBER },
      },
      required: ['recruiter_name', 'company', 'profile_url', 'message'],
    },
  },
];

export function createToolExecutor(profile: Profile, geminiApiKey?: string, geminiModel?: string) {
  if (geminiApiKey) _geminiApiKey = geminiApiKey;
  if (geminiModel) _geminiModel = geminiModel;
  return async function executeTool(name: string, args: Record<string, unknown>): Promise<string> {
    switch (name) {
      case 'get_candidate_profile':
        return JSON.stringify(profile, null, 2);

      case 'verify_already_applied': {
        const url = args.url as string;
        return verifyAlreadyApplied(url) ? 'ALREADY_APPLIED' : 'NEW_JOB';
      }

      case 'register_application': {
        const score = (args.score as number) || 0;
        const company = args.company as string;
        const jobTitle = args.job_title as string;
        const isDryRun = !!args.dry_run;
        const success = registerApplication({
          platform: args.platform as string,
          job_title: jobTitle,
          company,
          url: args.url as string,
          message_sent: args.message_sent ? 1 : 0,
          status: isDryRun ? 'dry-run' : 'applied',
          score,
        });
        if (success) {
          log('AGENT', `Registered: ${jobTitle} @ ${company}`);
          notifyApplication(company, jobTitle, score, isDryRun).catch(() => {});
        }
        return success ? 'REGISTERED' : 'ERROR';
      }

      case 'count_today_applications':
        return `Today: ${countTodayApplications()}`;

      case 'score_job': {
        const techs = (args.requested_technologies as string).toLowerCase();
        const seniority = ((args.seniority as string) || '').toLowerCase();
        const location = ((args.location as string) || '').toLowerCase();
        const model = ((args.work_model as string) || '').toLowerCase();

        let score = 5;
        const myTechs = (profile.main_stack || []).map(s => s.toLowerCase());
        for (const tech of myTechs) { if (techs.includes(tech)) score += 1; }
        if (seniority.includes('senior')) score -= 2;
        if (seniority.includes('junior')) score += 1;
        if (location.includes('usa') || location.includes('united states')) score += 2;
        else if (model.includes('presencial') || model.includes('on-site') || model.includes('hybrid')) score -= 5;
        if (model.includes('remote') || model.includes('remoto')) score += 1;

        score = Math.max(1, Math.min(10, score));
        return JSON.stringify({ score, verdict: score >= 6 ? 'APPLY' : 'SKIP' });
      }

      case 'choose_resume': {
        const desc = (args.job_description as string).toLowerCase();
        const config = loadResumes();
        const mapping: Record<string, string[]> = {
          'backend-java': ['java', 'spring', 'api'],
          'full-stack': ['react', 'node', 'fullstack'],
        };

        let best = '';
        let high = 0;
        for (const [id, kw] of Object.entries(mapping)) {
          const s = kw.reduce((a, k) => a + (desc.includes(k) ? 1 : 0), 0);
          if (s > high) { high = s; best = id; }
        }

        if (high === 0) return path.resolve(__dirname, '..', config.fallback.file);
        const res = config.resumes.find(c => c.id === best);
        return res ? path.resolve(__dirname, '..', res.file) : path.resolve(__dirname, '..', config.fallback.file);
      }

      case 'wait': {
        const ms = (args.min_ms as number) || 2000;
        await new Promise(r => setTimeout(r, ms));
        return 'OK';
      }

      case 'save_screenshot': {
        const dir = path.resolve(__dirname, '..', 'screenshots');
        if (!existsSync(dir)) mkdirSync(dir, { recursive: true });
        const company = (args.company as string).replace(/\W/g, '_');
        const file = `${Date.now()}_${company}.png`;
        const full = path.join(dir, file);
        try {
          writeFileSync(full, Buffer.from(args.screenshot_base64 as string, 'base64'));
          updateScreenshot(args.job_url as string, full);
          return `Saved: ${full}`;
        } catch { return 'ERROR'; }
      }

      case 'verify_job_already_seen':
        return verifyJobAlreadySeen(args.url as string) ? 'ALREADY_SEEN' : 'NEW';

      case 'register_job_seen': {
        registerJobSeen({
          url: args.url as string,
          job_title: args.job_title as string,
          company: args.company as string,
          platform: args.platform as string,
          score: args.score as number,
          skip_reason: args.skip_reason as string,
        });
        return 'REGISTERED';
      }

      case 'get_predefined_answers': {
        try {
          return readFileSync(path.resolve(__dirname, '..', 'config', 'answers.json'), 'utf-8');
        } catch { return 'ERROR'; }
      }

      case 'find_answer_cache': {
        const hit = findAnswerCache(args.question as string, args.field_type as string);
        return hit ? JSON.stringify({ found: true, answer: hit.answer }) : 'CACHE_MISS';
      }

      case 'save_answer_cache': {
        saveAnswerCache(args.question as string, args.field_type as string, args.answer as string);
        return 'CACHED';
      }

      case 'generate_tailored_resume': {
        try {
          const res = await generateTailoredResume(_geminiApiKey, _geminiModel, profile, args.job_description as string);
          return res.pdfPath;
        } catch { return 'ERROR'; }
      }

      case 'generate_cover_letter': {
        try {
          const res = await generateCoverLetter(_geminiApiKey, _geminiModel, profile, args.job_description as string, args.company as string, args.job_title as string);
          return res.text;
        } catch { return 'ERROR'; }
      }

      case 'report_failure': {
        const url = args.job_url as string;
        const code = args.failure_code as string;
        if (isPermanentFailure(code)) {
          registerJobSeen({ url, skip_reason: `PERMANENT:${code}` });
          return JSON.stringify({ action: 'SKIP', code });
        }
        const att = (attemptsPerUrl.get(url) || 0) + 1;
        attemptsPerUrl.set(url, att);
        if (att >= MAX_ATTEMPTS) {
          registerJobSeen({ url, skip_reason: 'EXHAUSTED' });
          return JSON.stringify({ action: 'SKIP', code: 'EXHAUSTED' });
        }
        const delay = calculateBackoff(att);
        return JSON.stringify({ action: 'RETRY', code, delay });
      }

      case 'resolve_captcha_telegram':
        return await requestCaptchaResolution(args.screenshot_base64 as string, args.job_url as string) || 'ERROR';

      case 'generate_recruiter_message': {
        try {
          return await generateRecruiterMessage(_geminiApiKey, _geminiModel, profile, {
            recruiterName: args.recruiter_name as string,
            recruiterRole: args.recruiter_role as string,
            company: args.company as string,
            jobTitle: args.job_title as string,
            jobDescription: args.job_description as string,
          });
        } catch { return 'ERROR'; }
      }

      case 'verify_recruiter_already_contacted':
        return verifyRecruiterAlreadyContacted(args.profile_url as string) ? 'ALREADY_CONTACTED' : 'NOT_CONTACTED';

      case 'register_recruiter_message': {
        registerRecruiterMessage({
          recruiter_name: args.recruiter_name as string,
          recruiter_role: args.recruiter_role as string,
          company: args.company as string,
          profile_url: args.profile_url as string,
          job_url: args.job_url as string,
          job_title: args.job_title as string,
          message: args.message as string,
          job_score: args.job_score as number,
        });
        return 'REGISTERED';
      }

      default:
        return 'ERROR';
    }
  };
}
