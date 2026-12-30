/**
 * Captures the screenshots, from inside the sercher container that scripts/screenshots starts.
 * Its arguments are the folder to save to and the extensions to capture, all of them when none are named.
 */

import { mkdir, readdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
// Resolves to sercher's own copy, as the checkout is mounted under /app.
import { chromium, type Browser, type Page } from 'patchright';
import { SHOTS, THEME_SHOT, type Shot } from './shots.ts';

type ColorScheme = 'light' | 'dark';

const SERCHER_URL = 'http://localhost:3000';
const CONFIG_FILE = '/app/storage/config.yml';
const REPOSITORY_DIR = join(import.meta.dirname, '../..');
const DEFAULT_THEME = 'default';
const THEME_PAGE = 'theme';
const THEME_FOLDER_SUFFIX = '-theme';
const THEME_WINDOW_HEIGHT = 780;
// Taller than any widget, as the browser doesn't paint the part of a widget's frame that's off screen.
const WIDGET_WINDOW_HEIGHT = 1800;
const PIXEL_DENSITY = 2;
// Few enough that widgets still render within sercher's time limit.
const SHOTS_AT_ONCE = 4;
// The page's background kept around a widget.
const MARGIN = 16;
const CONFIG_TIMEOUT_MS = 90_000;
const CONFIG_POLL_MS = 250;
// How widgets say that they have nothing to show, or that the stream broke off.
const FAILURE_PATTERN = /Couldn['’]t load|No .+ yet\. Set/;
const LOADING_SELECTOR = '.ui-loading, [data-widget-grid-loading]';
const LOADING_TIMEOUT_MS = 20_000;
const SETTLE_MS = 750;
const FAILED_STREAM_SELECTOR = '[data-widget-stream-state="failed"]';

const [outputDir, ...requestedNames] = process.argv.slice(2);
const themeNames = await listThemeNames();
const extensionNames = [...Object.keys(SHOTS), ...themeNames];
const unknownNames = requestedNames.filter(
    (name) => !extensionNames.includes(name),
);

await mkdir(outputDir, { recursive: true });

if (unknownNames.length > 0) {
    console.error(
        `No screenshot is set up for ${unknownNames.join(', ')}. Add it to shots.ts.`,
    );
    process.exit(1);
}

const wantedNames = requestedNames.length > 0 ? requestedNames : extensionNames;
const browser = await chromium.launch({ channel: 'chromium' });

await applyTheme(DEFAULT_THEME);

const wantedShotNames = wantedNames.filter(
    (name) => !themeNames.includes(name),
);
const wantedThemeNames = wantedNames.filter((name) =>
    themeNames.includes(name),
);

for (let start = 0; start < wantedShotNames.length; start += SHOTS_AT_ONCE) {
    await Promise.all(
        wantedShotNames
            .slice(start, start + SHOTS_AT_ONCE)
            .map(captureOrReport),
    );
}

// One at a time, as sercher has one theme at a time.
for (const name of wantedThemeNames) await captureOrReport(name);

await browser.close();

async function listThemeNames(): Promise<string[]> {
    const names = await readdir(REPOSITORY_DIR);

    return names.filter((name) => name.endsWith(THEME_FOLDER_SUFFIX));
}

async function captureOrReport(name: string): Promise<void> {
    try {
        const image = themeNames.includes(name)
            ? await captureTheme(name)
            : await captureShot(name);

        await writeFile(join(outputDir, `${name}.png`), image);
        console.log(`✓ ${name}`);
    } catch (error) {
        console.error(
            `✗ ${name}: ${error instanceof Error ? error.message : String(error)}`,
        );
        process.exitCode = 1;
    }
}

async function captureShot(name: string): Promise<Buffer> {
    const shot = SHOTS[name];
    const page = await openShot(
        browser,
        name,
        shot,
        WIDGET_WINDOW_HEIGHT,
        'dark',
    );

    try {
        await assertLoaded(page);

        return await screenshotWithMargin(page, shot.selector);
    } finally {
        await page.context().close();
    }
}

/**
 * The search page in the theme, light on the left and dark on the right.
 */
async function captureTheme(name: string): Promise<Buffer> {
    await applyTheme(`sercher/${name}`);

    try {
        const light = await captureThemeScheme('light');
        const dark = await captureThemeScheme('dark');

        return await joinSideBySide(light, dark);
    } finally {
        await applyTheme(DEFAULT_THEME);
    }
}

async function captureThemeScheme(colorScheme: ColorScheme): Promise<Buffer> {
    const page = await openShot(
        browser,
        THEME_PAGE,
        THEME_SHOT,
        THEME_WINDOW_HEIGHT,
        colorScheme,
    );

    try {
        return await page.screenshot();
    } finally {
        await page.context().close();
    }
}

async function openShot(
    browser: Browser,
    pageName: string,
    { query, windowWidth }: Shot,
    windowHeight: number,
    colorScheme: ColorScheme,
): Promise<Page> {
    const context = await browser.newContext({
        colorScheme,
        deviceScaleFactor: PIXEL_DENSITY,
        locale: 'en-GB',
        timezoneId: 'Europe/Vienna',
        viewport: { width: windowWidth, height: windowHeight },
    });
    const page = await context.newPage();

    await page.goto(pageUrl(pageName, query));
    await waitUntilLoaded(page);

    return page;
}

/**
 * Waits for the widgets' streams, then for the images they brought.
 */
async function waitUntilLoaded(page: Page): Promise<void> {
    await page.waitForLoadState('networkidle');

    // Widgets with browser code are in a frame of their own.
    for (const frame of page.frames()) {
        await frame.waitForFunction(
            (selector) =>
                ![...document.querySelectorAll(selector)].some((element) =>
                    element.checkVisibility(),
                ),
            LOADING_SELECTOR,
            { timeout: LOADING_TIMEOUT_MS },
        );
    }

    // Images can still be on their way, and a frame's new height too.
    await page.waitForTimeout(SETTLE_MS);
    await page.waitForLoadState('networkidle');
}

function pageUrl(pageName: string, query: string | undefined): string {
    if (query === undefined) return `${SERCHER_URL}/${pageName}`;

    return `${SERCHER_URL}/${pageName}/search?${new URLSearchParams({ q: query })}`;
}

async function assertLoaded(page: Page): Promise<void> {
    for (const frame of page.frames()) {
        const text = await frame.locator('body').innerText();
        const failure = text
            .split('\n')
            .find((line) => FAILURE_PATTERN.test(line));

        if (failure) throw new Error(failure);
        if ((await frame.locator(FAILED_STREAM_SELECTOR).count()) > 0)
            throw new Error('Its stream failed');
    }
}

async function screenshotWithMargin(
    page: Page,
    selector: string,
): Promise<Buffer> {
    const box = await page
        .locator(selector)
        .first()
        .boundingBox({ timeout: 1000 });

    if (!box) throw new Error(`Nothing on the page matches ${selector}`);

    return page.screenshot({
        clip: {
            x: box.x - MARGIN,
            y: box.y - MARGIN,
            width: box.width + 2 * MARGIN,
            height: box.height + 2 * MARGIN,
        },
    });
}

async function joinSideBySide(left: Buffer, right: Buffer): Promise<Buffer> {
    const page = await browser.newPage({
        viewport: {
            width: 2 * THEME_SHOT.windowWidth,
            height: THEME_WINDOW_HEIGHT,
        },
    });

    try {
        await page.setContent(
            `<body style="margin: 0; display: flex">${toImageTag(left)}${toImageTag(right)}</body>`,
        );

        return await page.screenshot();
    } finally {
        await page.close();
    }
}

function toImageTag(image: Buffer): string {
    return `<img style="width: 50%" src="data:image/png;base64,${image.toString('base64')}">`;
}

/**
 * Writes a config with a page for every shot, in the theme, and waits until sercher serves it.
 */
async function applyTheme(theme: string): Promise<void> {
    const shotPages = Object.entries(SHOTS).map(([name, shot]) => [
        name,
        shot.page,
    ]);
    const config = {
        extension_repositories: {
            sercher: 'gggiii/sercher-extensions',
            samples: 'screenshots/samples',
        },
        settings: { theme },
        pages: {
            [THEME_PAGE]: THEME_SHOT.page,
            ...Object.fromEntries(shotPages),
        },
    };

    // JSON is YAML too.
    await writeFile(CONFIG_FILE, JSON.stringify(config));
    await waitForTheme(theme);
}

async function waitForTheme(theme: string): Promise<void> {
    const deadline = Date.now() + CONFIG_TIMEOUT_MS;
    const themeFolder = theme.split('/').at(-1);

    while (Date.now() < deadline) {
        const html = await readThemePage();
        const themeLink =
            /\/extensions\/[^"]*?([^/"]+-theme)\//.exec(html ?? '')?.[1] ??
            DEFAULT_THEME;

        if (html !== undefined && themeLink === themeFolder) return;

        await sleep(CONFIG_POLL_MS);
    }

    throw new Error(
        `sercher didn't pick up its config with the theme ${theme}`,
    );
}

// Undefined while sercher is starting, or still on a config without the page.
async function readThemePage(): Promise<string | undefined> {
    try {
        const response = await fetch(`${SERCHER_URL}/${THEME_PAGE}`);

        return response.ok ? await response.text() : undefined;
    } catch {
        return undefined;
    }
}
