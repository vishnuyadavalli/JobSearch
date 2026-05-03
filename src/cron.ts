import { log } from './logger.js';

// ============================================================
// SCHEDULING (CRON)
// Disabled by default. To enable:
// 1. In .env, set: CRON_ACTIVE=true
// 2. Set the time: CRON_TIME=09:00 (HH:MM format)
// 3. The bot will execute automatically at the configured time
// ============================================================

let cronTimer: ReturnType<typeof setInterval> | null = null;

export function startCron(time: string, execute: () => Promise<void>): void {
  const [hour, minute] = time.split(':').map(Number);

  if (isNaN(hour) || isNaN(minute) || hour < 0 || hour > 23 || minute < 0 || minute > 59) {
    log('ERROR', `Cron: Invalid time "${time}". Use HH:MM format (e.g., 09:00)`);
    return;
  }

  log('INFO', `Cron: Scheduled to run daily at ${time}`);

  // Checks every minute if it's time to execute
  cronTimer = setInterval(async () => {
    const now = new Date();
    if (now.getHours() === hour && now.getMinutes() === minute) {
      log('INFO', 'Cron: Starting scheduled execution...');
      try {
        await execute();
      } catch (error) {
        const msg = error instanceof Error ? error.message : String(error);
        log('ERROR', `Cron: Error in scheduled execution — ${msg}`);
      }
    }
  }, 60_000); // Check every 60 seconds
}

export function stopCron(): void {
  if (cronTimer) {
    clearInterval(cronTimer);
    cronTimer = null;
    log('INFO', 'Cron: Scheduling stopped.');
  }
}
