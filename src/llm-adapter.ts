// Multi-LLM Adapter Pattern.
// Uses a lightweight interface without extra dependencies: native fetch for Ollama 
// and OpenAI-compatible, native SDK for Gemini.

import { GoogleGenAI } from '@google/genai';
import { log } from './logger.js';
import { registerTokenUsage, type UsageMetadata } from './token-tracker.js';

// ========== INTERFACE ==========

export interface LLMResponse {
  text: string;
  usageMetadata?: UsageMetadata;
}

export interface LLMProvider {
  readonly name: string;
  generate(prompt: string): Promise<LLMResponse>;
}

// ========== GEMINI PROVIDER ==========

class GeminiProvider implements LLMProvider {
  readonly name = 'gemini';
  private ai: GoogleGenAI;

  constructor(private apiKey: string, private model: string) {
    this.ai = new GoogleGenAI({ apiKey });
  }

  async generate(prompt: string): Promise<LLMResponse> {
    const response = await this.ai.models.generateContent({
      model: this.model,
      contents: [{ role: 'user', parts: [{ text: prompt }] }],
    });

    return {
      text: response.text?.trim() ?? '',
      usageMetadata: response.usageMetadata as UsageMetadata | undefined,
    };
  }
}

// ========== OLLAMA PROVIDER ==========

class OllamaProvider implements LLMProvider {
  readonly name = 'ollama';

  constructor(private model: string, private baseUrl: string) {}

  async generate(prompt: string): Promise<LLMResponse> {
    const url = `${this.baseUrl}/api/chat`;

    const response = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model: this.model,
        messages: [{ role: 'user', content: prompt }],
        stream: false,
      }),
    });

    if (!response.ok) {
      const body = await response.text();
      throw new Error(`Ollama error ${response.status}: ${body}`);
    }

    const data = await response.json() as {
      message: { content: string };
      prompt_eval_count?: number;
      eval_count?: number;
    };

    const promptTokens = data.prompt_eval_count ?? 0;
    const outputTokens = data.eval_count ?? 0;

    return {
      text: data.message.content.trim(),
      usageMetadata: {
        promptTokenCount: promptTokens,
        candidatesTokenCount: outputTokens,
        totalTokenCount: promptTokens + outputTokens,
      },
    };
  }
}

// ========== OPENAI-COMPATIBLE PROVIDER ==========

class OpenAICompatProvider implements LLMProvider {
  readonly name = 'openai';

  constructor(
    private model: string,
    private apiKey: string,
    private baseUrl: string,
  ) {}

  async generate(prompt: string): Promise<LLMResponse> {
    const url = `${this.baseUrl}/chat/completions`;

    const response = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${this.apiKey}`,
      },
      body: JSON.stringify({
        model: this.model,
        messages: [{ role: 'user', content: prompt }],
        temperature: 0.4,
      }),
    });

    if (!response.ok) {
      const body = await response.text();
      throw new Error(`OpenAI-compat error ${response.status}: ${body}`);
    }

    const data = await response.json() as {
      choices: Array<{ message: { content: string } }>;
      usage?: { prompt_tokens?: number; completion_tokens?: number; total_tokens?: number };
    };

    return {
      text: data.choices[0].message.content.trim(),
      usageMetadata: {
        promptTokenCount: data.usage?.prompt_tokens,
        candidatesTokenCount: data.usage?.completion_tokens,
        totalTokenCount: data.usage?.total_tokens,
      },
    };
  }
}

// ========== FACTORY + SINGLETON ==========

let auxProvider: LLMProvider | null = null;
let fallbackProvider: LLMProvider | null = null;

/**
 * Configures the auxiliary provider.
 */
export function configureAuxLLM(config: {
  provider: string;
  model: string;
  geminiApiKey?: string;
  geminiModel?: string;
  ollamaUrl?: string;
  openaiApiKey?: string;
  openaiBaseUrl?: string;
}): void {
  auxProvider = createProvider(
    config.provider,
    config.model,
    config.geminiApiKey,
    config.ollamaUrl,
    config.openaiApiKey,
    config.openaiBaseUrl,
  );

  if (config.provider !== 'gemini' && config.geminiApiKey) {
    fallbackProvider = new GeminiProvider(config.geminiApiKey, config.geminiModel || 'gemini-1.5-flash');
  }

  log('INFO', `Auxiliary LLM: ${auxProvider.name} (${config.model})${fallbackProvider ? ` — fallback: ${fallbackProvider.name}` : ''}`);
}

function createProvider(
  type: string,
  model: string,
  geminiApiKey?: string,
  ollamaUrl?: string,
  openaiApiKey?: string,
  openaiBaseUrl?: string,
): LLMProvider {
  switch (type) {
    case 'gemini':
      if (!geminiApiKey) throw new Error('GEMINI_API_KEY required for gemini provider');
      return new GeminiProvider(geminiApiKey, model);

    case 'ollama':
      return new OllamaProvider(model, ollamaUrl || 'http://localhost:11434');

    case 'openai':
      return new OpenAICompatProvider(
        model,
        openaiApiKey || '',
        openaiBaseUrl || 'https://api.openai.com/v1',
      );

    default:
      throw new Error(`Unknown LLM provider: "${type}". Use: gemini, ollama, or openai.`);
  }
}

/**
 * Generates text using the configured auxiliary provider.
 * 
 * @param prompt - Prompt text
 * @param context - Identifier for token tracking
 * @returns Generated text
 */
export async function generateTextAux(prompt: string, context: string): Promise<LLMResponse> {
  if (!auxProvider) {
    throw new Error('Auxiliary LLM not configured. Call configureAuxLLM() first.');
  }

  try {
    const response = await auxProvider.generate(prompt);
    registerTokenUsage(
      `${auxProvider.name}:aux`,
      response.usageMetadata,
      context,
    );
    return response;
  } catch (error) {
    const msg = error instanceof Error ? error.message : String(error);
    log('WARN', `Auxiliary LLM (${auxProvider.name}) failed: ${msg}`);

    if (fallbackProvider) {
      log('INFO', `Trying fallback: ${fallbackProvider.name}...`);
      const response = await fallbackProvider.generate(prompt);
      registerTokenUsage(
        `${fallbackProvider.name}:fallback`,
        response.usageMetadata,
        `${context}_fallback`,
      );
      return response;
    }

    throw error;
  }
}

/**
 * Returns the name of the current auxiliary provider.
 */
export function getAuxProviderName(): string {
  return auxProvider?.name ?? 'not_configured';
}
