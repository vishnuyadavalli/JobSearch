import { appendFileSync, mkdirSync, existsSync } from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const LOGS_DIR = path.resolve(__dirname, '..', 'logs');

let logFilePath: string;

export function initializeLogger(): void {
  if (!existsSync(LOGS_DIR)) {
    mkdirSync(LOGS_DIR, { recursive: true });
  }

  const now = new Date();
  const fileName = `execution_${now.toISOString().slice(0, 10)}_${now.toTimeString().slice(0, 8).replace(/:/g, '-')}.log`;
  logFilePath = path.join(LOGS_DIR, fileName);

  log('INFO', 'Logger initialized');
}

const RECENT_LOGS_LIMIT = 50;
const recentLogs: string[] = [];

export function log(level: 'INFO' | 'WARN' | 'ERROR' | 'TOOL' | 'AGENT' | 'FAILURE' | 'URL', message: string): void {
  const timestamp = new Date().toISOString();
  const line = `[${timestamp}] [${level}] ${message}`;
  const fullLine = line + '\n';

  // Add to in-memory buffer
  recentLogs.push(line);
  if (recentLogs.length > RECENT_LOGS_LIMIT) {
    recentLogs.shift();
  }

  // Always print to console
  if (level === 'ERROR' || level === 'FAILURE') {
    process.stderr.write(fullLine);
  } else {
    process.stdout.write(fullLine);
  }

  // Save to file if logger was initialized
  if (logFilePath) {
    try {
      appendFileSync(logFilePath, fullLine);
    } catch {
      // Silent — don't break the flow due to log error
    }
  }
}

export function getRecentLogs(): string[] {
  return [...recentLogs];
}

export function getLogPath(): string {
  return logFilePath || '';
}
