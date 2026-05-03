import { GoogleGenAI, type Content, type Part } from '@google/genai';
import type { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { readFileSync, writeFileSync, existsSync } from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { customToolDeclarations, createToolExecutor } from './tools.js';
import { log } from './logger.js';
import { classifyAPIError, calculateBackoffRateLimit, MAX_ATTEMPTS } from './errors.js';
import { registerTokenUsage } from './token-tracker.js';
import { profileForSystemPrompt } from './anonymization.js';
import type { AgentConfig, Profile, SitesConfig } from './types.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const MAX_ITERATIONS = 100;
// Sliding window: keeps only the last N messages in history.
const MAX_HISTORY = 30;
const RECOVERY_PATH = path.resolve(__dirname, '..', 'data', 'recovery.json');

function buildSystemPrompt(profile: Profile, sites: SitesConfig, config: AgentConfig): string {
  const { dailyLimit, dryRun, minScore } = config;
  return `
You are an intelligent automated job application agent.
You control a real browser (user's Chrome, already logged into sites) through browser tools.
${dryRun ? '\n** DRY-RUN MODE ACTIVE: do the WHOLE process normally but DO NOT click the final submit button. Register the application with dry-run status. **\n' : ''}

## Your Objective
Navigate the configured sites, search for relevant jobs, and apply automatically.

## Workflow
For EACH site in the list:
1. Use browser_navigate to go to the site's search URL
2. Use browser_snapshot to "see" the page
3. Identify the listed jobs
4. For each relevant job:
   a. Use verify_job_already_seen to check if you have analyzed this job before
   b. If already seen, skip to the next one
   c. Use verify_already_applied to check if you have applied to this URL
   d. If already applied, skip to the next one
   e. Use count_today_applications to check if you reached the limit (${dailyLimit})
   f. If reached, STOP and report
   g. Click on the job, analyze the description
   h. Start the application process
   i. Use get_candidate_profile to get required data
   j. Use get_predefined_answers to consult base answers for common questions
   k. Fill in the form using browser_fill_form or browser_type
   l. Use wait between each action (2-5 seconds)
   m. After successful submission, use save_screenshot to capture proof of application
   n. Use register_application to save in the database
   o. If the job was SKIPPED, use register_job_seen to avoid re-analyzing
5. If there is pagination, navigate to the next page and repeat
6. Move to the next site

## CRITICAL LOCATION RULE
Before applying, ALWAYS check the job location:
- If the job is in the **United States (USA)**: ACCEPT any model (Remote, Hybrid, or On-site).
- If the job is in **any other country**: ACCEPT ONLY if it is **100% remote**.
- Otherwise: SKIP and move to the next job.

## SCORING SYSTEM
Before applying, ALWAYS use "score_job".
- If score >= ${minScore}: PROCEED.
- If score < ${minScore}: SKIP.

## Candidate Data
${JSON.stringify(profileForSystemPrompt(profile), null, 2)}

## Sites to Process
${JSON.stringify(sites.sites.filter(s => s.active), null, 2)}
`;
}

export async function executeAgent(
  mcpClient: Client,
  profile: Profile,
  sites: SitesConfig,
  config: AgentConfig,
): Promise<string> {
  const ai = new GoogleGenAI({ apiKey: config.geminiApiKey });
  const executeTool = createToolExecutor(profile, config.geminiApiKey, config.geminiModel);
  const systemPrompt = buildSystemPrompt(profile, sites, config);

  const activeSites = sites.sites.filter(s => s.active);
  if (activeSites.length === 0) {
    return 'No active sites configured.';
  }

  log('AGENT', `Starting with ${activeSites.length} active site(s)`);

  const { tools: mcpTools } = await mcpClient.listTools();
  const mcpFunctionDeclarations = (mcpTools || []).map(t => ({
    name: t.name,
    description: t.description,
    parameters: t.inputSchema,
  }));

  const allFunctionDeclarations = [
    ...mcpFunctionDeclarations,
    ...customToolDeclarations,
  ];

  const history: Content[] = [];
  const recoveredState = loadRecovery();
  
  const initialMessage = `Start the application process. Start with the first site.`;
  history.push({ role: 'user', parts: [{ text: initialMessage }] });

  let iteration = 0;
  let finalResponse = '';
  let consecutiveErrors = 0;

  while (iteration < MAX_ITERATIONS) {
    iteration++;
    // Update state with current URL
    try {
      const urlResult = await mcpClient.callTool({ name: 'browser_evaluate', arguments: { function: '() => window.location.href' } });
      const currentUrl = urlResult.content[0].type === 'text' ? urlResult.content[0].text : 'unknown';
      log('URL', currentUrl);
    } catch (e) {
      // Ignore URL log errors
    }

    log('AGENT', `Iteration ${iteration}/${MAX_ITERATIONS}`);

    // Trim history before generating new content
    if (history.length > MAX_HISTORY) {
      history.splice(0, history.length - MAX_HISTORY);
      while (history.length > 0 && history[0].role !== 'user') {
        history.shift();
      }
    }

    try {
      const response = await ai.models.generateContent({
        model: config.geminiModel,
        contents: history,
        config: {
          systemInstruction: systemPrompt,
          tools: [{ functionDeclarations: allFunctionDeclarations as any }],
        },
      });

      consecutiveErrors = 0;
      registerTokenUsage(config.geminiModel, response.usageMetadata, 'agent');

      const candidate = response.candidates?.[0];
      if (!candidate?.content) break;

      history.push(candidate.content);
      const functionCalls = (candidate.content.parts || [])
        .filter(p => p.functionCall)
        .map(p => p.functionCall!);

      if (functionCalls.length === 0) {
        finalResponse = response.text || '';
        clearRecovery();
        break;
      }

      log('AGENT', `Executing ${functionCalls.length} tool(s)...`);

      const toolResults: Part[] = await Promise.all(
        functionCalls.map(async (fc) => {
          const toolName = fc.name;
          const toolArgs = (fc.args ?? {}) as Record<string, unknown>;
          log('TOOL', `${toolName}(...)`);

          let result: string;
          if (customToolDeclarations.some(t => t.name === toolName)) {
            result = await executeTool(toolName, toolArgs);
          } else {
            try {
              const mcpResult = await mcpClient.callTool({ name: toolName, arguments: toolArgs });
              const content = (mcpResult.content as any[]) || [];
              result = content.map(c => c.text || JSON.stringify(c)).join('\n') || 'OK';
            } catch (err) {
              result = `ERROR: ${err instanceof Error ? err.message : String(err)}`;
            }
          }
          return { functionResponse: { name: fc.name, response: { result } } } as Part;
        })
      );

      history.push({ role: 'user', parts: toolResults });

      if (iteration % 5 === 0) {
        saveRecovery(iteration, activeSites.map(s => s.name));
      }

    } catch (error) {
      const errorMessage = error instanceof Error ? error.message : String(error);
      log('ERROR', `Error: ${errorMessage}`);
      const errorType = classifyAPIError(errorMessage);

      if (errorType === 'rate_limit') {
        consecutiveErrors++;
        const backoff = calculateBackoffRateLimit(consecutiveErrors);
        await new Promise(r => setTimeout(r, backoff));
        continue;
      }

      saveRecovery(iteration, activeSites.map(s => s.name));
      finalResponse = `Error: ${errorMessage}`;
      break;
    }
  }

  clearRecovery();
  log('AGENT', `Finished.`);
  return finalResponse;
}

function saveRecovery(iteration: number, sites: string[]): void {
  try {
    const state = { iteration, lastSite: sites[sites.length - 1] || '', timestamp: new Date().toISOString() };
    writeFileSync(RECOVERY_PATH, JSON.stringify(state, null, 2));
  } catch {}
}

function loadRecovery() {
  try {
    if (!existsSync(RECOVERY_PATH)) return null;
    return JSON.parse(readFileSync(RECOVERY_PATH, 'utf-8'));
  } catch { return null; }
}

function clearRecovery(): void {
  try { if (existsSync(RECOVERY_PATH)) writeFileSync(RECOVERY_PATH, ''); } catch {}
}
