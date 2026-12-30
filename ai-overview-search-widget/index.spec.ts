import { describe, expect, it, vi } from 'vitest';
import type { ExtensionContext, SearchQuery } from '../vendor-types.js';
import { withoutCodeFence } from './code-fence.js';
import aiOverview, { isOptedOut } from './index.js';
import {
    chatCompletionsUrl,
    completionPieces,
    readProviderSettings,
} from './provider.js';

const SETTINGS = {
    base_url: 'https://api.openai.com/v1/',
    api_key: 'secret',
    model: 'gpt-5-mini',
    system_prompt: 'Answer in HTML.',
};

/**
 * A body that arrives in the given parts, like a network stream split at arbitrary points.
 */
function bodyOf(parts: string[]): ReadableStream<Uint8Array> {
    const encoder = new TextEncoder();

    return new ReadableStream({
        start(controller) {
            parts.forEach((part) => controller.enqueue(encoder.encode(part)));
            controller.close();
        },
    });
}

function serverSentEvents(pieces: string[]): string {
    const events = pieces.map(
        (content) =>
            `data: ${JSON.stringify({ choices: [{ delta: { content } }] })}\n\n`,
    );

    return [...events, 'data: [DONE]\n\n'].join('');
}

function streamedResponse(pieces: string[], status = 200) {
    return () => new Response(bodyOf([serverSentEvents(pieces)]), { status });
}

function contextFor(
    createResponse: () => Response,
    settings: ExtensionContext['settings'] = SETTINGS,
) {
    const store = new Map<string, unknown>();
    const fetch = vi.fn((_input: string | URL, _init?: RequestInit) =>
        Promise.resolve(createResponse()),
    );
    const context: ExtensionContext = {
        fetch,
        settings,
        cache: {
            get: <T>(key: string) => Promise.resolve(store.get(key) as T),
            set: (key, value) => Promise.resolve(void store.set(key, value)),
            delete: (key) => Promise.resolve(void store.delete(key)),
        },
    };

    return { context, fetch };
}

function queryFor(text: string): SearchQuery {
    return { text, type: 'web', locale: {}, safeSearch: true, page: 1 };
}

function render(text: string, context: ExtensionContext) {
    return aiOverview.render(queryFor(text), context);
}

async function collect(pieces: AsyncIterable<string>): Promise<string[]> {
    const collected: string[] = [];

    for await (const piece of pieces) collected.push(piece);

    return collected;
}

async function streamHtml(text: string, context: ExtensionContext) {
    const pieces = await collect(aiOverview.stream(queryFor(text), context));

    return pieces.join('');
}

function sentMessages(fetch: ReturnType<typeof contextFor>['fetch']) {
    const [, init] = fetch.mock.calls[0];

    return (JSON.parse(String(init?.body)) as { messages: unknown[] }).messages;
}

async function* piecesOf(pieces: string[]): AsyncGenerator<string> {
    yield* pieces;
}

describe('isOptedOut', () => {
    it('finds -ai as its own word anywhere in the query', () => {
        expect(isOptedOut('-ai cats')).toBe(true);
        expect(isOptedOut('cats -ai')).toBe(true);
        expect(isOptedOut('cats -AI dogs')).toBe(true);
    });

    it('ignores ai inside other words', () => {
        expect(isOptedOut('cats')).toBe(false);
        expect(isOptedOut('ai cats')).toBe(false);
        expect(isOptedOut('cats -air')).toBe(false);
        expect(isOptedOut('open-ai')).toBe(false);
    });
});

describe('readProviderSettings', () => {
    it('needs a base URL and model, but not an API key or system prompt', () => {
        expect(
            readProviderSettings({
                base_url: 'http://ollama:11434/v1',
                model: 'llama3',
                api_key: '',
                system_prompt: ' ',
            }),
        ).toEqual({
            baseUrl: 'http://ollama:11434/v1',
            model: 'llama3',
            apiKey: '',
            systemPrompt: '',
        });
        expect(
            readProviderSettings({ ...SETTINGS, model: ' ' }),
        ).toBeUndefined();
        expect(
            readProviderSettings({ ...SETTINGS, base_url: undefined }),
        ).toBeUndefined();
    });
});

describe('chatCompletionsUrl', () => {
    it('appends the endpoint with a single slash', () => {
        expect(chatCompletionsUrl('https://openrouter.ai/api/v1/')).toBe(
            'https://openrouter.ai/api/v1/chat/completions',
        );
    });
});

describe('completionPieces', () => {
    it('reads the content of events split across body chunks', async () => {
        const events = serverSentEvents(['<p>Cats', ' purr.</p>']);
        const body = bodyOf([events.slice(0, 20), events.slice(20)]);

        expect(await collect(completionPieces(body))).toEqual([
            '<p>Cats',
            ' purr.</p>',
        ]);
    });

    it('skips keep-alive comments and stops at the end marker', async () => {
        const body = bodyOf([
            ': OPENROUTER PROCESSING\n\n',
            serverSentEvents(['<p>Hi</p>']),
            'data: {"choices":[{"delta":{"content":"ignored"}}]}\n\n',
        ]);

        expect(await collect(completionPieces(body))).toEqual(['<p>Hi</p>']);
    });

    it('fails on an error the provider sends mid-stream', async () => {
        const body = bodyOf(['data: {"error":{"message":"overloaded"}}\n\n']);

        await expect(collect(completionPieces(body))).rejects.toThrow(
            'overloaded',
        );
    });
});

describe('withoutCodeFence', () => {
    it('drops a fence around the streamed HTML', async () => {
        const pieces = piecesOf([
            '``',
            '`html\n<p>Cats',
            ' purr.</p>\n`',
            '``',
        ]);

        expect((await collect(withoutCodeFence(pieces))).join('')).toBe(
            '<p>Cats purr.</p>',
        );
    });

    it('passes unfenced HTML through as it arrives', async () => {
        const pieces = piecesOf(['<p>Cats', ' purr.</p>']);

        expect(await collect(withoutCodeFence(pieces))).toEqual([
            '<p>Cats',
            ' purr.</p>',
        ]);
    });
});

describe('ai overview render', () => {
    it('shows the shell to stream into without asking the provider', async () => {
        const { context, fetch } = contextFor(streamedResponse([]));

        const html = await render('cats', context);

        expect(html).toContain('AI Overview');
        expect(html).toContain('data-stream-target');
        expect(fetch).not.toHaveBeenCalled();
    });

    it('asks to fill in the settings when they are missing', async () => {
        const { context } = contextFor(streamedResponse([]), {
            ...SETTINGS,
            model: '',
        });

        const html = await render('cats', context);

        expect(html).toContain('No AI provider yet.');
        expect(html).not.toContain('data-stream-target');
    });

    it('shows nothing when opted out or without a query', async () => {
        const { context } = contextFor(streamedResponse([]));

        expect(await render('cats -ai', context)).toBe('');
        expect(await render('  ', context)).toBe('');
    });
});

describe('ai overview stream', () => {
    it('streams the answer from the provider', async () => {
        const { context, fetch } = contextFor(
            streamedResponse(['<p>Cats', ' purr.</p>']),
        );

        const html = await streamHtml('cats', context);

        expect(html).toBe('<p>Cats purr.</p>');
        expect(fetch).toHaveBeenCalledWith(
            'https://api.openai.com/v1/chat/completions',
            expect.objectContaining({
                method: 'POST',
                body: expect.stringContaining('"stream":true'),
                headers: expect.objectContaining({
                    Authorization: 'Bearer secret',
                }),
            }),
        );
    });

    it('asks the provider only once for a repeated query', async () => {
        const { context, fetch } = contextFor(
            streamedResponse(['<p>Cats purr.</p>']),
        );

        await streamHtml('cats', context);
        const html = await streamHtml('cats', context);

        expect(html).toContain('<p>Cats purr.</p>');
        expect(fetch).toHaveBeenCalledTimes(1);
    });

    it('sends the system prompt from the settings before the query', async () => {
        const { context, fetch } = contextFor(
            streamedResponse(['<p>Cats purr.</p>']),
        );

        await streamHtml('cats', context);

        expect(sentMessages(fetch)).toEqual([
            { role: 'system', content: 'Answer in HTML.' },
            { role: 'user', content: 'cats' },
        ]);
    });

    it('sends no system message when the prompt is empty', async () => {
        const { context, fetch } = contextFor(
            streamedResponse(['<p>Cats purr.</p>']),
            { ...SETTINGS, system_prompt: '' },
        );

        await streamHtml('cats', context);

        expect(sentMessages(fetch)).toEqual([
            { role: 'user', content: 'cats' },
        ]);
    });

    it('asks the provider again once the system prompt changes', async () => {
        const { context, fetch } = contextFor(
            streamedResponse(['<p>Cats purr.</p>']),
        );

        await streamHtml('cats', context);
        context.settings.system_prompt = 'Answer in one sentence of HTML.';
        await streamHtml('cats', context);

        expect(fetch).toHaveBeenCalledTimes(2);
    });

    it('asks again after switching to a provider with the same model name', async () => {
        const { context, fetch } = contextFor(
            streamedResponse(['<p>Cats purr.</p>']),
        );

        await streamHtml('cats', context);
        context.settings.base_url = 'https://openrouter.ai/api/v1';
        await streamHtml('cats', context);

        expect(fetch).toHaveBeenCalledTimes(2);
    });

    it('fails when the provider responds with an error', async () => {
        const { context } = contextFor(streamedResponse([], 401));

        await expect(streamHtml('cats', context)).rejects.toThrow('401');
    });

    it('fails without caching when the answer is empty', async () => {
        const { context, fetch } = contextFor(streamedResponse([]));

        await expect(streamHtml('cats', context)).rejects.toThrow('empty');
        await expect(streamHtml('cats', context)).rejects.toThrow('empty');
        expect(fetch).toHaveBeenCalledTimes(2);
    });
});
