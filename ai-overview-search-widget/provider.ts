/**
 * Asks any OpenAI-compatible chat completions API, e.g. OpenAI, OpenRouter, Ollama or Gemini, and streams its answer.
 */

import type { ExtensionContext, SearchQuery } from '../vendor-types.js';

const SERVER_SENT_EVENT_DATA_PREFIX = 'data:';
const STREAM_END_MARKER = '[DONE]';

export interface ProviderSettings {
    baseUrl: string;
    apiKey: string;
    model: string;
    // Empty sends no system message, leaving the model to its own defaults.
    systemPrompt: string;
}

interface ChatCompletionChunk {
    choices?: { delta?: { content?: string | null } }[];
    // Some providers report a failure mid-stream instead of with the status.
    error?: { message?: string };
}

/**
 * The provider settings, or undefined when the ones every provider needs are missing.
 * The API key may be empty, as local providers like Ollama don't need one.
 */
export function readProviderSettings(
    settings: ExtensionContext['settings'],
): ProviderSettings | undefined {
    const baseUrl = readText(settings.base_url);
    const model = readText(settings.model);

    if (!baseUrl || !model) return undefined;

    return {
        baseUrl,
        apiKey: readText(settings.api_key),
        model,
        systemPrompt: readText(settings.system_prompt),
    };
}

/**
 * The model's answer to the query, in pieces as it writes them. Throws when the provider fails.
 */
export async function* askProvider(
    provider: ProviderSettings,
    query: SearchQuery,
    context: ExtensionContext,
): AsyncGenerator<string> {
    const response = await context.fetch(chatCompletionsUrl(provider.baseUrl), {
        method: 'POST',
        signal: query.signal,
        headers: requestHeaders(provider.apiKey),
        body: JSON.stringify({
            model: provider.model,
            stream: true,
            messages: chatMessages(provider.systemPrompt, query),
        }),
    });

    if (!response.ok || !response.body) {
        throw new Error(`AI provider responded with ${response.status}`);
    }

    yield* completionPieces(response.body);
}

export function chatCompletionsUrl(baseUrl: string): string {
    return `${baseUrl.replace(/\/+$/, '')}/chat/completions`;
}

function requestHeaders(apiKey: string): Record<string, string> {
    const headers: Record<string, string> = {
        'Content-Type': 'application/json',
    };

    if (apiKey) headers.Authorization = `Bearer ${apiKey}`;

    return headers;
}

function chatMessages(systemPrompt: string, query: SearchQuery) {
    const userMessage = { role: 'user', content: userPrompt(query) };

    if (!systemPrompt) return [userMessage];

    return [{ role: 'system', content: systemPrompt }, userMessage];
}

function userPrompt(query: SearchQuery): string {
    const language = query.locale.language;

    if (!language) return query.text;

    return `${query.text}\n\nAnswer in the language with ISO 639-1 code "${language}".`;
}

/**
 * The text pieces of a streamed chat completion, read from its server-sent events.
 */
export async function* completionPieces(
    body: ReadableStream<Uint8Array>,
): AsyncGenerator<string> {
    for await (const line of readLines(body)) {
        // Other lines are event names, ids or keep-alive comments, e.g. OpenRouter's ": OPENROUTER PROCESSING".
        if (!line.startsWith(SERVER_SENT_EVENT_DATA_PREFIX)) continue;

        const data = line.slice(SERVER_SENT_EVENT_DATA_PREFIX.length).trim();

        if (data === STREAM_END_MARKER) return;

        const chunk = JSON.parse(data) as ChatCompletionChunk;

        if (chunk.error) {
            throw new Error(
                `AI provider failed: ${chunk.error.message ?? 'unknown error'}`,
            );
        }

        const content = chunk.choices?.[0]?.delta?.content;

        if (content) yield content;
    }
}

/**
 * Lines of a response body as they arrive, without their line breaks.
 */
async function* readLines(
    body: ReadableStream<Uint8Array>,
): AsyncGenerator<string> {
    const decoder = new TextDecoder();
    let unfinishedLine = '';

    for await (const bytes of body) {
        // stream: true keeps a character split across chunks for the next one.
        const text = decoder.decode(bytes, { stream: true });
        const lines = (unfinishedLine + text).split(/\r?\n/);

        unfinishedLine = lines.pop() ?? '';
        yield* lines;
    }

    if (unfinishedLine) yield unfinishedLine;
}

function readText(value: ExtensionContext['settings'][string]): string {
    return typeof value === 'string' ? value.trim() : '';
}
