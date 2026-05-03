// Token cost tracking for Gemini calls.
// Records input/output tokens for each call, calculates cost in USD,
// and displays a summary at the end of execution.
//
// Pricing: Gemini 1.5 Pro (standard tier ≤ 200K context)
// - Input:  $1.25 / 1M tokens
// - Output: $10.00 / 1M tokens
// - Cached: $0.125 / 1M tokens
// Source: https://ai.google.dev/gemini-api/docs/pricing

import { log } from './logger.js';

// ========== PRICING ==========

interface ModelPricing {
  inputPer1M: number;
  outputPer1M: number;
  cachedPer1M: number;
}

const PRICING: Record<string, ModelPricing> = {
  'gemini-1.5-pro': {
    inputPer1M: 1.25,
    outputPer1M: 10.00,
    cachedPer1M: 0.125,
  },
  'gemini-1.5-flash': {
    inputPer1M: 0.15,
    outputPer1M: 0.60,
    cachedPer1M: 0.0375,
  },
  'gemini-2.0-flash': {
    inputPer1M: 0.10,
    outputPer1M: 0.40,
    cachedPer1M: 0.025,
  },
};

// Fallback for models not listed (uses 1.5 Pro pricing)
const PRICING_FALLBACK: ModelPricing = {
  inputPer1M: 1.25,
  outputPer1M: 10.00,
  cachedPer1M: 0.125,
};

// ========== TYPES ==========

// Fields returned by Gemini SDK in response.usageMetadata
export interface UsageMetadata {
  promptTokenCount?: number;
  candidatesTokenCount?: number;
  totalTokenCount?: number;
  cachedContentTokenCount?: number;
  thoughtsTokenCount?: number;
}

interface UsageRecord {
  timestamp: string;
  model: string;
  context: string;
  inputTokens: number;
  outputTokens: number;
  cachedTokens: number;
  totalTokens: number;
  costUSD: number;
}

// ========== TRACKER (SINGLETON) ==========

const records: UsageRecord[] = [];
let totalCost = 0;
let totalTokens = 0;

function getPricing(model: string): ModelPricing {
  if (PRICING[model]) return PRICING[model];
  for (const [key, pricing] of Object.entries(PRICING)) {
    if (model.startsWith(key)) return pricing;
  }
  return PRICING_FALLBACK;
}

function calculateCost(
  model: string,
  inputTokens: number,
  outputTokens: number,
  cachedTokens: number,
): number {
  const pricing = getPricing(model);
  const newInputTokens = inputTokens - cachedTokens;

  const costInput = (newInputTokens / 1_000_000) * pricing.inputPer1M;
  const costCached = (cachedTokens / 1_000_000) * pricing.cachedPer1M;
  const costOutput = (outputTokens / 1_000_000) * pricing.outputPer1M;

  return costInput + costCached + costOutput;
}

/**
 * Records token usage from a model call.
 * 
 * @param model - Model name
 * @param usage - usageMetadata from model response
 * @param context - Context identifier
 */
export function registerTokenUsage(
  model: string,
  usage: UsageMetadata | undefined | null,
  context: string,
): void {
  if (!usage) return;

  const inputTokens = usage.promptTokenCount ?? 0;
  const outputTokens = (usage.candidatesTokenCount ?? 0) + (usage.thoughtsTokenCount ?? 0);
  const cachedTokens = usage.cachedContentTokenCount ?? 0;
  const totalTokensVal = usage.totalTokenCount ?? (inputTokens + outputTokens);

  const costUSD = calculateCost(model, inputTokens, outputTokens, cachedTokens);

  records.push({
    timestamp: new Date().toISOString(),
    model,
    context,
    inputTokens,
    outputTokens,
    cachedTokens,
    totalTokens: totalTokensVal,
    costUSD,
  });

  totalCost += costUSD;
  totalTokens += totalTokensVal;
}

/**
 * Returns the total accumulated cost in USD.
 */
export function getTotalCost(): number {
  return totalCost;
}

/**
 * Returns the total tokens consumed.
 */
export function getTotalTokens(): number {
  return totalTokens;
}

/**
 * Returns the total number of recorded calls.
 */
export function getTotalCalls(): number {
  return records.length;
}

/**
 * Returns a summary grouped by context.
 */
export function getSummaryByContext(): Record<string, { calls: number; tokens: number; costUSD: number }> {
  const byContext: Record<string, { calls: number; tokens: number; costUSD: number }> = {};

  for (const r of records) {
    if (!byContext[r.context]) {
      byContext[r.context] = { calls: 0, tokens: 0, costUSD: 0 };
    }
    byContext[r.context].calls++;
    byContext[r.context].tokens += r.totalTokens;
    byContext[r.context].costUSD += r.costUSD;
  }

  return byContext;
}

/**
 * Displays a formatted summary in the log.
 */
export function displayTokenSummary(): void {
  if (records.length === 0) {
    log('INFO', 'Tokens: No calls recorded.');
    return;
  }

  const byContext = getSummaryByContext();

  log('INFO', '='.repeat(60));
  log('INFO', '  TOKEN COST SUMMARY');
  log('INFO', '='.repeat(60));
  log('INFO', `  Total calls:   ${records.length}`);
  log('INFO', `  Total tokens:  ${totalTokens.toLocaleString('en-US')}`);
  log('INFO', `  Total cost:    $${totalCost.toFixed(4)} USD`);

  if (records.length > 0) {
    log('INFO', `  Avg per call:  $${(totalCost / records.length).toFixed(6)} USD`);
  }

  log('INFO', '  ---');
  log('INFO', '  By context:');

  for (const [ctx, data] of Object.entries(byContext)) {
    log('INFO', `    ${ctx}: ${data.calls} call(s), ${data.tokens.toLocaleString('en-US')} tokens, $${data.costUSD.toFixed(4)}`);
  }
}

/**
 * Returns raw data for database persistence.
 */
export function getRecords(): UsageRecord[] {
  return [...records];
}

/**
 * Resets the tracker.
 */
export function resetTracker(): void {
  records.length = 0;
  totalCost = 0;
  totalTokens = 0;
}
