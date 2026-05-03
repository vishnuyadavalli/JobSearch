import 'dotenv/config';
import { readFileSync } from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { connectPlaywrightMCP, disconnectMCP } from './mcp-client.js';
import { initializeDatabase, closeDatabase, registerExecution, countTodayApplications } from './database.js';
import { executeAgent } from './agente.js';
import { startDashboard } from './dashboard.js';
import { initializeLogger, log } from './logger.js';
import { configureTelegram, notifySummary, notifyError } from './notifications.js';
import { configureEmail, sendEmailReport, generateReportHTML } from './email.js';
import { startCron, stopCron } from './cron.js';
import { displayTokenSummary, getTotalCost, getTotalTokens, getTotalCalls, resetTracker } from './token-tracker.js';
import { configureAuxLLM } from './llm-adapter.js';
import type { Profile, SitesConfig, AgentConfig } from './types.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

function loadConfig<T>(file: string): T {
  const filePath = path.resolve(__dirname, '..', 'config', file);
  try {
    const content = readFileSync(filePath, 'utf-8');
    return JSON.parse(content) as T;
  } catch (error) {
    console.error(`\nERROR: Could not load ${filePath}`);
    console.error('Check if the file exists and is in the correct JSON format.\n');
    process.exit(1);
  }
}

function validateEnv(): AgentConfig {
  const geminiApiKey = process.env.GEMINI_API_KEY;
  if (!geminiApiKey) {
    console.error('\nERROR: GEMINI_API_KEY not defined.');
    console.error('Copy .env.example to .env and fill in your key.\n');
    process.exit(1);
  }

  return {
    geminiApiKey,
    geminiModel: process.env.GEMINI_MODEL || 'gemini-1.5-flash',
    cdpEndpoint: process.env.CDP_ENDPOINT || 'http://localhost:9222',
    dailyLimit: parseInt(process.env.DAILY_LIMIT || '10', 10),
    delayMin: parseInt(process.env.DELAY_MIN || '2000', 10),
    delayMax: parseInt(process.env.DELAY_MAX || '5000', 10),
    dryRun: process.env.DRY_RUN === 'true',
    minScore: parseInt(process.env.MIN_SCORE || '6', 10),
    dashboardPort: parseInt(process.env.DASHBOARD_PORT || '3000', 10),
    telegramBotToken: process.env.TELEGRAM_BOT_TOKEN || '',
    telegramChatId: process.env.TELEGRAM_CHAT_ID || '',
    smtpHost: process.env.SMTP_HOST || '',
    smtpPort: parseInt(process.env.SMTP_PORT || '587', 10),
    smtpUser: process.env.SMTP_USER || '',
    smtpPass: process.env.SMTP_PASS || '',
    emailRecipient: process.env.EMAIL_RECIPIENT || '',
    cronActive: process.env.CRON_ACTIVE === 'true',
    cronTime: process.env.CRON_TIME || '09:00',
    llmAuxProvider: process.env.LLM_AUX_PROVIDER || 'gemini',
    llmAuxModel: process.env.LLM_AUX_MODEL || process.env.GEMINI_MODEL || 'gemini-1.5-flash',
    ollamaUrl: process.env.OLLAMA_URL || 'http://localhost:11434',
    openaiApiKey: process.env.OPENAI_API_KEY || '',
    openaiBaseUrl: process.env.OPENAI_BASE_URL || 'https://api.openai.com/v1',
  };
}

async function executeMainFlow(config: AgentConfig): Promise<void> {
  const profile = loadConfig<Profile>('profile.json');
  log('INFO', `Profile loaded: ${profile.name} (${profile.professional_title})`);

  const sites = loadConfig<SitesConfig>('sites.json');
  const activeSites = sites.sites.filter(s => s.active);
  log('INFO', `Sites: ${activeSites.length} active out of ${sites.sites.length} total`);

  initializeDatabase();
  const applicationsToday = countTodayApplications();
  log('INFO', `Applications today: ${applicationsToday}/${config.dailyLimit}`);

  if (applicationsToday >= config.dailyLimit && !config.dryRun) {
    log('WARN', 'Daily application limit already reached. Try again tomorrow.');
    closeDatabase();
    return;
  }

  startDashboard(config.dashboardPort);

  let mcpClient;
  try {
    mcpClient = await connectPlaywrightMCP(config.cdpEndpoint);
  } catch (error) {
    log('ERROR', 'Could not connect to Chrome.');
    log('ERROR', 'Make sure Chrome is open with: google-chrome --remote-debugging-port=9222');
    await notifyError('Failed to connect to Chrome. Check if CDP is active.');
    closeDatabase();
    process.exit(1);
  }

  const errors: string[] = [];
  let result = '';

  try {
    result = await executeAgent(mcpClient, profile, sites, config);
  } catch (error) {
    const msg = error instanceof Error ? error.message : String(error);
    errors.push(msg);
    log('ERROR', `FATAL ERROR: ${msg}`);
    await notifyError(msg);
  }

  const applicationsAfter = countTodayApplications();
  const newApplications = applicationsAfter - applicationsToday;

  registerExecution(
    newApplications,
    activeSites.map(s => s.name),
    errors,
  );

  log('INFO', '='.repeat(60));
  log('INFO', config.dryRun ? '  EXECUTION SUMMARY (DRY-RUN)' : '  EXECUTION SUMMARY');
  log('INFO', '='.repeat(60));
  log('INFO', `  Mode: ${config.dryRun ? 'DRY-RUN (simulation)' : 'PRODUCTION'}`);
  log('INFO', `  New applications: ${newApplications}`);
  log('INFO', `  Total today: ${applicationsAfter}/${config.dailyLimit}`);
  log('INFO', `  Sites processed: ${activeSites.map(s => s.name).join(', ')}`);
  log('INFO', `  Errors: ${errors.length > 0 ? errors.join('; ') : 'None'}`);
  log('INFO', `  Token cost:      $${getTotalCost().toFixed(4)} USD (${getTotalTokens().toLocaleString('en-US')} tokens, ${getTotalCalls()} calls)`);
  log('INFO', `  Dashboard: http://localhost:${config.dashboardPort}`);

  displayTokenSummary();

  if (result) {
    log('AGENT', `Report:\n${result}`);
  }

  await notifySummary(newApplications, errors.length, config.dryRun);

  await sendEmailReport(
    `Job Bot — ${newApplications} application(s) ${config.dryRun ? '(DRY-RUN)' : ''}`,
    generateReportHTML({
      total: newApplications,
      companies: [],
      errors,
      dryRun: config.dryRun,
      averageScore: 0,
    }),
  );

  await disconnectMCP();
  log('INFO', 'Agent finished successfully. The Dashboard is still running at http://localhost:' + config.dashboardPort);
}

async function main() {
  initializeLogger();

  log('INFO', '='.repeat(60));
  log('INFO', '  JOB BOT - Intelligent Job Application Agent');
  log('INFO', '='.repeat(60));

  const config = validateEnv();
  log('INFO', `Model: ${config.geminiModel}`);
  log('INFO', `CDP: ${config.cdpEndpoint}`);
  log('INFO', `Daily limit: ${config.dailyLimit}`);
  log('INFO', `Min score: ${config.minScore}/10`);

  if (config.dryRun) {
    log('WARN', '*** DRY-RUN MODE ACTIVE — no real applications will be sent ***');
  }

  configureTelegram(config.telegramBotToken, config.telegramChatId);
  configureEmail(config.smtpHost, config.smtpPort, config.smtpUser, config.smtpPass, config.emailRecipient);

  configureAuxLLM({
    provider: config.llmAuxProvider,
    model: config.llmAuxModel,
    geminiApiKey: config.geminiApiKey,
    geminiModel: config.geminiModel,
    ollamaUrl: config.ollamaUrl,
    openaiApiKey: config.openaiApiKey,
    openaiBaseUrl: config.openaiBaseUrl,
  });

  if (config.cronActive) {
    log('INFO', `CRON mode activated. Time: ${config.cronTime}`);
    log('INFO', 'The bot will stay running and execute automatically at the configured time.');
    log('INFO', 'Press Ctrl+C to stop.');

    startCron(config.cronTime, () => {
      resetTracker();
      return executeMainFlow(config);
    });

    process.on('SIGINT', () => {
      log('INFO', 'Received SIGINT. Stopping cron...');
      stopCron();
      closeDatabase();
      process.exit(0);
    });
  } else {
    await executeMainFlow(config);
  }
}

main().catch((error) => {
  log('ERROR', `Unexpected error: ${error}`);
  closeDatabase();
  process.exit(1);
});
