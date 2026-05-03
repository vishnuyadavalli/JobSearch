import https from 'https';
import { log } from './logger.js';

let telegramConfig: { botToken: string; chatId: string } | null = null;

export function configureTelegram(botToken: string, chatId: string): void {
  if (!botToken || !chatId) {
    log('WARN', 'Telegram: BOT_TOKEN or CHAT_ID not configured. Notifications disabled.');
    return;
  }
  telegramConfig = { botToken, chatId };
  log('INFO', 'Telegram: Notifications configured successfully.');
}

export function sendTelegram(message: string): Promise<boolean> {
  if (!telegramConfig) return Promise.resolve(false);

  return new Promise((resolve) => {
    const payload = JSON.stringify({
      chat_id: telegramConfig!.chatId,
      text: message,
      parse_mode: 'Markdown',
    });

    const options = {
      hostname: 'api.telegram.org',
      path: `/bot${telegramConfig!.botToken}/sendMessage`,
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Content-Length': Buffer.byteLength(payload),
      },
    };

    const req = https.request(options, (res) => {
      let data = '';
      res.on('data', (chunk) => { data += chunk; });
      res.on('end', () => {
        if (res.statusCode === 200) {
          log('INFO', 'Telegram: Message sent successfully.');
          resolve(true);
        } else {
          log('ERROR', `Telegram: Error ${res.statusCode} — ${data}`);
          resolve(false);
        }
      });
    });

    req.on('error', (err) => {
      log('ERROR', `Telegram: Network error — ${err.message}`);
      resolve(false);
    });

    req.write(payload);
    req.end();
  });
}

// Pre-formatted notifications
export async function notifyApplication(company: string, job: string, score: number, dryRun: boolean): Promise<void> {
  const mode = dryRun ? '🔵 DRY-RUN' : '🟢 APPLIED';
  const msg = `${mode}\n*${job}* — ${company}\nScore: ${score}/10`;
  await sendTelegram(msg);
}

export async function notifySummary(total: number, errors: number, dryRun: boolean): Promise<void> {
  const mode = dryRun ? '(DRY-RUN)' : '';
  const msg = `📊 *Execution Summary* ${mode}\nApplications: ${total}\nErrors: ${errors}`;
  await sendTelegram(msg);
}

export async function notifyError(message: string): Promise<void> {
  await sendTelegram(`🔴 *ERROR*\n${message}`);
}

// ========== CAPTCHA HANDLING VIA TELEGRAM ==========

/**
 * Sends a photo (Buffer) to Telegram via multipart/form-data.
 * Returns true if sent successfully.
 */
export function sendTelegramPhoto(photo: Buffer, caption: string): Promise<boolean> {
  if (!telegramConfig) return Promise.resolve(false);

  return new Promise((resolve) => {
    const boundary = `----FormBoundary${Date.now()}`;

    // Manually build multipart body (no external dependencies)
    const parts: Buffer[] = [];

    // Field: chat_id
    parts.push(Buffer.from(
      `--${boundary}\r\nContent-Disposition: form-data; name="chat_id"\r\n\r\n${telegramConfig!.chatId}\r\n`,
    ));

    // Field: caption
    parts.push(Buffer.from(
      `--${boundary}\r\nContent-Disposition: form-data; name="caption"\r\n\r\n${caption}\r\n`,
    ));

    // Field: parse_mode
    parts.push(Buffer.from(
      `--${boundary}\r\nContent-Disposition: form-data; name="parse_mode"\r\n\r\nMarkdown\r\n`,
    ));

    // Field: photo (binary file)
    parts.push(Buffer.from(
      `--${boundary}\r\nContent-Disposition: form-data; name="photo"; filename="captcha.png"\r\nContent-Type: image/png\r\n\r\n`,
    ));
    parts.push(photo);
    parts.push(Buffer.from(`\r\n--${boundary}--\r\n`));

    const body = Buffer.concat(parts);

    const options = {
      hostname: 'api.telegram.org',
      path: `/bot${telegramConfig!.botToken}/sendPhoto`,
      method: 'POST',
      headers: {
        'Content-Type': `multipart/form-data; boundary=${boundary}`,
        'Content-Length': body.length,
      },
    };

    const req = https.request(options, (res) => {
      let data = '';
      res.on('data', (chunk) => { data += chunk; });
      res.on('end', () => {
        if (res.statusCode === 200) {
          log('INFO', 'Telegram: CAPTCHA photo sent successfully.');
          resolve(true);
        } else {
          log('ERROR', `Telegram: Error sending photo — ${res.statusCode} ${data}`);
          resolve(false);
        }
      });
    });

    req.on('error', (err) => {
      log('ERROR', `Telegram: Network error while sending photo — ${err.message}`);
      resolve(false);
    });

    req.write(body);
    req.end();
  });
}

/**
 * Makes a call to the Telegram getUpdates API.
 * Returns updates or empty array on error.
 */
function getUpdates(offset: number): Promise<Array<{ update_id: number; message?: { chat: { id: number }; text?: string } }>> {
  if (!telegramConfig) return Promise.resolve([]);

  return new Promise((resolve) => {
    const params = new URLSearchParams({
      offset: String(offset),
      timeout: '5',
      allowed_updates: JSON.stringify(['message']),
    });

    const options = {
      hostname: 'api.telegram.org',
      path: `/bot${telegramConfig!.botToken}/getUpdates?${params.toString()}`,
      method: 'GET',
    };

    const req = https.request(options, (res) => {
      let data = '';
      res.on('data', (chunk) => { data += chunk; });
      res.on('end', () => {
        try {
          const parsed = JSON.parse(data) as { ok: boolean; result: Array<{ update_id: number; message?: { chat: { id: number }; text?: string } }> };
          resolve(parsed.ok ? parsed.result : []);
        } catch {
          resolve([]);
        }
      });
    });

    req.on('error', () => resolve([]));
    req.end();
  });
}

/**
 * Sends CAPTCHA screenshot and waits for human solution via Telegram.
 * Polling with 5-minute timeout.
 *
 * @returns Solution text or null if timeout/error
 */
export async function requestCaptchaResolution(
  screenshotBase64: string,
  jobUrl: string,
): Promise<string | null> {
  if (!telegramConfig) {
    log('ERROR', 'CAPTCHA: Telegram not configured — human resolution cannot be requested.');
    return null;
  }

  const chatIdNumber = parseInt(telegramConfig.chatId, 10);

  // 1. Clear pending updates to get only new answers
  let offset = 0;
  const oldUpdates = await getUpdates(-1);
  if (oldUpdates.length > 0) {
    offset = oldUpdates[oldUpdates.length - 1].update_id + 1;
    // Confirm reading old ones
    await getUpdates(offset);
  }

  // 2. Send CAPTCHA photo
  const photoBuffer = Buffer.from(screenshotBase64, 'base64');
  const caption = `🔒 *CAPTCHA DETECTED*\n\nURL: ${jobUrl}\n\nSolve the CAPTCHA in the image and *reply with the solution* (text or code).`;

  const sent = await sendTelegramPhoto(photoBuffer, caption);
  if (!sent) {
    log('ERROR', 'CAPTCHA: Failed to send screenshot to Telegram.');
    return null;
  }

  // 3. Polling for response (timeout: 5 minutes)
  const TIMEOUT_MS = 5 * 60 * 1000;
  const start = Date.now();

  log('INFO', `CAPTCHA: Waiting for solution via Telegram (timeout: ${TIMEOUT_MS / 1000}s)...`);
  await sendTelegram('⏳ Waiting for your response... (timeout: 5 minutes)');

  while (Date.now() - start < TIMEOUT_MS) {
    const updates = await getUpdates(offset);

    for (const update of updates) {
      offset = update.update_id + 1;

      // Filter: only accept text messages from our chat_id
      if (
        update.message &&
        update.message.chat.id === chatIdNumber &&
        update.message.text
      ) {
        const solution = update.message.text.trim();

        // Ignore Telegram commands (e.g., /start)
        if (solution.startsWith('/')) continue;

        log('INFO', `CAPTCHA: Solution received via Telegram: "${solution}"`);
        await sendTelegram(`✅ Solution received: *${solution}*\nInserting into form...`);
        return solution;
      }
    }

    // Wait 2s between each poll (getUpdates already has 5s long-polling)
    await new Promise(resolve => setTimeout(resolve, 2000));
  }

  // Timeout
  log('WARN', 'CAPTCHA: Timeout — no solution received in 5 minutes.');
  await sendTelegram('⏰ *Timeout!* No solution received in 5 minutes. Skipping job...');
  return null;
}
