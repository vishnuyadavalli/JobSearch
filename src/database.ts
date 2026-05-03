import Database from 'better-sqlite3';
import path from 'path';
import { fileURLToPath } from 'url';
import type { Application } from './types.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DB_PATH = path.resolve(__dirname, '..', 'data', 'applications.db');

let db: Database.Database;

export function initializeDatabase(): Database.Database {
  db = new Database(DB_PATH);

  db.pragma('journal_mode = WAL');

  db.exec(`
    CREATE TABLE IF NOT EXISTS applications (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      platform TEXT NOT NULL,
      job_title TEXT NOT NULL,
      company TEXT NOT NULL,
      url TEXT UNIQUE NOT NULL,
      application_date TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
      message_sent INTEGER DEFAULT 0,
      status TEXT DEFAULT 'applied',
      score INTEGER DEFAULT 0,
      screenshot_path TEXT
    )
  `);

  // Migrations (add new columns to existing databases)
  const migrations = [
    'ALTER TABLE applications ADD COLUMN score INTEGER DEFAULT 0',
    'ALTER TABLE applications ADD COLUMN screenshot_path TEXT',
  ];
  for (const sql of migrations) {
    try { db.exec(sql); } catch { /* Column already exists */ }
  }

  db.exec(`
    CREATE TABLE IF NOT EXISTS jobs_seen (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      url TEXT UNIQUE NOT NULL,
      job_title TEXT,
      company TEXT,
      platform TEXT,
      score INTEGER DEFAULT 0,
      skip_reason TEXT,
      date_seen TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
    )
  `);

  db.exec(`
    CREATE TABLE IF NOT EXISTS answer_cache (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      field_type TEXT NOT NULL,
      sanitized_question TEXT NOT NULL,
      answer TEXT NOT NULL,
      times_used INTEGER DEFAULT 1,
      created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
      last_used_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
    )
  `);

  db.exec(`
    CREATE INDEX IF NOT EXISTS idx_cache_question ON answer_cache(sanitized_question);
  `);

  db.exec(`
    CREATE TABLE IF NOT EXISTS recruiter_messages (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      recruiter_name TEXT NOT NULL,
      recruiter_role TEXT,
      company TEXT NOT NULL,
      profile_url TEXT UNIQUE NOT NULL,
      job_url TEXT,
      job_title TEXT,
      message TEXT NOT NULL,
      platform TEXT DEFAULT 'linkedin',
      job_score INTEGER DEFAULT 0,
      sent_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
    )
  `);

  db.exec(`
    CREATE TABLE IF NOT EXISTS execution_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      execution_date TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
      total_applications INTEGER DEFAULT 0,
      sites_processed TEXT,
      errors TEXT
    )
  `);

  return db;
}

export function verifyAlreadyApplied(url: string): boolean {
  const row = db.prepare('SELECT id FROM applications WHERE url = ?').get(url);
  return !!row;
}

export function registerApplication(application: Omit<Application, 'id' | 'application_date'>): boolean {
  try {
    db.prepare(`
      INSERT OR IGNORE INTO applications (platform, job_title, company, url, message_sent, status, score, screenshot_path)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      application.platform,
      application.job_title,
      application.company,
      application.url,
      application.message_sent,
      application.status,
      application.score ?? 0,
      application.screenshot_path ?? null
    );
    return true;
  } catch {
    return false;
  }
}

export function registerJobSeen(data: {
  url: string;
  job_title?: string;
  company?: string;
  platform?: string;
  score?: number;
  skip_reason?: string;
}): boolean {
  try {
    db.prepare(`
      INSERT OR IGNORE INTO jobs_seen (url, job_title, company, platform, score, skip_reason)
      VALUES (?, ?, ?, ?, ?, ?)
    `).run(
      data.url,
      data.job_title ?? null,
      data.company ?? null,
      data.platform ?? null,
      data.score ?? 0,
      data.skip_reason ?? null
    );
    return true;
  } catch {
    return false;
  }
}

export function verifyJobAlreadySeen(url: string): boolean {
  const row = db.prepare('SELECT id FROM jobs_seen WHERE url = ?').get(url);
  return !!row;
}

export function updateScreenshot(url: string, screenshotPath: string): void {
  db.prepare('UPDATE applications SET screenshot_path = ? WHERE url = ?').run(screenshotPath, url);
}

export function getStatistics() {
  const today = db.prepare(`
    SELECT COUNT(*) as total, AVG(score) as average_score
    FROM applications WHERE date(application_date) = date('now', 'localtime')
  `).get() as { total: number; average_score: number | null };

  const total = db.prepare('SELECT COUNT(*) as total FROM applications').get() as { total: number };

  const byPlatform = db.prepare(`
    SELECT platform, COUNT(*) as total, AVG(score) as average_score
    FROM applications GROUP BY platform ORDER BY total DESC
  `).all() as Array<{ platform: string; total: number; average_score: number | null }>;

  const byStatus = db.prepare(`
    SELECT status, COUNT(*) as total
    FROM applications GROUP BY status
  `).all() as Array<{ status: string; total: number }>;

  return { today, total: total.total, byPlatform, byStatus };
}

export function countTodayApplications(): number {
  const row = db.prepare(`
    SELECT COUNT(*) as total FROM applications
    WHERE date(application_date) = date('now', 'localtime')
  `).get() as { total: number };
  return row.total;
}

export function listApplications(limit: number = 50): Application[] {
  return db.prepare(`
    SELECT * FROM applications ORDER BY application_date DESC LIMIT ?
  `).all(limit) as Application[];
}

export function registerExecution(totalApplications: number, sitesProcessed: string[], errors: string[]): void {
  db.prepare(`
    INSERT INTO execution_logs (total_applications, sites_processed, errors)
    VALUES (?, ?, ?)
  `).run(totalApplications, JSON.stringify(sitesProcessed), JSON.stringify(errors));
}

// ========== RECRUITER MESSAGES ==========

export function verifyRecruiterAlreadyContacted(profileUrl: string): boolean {
  const row = db.prepare('SELECT id FROM recruiter_messages WHERE profile_url = ?').get(profileUrl);
  return !!row;
}

export function registerRecruiterMessage(data: {
  recruiter_name: string;
  recruiter_role?: string;
  company: string;
  profile_url: string;
  job_url?: string;
  job_title?: string;
  message: string;
  platform?: string;
  job_score?: number;
}): boolean {
  try {
    db.prepare(`
      INSERT OR IGNORE INTO recruiter_messages
        (recruiter_name, recruiter_role, company, profile_url, job_url, job_title, message, platform, job_score)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      data.recruiter_name,
      data.recruiter_role ?? null,
      data.company,
      data.profile_url,
      data.job_url ?? null,
      data.job_title ?? null,
      data.message,
      data.platform ?? 'linkedin',
      data.job_score ?? 0,
    );
    return true;
  } catch {
    return false;
  }
}

export function countTodayMessages(): number {
  const row = db.prepare(`
    SELECT COUNT(*) as total FROM recruiter_messages
    WHERE date(sent_at) = date('now', 'localtime')
  `).get() as { total: number };
  return row.total;
}

// ========== ANSWER CACHE ==========

export interface AnswerCache {
  id: number;
  field_type: string;
  sanitized_question: string;
  answer: string;
  times_used: number;
}

export function sanitizeQuestion(text: string): string {
  return text
    .toLowerCase()
    .trim()
    .replace(/['"\\]/g, '')
    .replace(/[\x00-\x1F\x7F]/g, '')
    .replace(/\n/g, ' ')
    .replace(/\r/g, '')
    .replace(/\s+/g, ' ')
    .replace(/,\s*$/, '');
}

export function findAnswerCache(question: string, fieldType: string): AnswerCache | null {
  const sanitized = sanitizeQuestion(question);

  // 1. Exact match
  const exact = db.prepare(
    'SELECT * FROM answer_cache WHERE sanitized_question = ? AND field_type = ?',
  ).get(sanitized, fieldType) as AnswerCache | undefined;

  if (exact) {
    // Update counter and use date
    db.prepare(
      'UPDATE answer_cache SET times_used = times_used + 1, last_used_at = datetime("now", "localtime") WHERE id = ?',
    ).run(exact.id);
    return exact;
  }

  // 2. Substring match (for dropdowns/radios)
  if (fieldType === 'dropdown' || fieldType === 'radio') {
    const all = db.prepare(
      'SELECT * FROM answer_cache WHERE field_type = ?',
    ).all(fieldType) as AnswerCache[];

    for (const item of all) {
      if (sanitized.includes(item.sanitized_question) || item.sanitized_question.includes(sanitized)) {
        db.prepare(
          'UPDATE answer_cache SET times_used = times_used + 1, last_used_at = datetime("now", "localtime") WHERE id = ?',
        ).run(item.id);
        return item;
      }
    }
  }

  return null;
}

export function findCacheCandidates(question: string, limit: number = 10): AnswerCache[] {
  const sanitized = sanitizeQuestion(question);
  // Search for questions that share keywords for semantic matching via LLM
  const words = sanitized.split(' ').filter(p => p.length > 3);
  if (words.length === 0) return [];

  const conditions = words.map(() => 'sanitized_question LIKE ?').join(' OR ');
  const params = words.map(p => `%${p}%`);

  return db.prepare(
    `SELECT * FROM answer_cache WHERE ${conditions} ORDER BY times_used DESC LIMIT ?`,
  ).all(...params, limit) as AnswerCache[];
}

export function saveAnswerCache(question: string, fieldType: string, answer: string): boolean {
  const sanitized = sanitizeQuestion(question);

  // Check if already exists
  const exists = db.prepare(
    'SELECT id FROM answer_cache WHERE sanitized_question = ? AND field_type = ?',
  ).get(sanitized, fieldType);

  if (exists) return false;

  try {
    db.prepare(
      'INSERT INTO answer_cache (field_type, sanitized_question, answer) VALUES (?, ?, ?)',
    ).run(fieldType, sanitized, answer);
    return true;
  } catch {
    return false;
  }
}

export function countAnswerCache(): number {
  const row = db.prepare('SELECT COUNT(*) as total FROM answer_cache').get() as { total: number };
  return row.total;
}

export function closeDatabase(): void {
  if (db) {
    db.close();
  }
}
