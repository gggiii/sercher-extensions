/**
 * Drops the markdown code fence models often wrap HTML in despite being told not to, while it streams.
 */

// Held back while streaming, as it may turn out to be the closing fence.
const POSSIBLE_CLOSING_FENCE_PATTERN = /[`\s]*$/;

/**
 * The pieces without a code fence around them. Text that may be the closing fence is held
 * back until more follows, as what's already sent can't be taken back.
 */
export function withoutCodeFence(
    pieces: AsyncIterable<string>,
): AsyncGenerator<string> {
    return withoutClosingFence(withoutOpeningFence(pieces));
}

async function* withoutOpeningFence(
    pieces: AsyncIterable<string>,
): AsyncGenerator<string> {
    let beginning = '';
    let openingDropped = false;

    for await (const piece of pieces) {
        if (openingDropped) {
            yield piece;
            continue;
        }

        beginning += piece;
        const rest = afterOpeningFence(beginning);

        if (rest === undefined) continue;

        openingDropped = true;

        if (rest) yield rest;
    }
}

/**
 * The pieces with trailing backticks and whitespace held back until more text follows. Whatever is
 * held back at the end is dropped, as it's the closing fence or nothing worth showing.
 */
async function* withoutClosingFence(
    pieces: AsyncIterable<string>,
): AsyncGenerator<string> {
    let heldBack = '';

    for await (const piece of pieces) {
        const text = heldBack + piece;
        const ready = text.replace(POSSIBLE_CLOSING_FENCE_PATTERN, '');

        heldBack = text.slice(ready.length);

        if (ready) yield ready;
    }
}

/**
 * The text after its leading whitespace and opening fence line, e.g. "```html", or undefined while
 * that line hasn't fully arrived yet.
 */
function afterOpeningFence(beginning: string): string | undefined {
    const text = beginning.trimStart();

    if (!text) return undefined;

    if (!text.startsWith('`')) return text;

    const lineBreakIndex = text.indexOf('\n');

    if (lineBreakIndex === -1) return undefined;

    return text.slice(lineBreakIndex + 1);
}
