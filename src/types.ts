export interface Experience {
  company: string;
  role: string;
  period: string;
  description: string;
}

export interface Profile {
  name: string;
  email: string;
  phone: string;
  linkedin: string;
  github: string;
  portfolio: string;
  resume_path: string;
  professional_title: string;
  years_experience: number;
  main_stack: string[];
  professional_summary: string;
  salary_expectation: string;
  work_model: string[];
  city: string;
  availability: string;
  search_keywords: string[];
  experiences?: Experience[];
  databases?: string[];
  methodologies?: string[];
  extra_info?: Record<string, string>;
}

export interface Site {
  name: string;
  search_urls: string[];
  type: 'job_portal' | 'linkedin' | 'direct_company';
  instructions: string;
  active: boolean;
}

export interface SitesConfig {
  sites: Site[];
}

export interface Application {
  id?: number;
  platform: string;
  job_title: string;
  company: string;
  url: string;
  application_date: string;
  message_sent: number;
  status: string;
  score?: number;
  screenshot_path?: string;
}

export interface AgentConfig {
  geminiApiKey: string;
  geminiModel: string;
  cdpEndpoint: string;
  dailyLimit: number;
  delayMin: number;
  delayMax: number;
  dryRun: boolean;
  minScore: number;
  dashboardPort: number;
  telegramBotToken: string;
  telegramChatId: string;
  smtpHost: string;
  smtpPort: number;
  smtpUser: string;
  smtpPass: string;
  emailRecipient: string;
  cronActive: boolean;
  cronTime: string;
  llmAuxProvider: string;
  llmAuxModel: string;
  ollamaUrl: string;
  openaiApiKey: string;
  openaiBaseUrl: string;
}

export interface PredefinedAnswers {
  [key: string]: string | Record<string, string>;
}

// Re-exporting Profile as Profile for backward compatibility if needed, 
// but we should update the code to use Profile.
export type Profile = Profile;
