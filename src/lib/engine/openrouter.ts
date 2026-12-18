/**
 * Engine v3 — OpenRouter client
 *
 * Two thin wrappers over the OpenRouter API, used by the two-pass engine:
 *
 * 1. `callDecisions()` — POST /api/v1/decisions. Asks a decision model one
 *    typed question per criterion and gets back a choice per question, with no
 *    free-form text. Cheaper and more stable than asking for JSON prose.
 * 2. `callChat()` — POST /api/v1/chat/completions. A regular vision chat call,
 *    used for the description pass that writes what failed.
 *
 * Both take the API key from the caller so the module stays testable; the
 * engine reads it from the environment (`OPENROUTER_API_KEY`).
 */

const OPENROUTER_BASE_URL = 'https://openrouter.ai/api/v1';

/** Keeps a stuck provider from eating the route's whole time budget. */
export const DEFAULT_OPENROUTER_TIMEOUT_MS = 45000;

export interface OpenRouterUsage {
  input: number;
  output: number;
  total: number;
  /** Exact credits charged, when the provider reports them. */
  costUsd?: number;
}

// ─── Decisions ───

export type DecisionChoice = 'cumple' | 'no_cumple' | 'no_se_ve';

export interface DecisionQuestion {
  /** One of `cumple` / `no_cumple` / `no_se_ve`. */
  id: string;
  instructions: string;
  /** Optional per-option descriptions; the keys are the choices above. */
  criteria?: Record<string, string>;
}

export interface DecisionAnswer {
  questionId: string;
  choice: string | null;
  probabilities?: Record<string, number>;
  confidence?: number;
}

export interface DecisionsResult {
  answers: DecisionAnswer[];
  usage: OpenRouterUsage;
  model: string;
  processingTimeMs: number;
}

interface RawDecisionsResponse {
  model?: string;
  answers?: Record<
    string,
    {
      type?: string;
      choice?: string;
      probabilities?: Record<string, number>;
      confidence?: number;
    }
  >;
  usage?: {
    input_tokens?: number;
    output_tokens?: number;
    total_tokens?: number;
    cost?: number;
  };
}

export type StatePart =
  | { type: 'text'; text: string }
  | { type: 'image_url'; image_url: { url: string } };

export interface DecisionsRequest {
  apiKey: string;
  model: string;
  /** Shared input: the photo plus the catalog text, sent once for all questions. */
  state: Array<string | StatePart>;
  questions: DecisionQuestion[];
  timeoutMs?: number;
}

export async function callDecisions(request: DecisionsRequest): Promise<DecisionsResult> {
  const startedAt = Date.now();
  const questions: Record<string, unknown> = {};
  for (const question of request.questions) {
    questions[question.id] = {
      type: 'choice',
      instructions: question.instructions,
      ...(question.criteria ? { criteria: question.criteria } : {}),
    };
  }

  const data = await postJson<RawDecisionsResponse>(
    `${OPENROUTER_BASE_URL}/decisions`,
    {
      model: request.model,
      state: request.state,
      questions,
    },
    request.apiKey,
    request.timeoutMs ?? DEFAULT_OPENROUTER_TIMEOUT_MS,
  );

  const answers: DecisionAnswer[] = request.questions.map((question) => {
    const raw = data.answers?.[question.id];
    return {
      questionId: question.id,
      choice: typeof raw?.choice === 'string' ? raw.choice : null,
      probabilities: raw?.probabilities,
      confidence: raw?.confidence,
    };
  });

  return {
    answers,
    usage: readUsage(data.usage),
    model: data.model ?? request.model,
    processingTimeMs: Date.now() - startedAt,
  };
}

// ─── Chat completions ───

export type ChatContentPart =
  | { type: 'text'; text: string }
  | { type: 'image_url'; image_url: { url: string } };

export interface ChatMessage {
  role: 'system' | 'user';
  content: string | ChatContentPart[];
}

export interface ChatRequest {
  apiKey: string;
  model: string;
  messages: ChatMessage[];
  /** Ask the provider to return a JSON object. Default true. */
  jsonResponse?: boolean;
  temperature?: number;
  maxTokens?: number;
  /**
   * Reasoning effort for models that reason by default. `none` turns it off:
   * writing one line about what the photo shows does not need thinking, and
   * thinking is billed as output.
   */
  reasoningEffort?: 'none' | 'low' | 'medium' | 'high';
  timeoutMs?: number;
}

export interface ChatResult {
  text: string;
  usage: OpenRouterUsage;
  model: string;
  processingTimeMs: number;
}

interface RawChatResponse {
  model?: string;
  choices?: Array<{ message?: { content?: string | null } }>;
  usage?: {
    prompt_tokens?: number;
    completion_tokens?: number;
    total_tokens?: number;
    cost?: number;
  };
}

export async function callChat(request: ChatRequest): Promise<ChatResult> {
  const startedAt = Date.now();
  const body: Record<string, unknown> = {
    model: request.model,
    messages: request.messages,
    temperature: request.temperature ?? 0.2,
  };
  if (request.jsonResponse !== false) body.response_format = { type: 'json_object' };
  if (request.maxTokens) body.max_tokens = request.maxTokens;
  if (request.reasoningEffort) body.reasoning = { effort: request.reasoningEffort };

  const data = await postJson<RawChatResponse>(
    `${OPENROUTER_BASE_URL}/chat/completions`,
    body,
    request.apiKey,
    request.timeoutMs ?? DEFAULT_OPENROUTER_TIMEOUT_MS,
  );

  const text = data.choices?.[0]?.message?.content ?? '';
  if (typeof text !== 'string' || text.trim().length === 0) {
    throw new Error('OpenRouter devolvió una respuesta vacía');
  }

  return {
    text,
    usage: readUsage(data.usage),
    model: data.model ?? request.model,
    processingTimeMs: Date.now() - startedAt,
  };
}

// ─── Shared plumbing ───

interface LooseUsage {
  input_tokens?: number;
  output_tokens?: number;
  prompt_tokens?: number;
  completion_tokens?: number;
  total_tokens?: number;
  cost?: number;
}

function readUsage(usage: LooseUsage | undefined): OpenRouterUsage {
  const input = usage?.input_tokens ?? usage?.prompt_tokens ?? 0;
  const output = usage?.output_tokens ?? usage?.completion_tokens ?? 0;
  const total = usage?.total_tokens ?? input + output;
  return { input, output, total, costUsd: usage?.cost };
}

const MAX_ATTEMPTS = 3;
const RETRY_BASE_DELAY_MS = 800;

async function postJson<T>(
  url: string,
  body: unknown,
  apiKey: string,
  timeoutMs: number,
): Promise<T> {
  if (!apiKey) throw new Error('Falta la llave de OpenRouter (OPENROUTER_API_KEY)');

  let lastError: Error | undefined;

  for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt++) {
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const response = await fetch(url, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${apiKey}`,
          'Content-Type': 'application/json',
          // OpenRouter uses these for attribution only; they are optional.
          'HTTP-Referer': 'https://black-box-magic.vercel.app',
          'X-Title': 'Black Box Magic',
        },
        body: JSON.stringify(body),
        signal: controller.signal,
      });

      if (!response.ok) {
        const errorBody = await response.text();
        const message = `OpenRouter API error (${response.status}): ${errorBody.slice(0, 500)}`;
        // 429 and 5xx are worth another try; 4xx is a request problem.
        const retriable = response.status === 429 || response.status >= 500;
        if (!retriable) throw new Error(message);
        lastError = new Error(message);
      } else {
        return (await response.json()) as T;
      }
    } catch (error) {
      lastError = error instanceof Error ? error : new Error(String(error));
      const aborted = lastError.name === 'AbortError';
      if (aborted) lastError = new Error(`OpenRouter timeout after ${timeoutMs}ms`);
    } finally {
      clearTimeout(timeoutId);
    }

    if (attempt < MAX_ATTEMPTS - 1) {
      await new Promise((resolve) => setTimeout(resolve, RETRY_BASE_DELAY_MS * (attempt + 1)));
    }
  }

  throw lastError ?? new Error('OpenRouter request failed');
}
