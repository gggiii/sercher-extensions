/**
 * Hard copy of src/extensions/extension.types.ts from sercher core. Don't edit it here.
 *
 * - To update it, run `pnpm vendor-types <path to this file>` in a sercher checkout.
 */

/**
 * The contract between the app and extensions.
 *
 * - Extensions in other people's repos import these types, so renaming or reshaping anything breaks them.
 */

export interface WebResult {
    url: string;
    title: string;
    description: string;
    faviconUrl?: string;
    /**
     * The source's own rendering of the whole result, sanitized like widget HTML. The plain
     * fields are still needed for dedupe, filtering and pages that can't show it.
     */
    html?: string;
}

export interface ImageResult {
    url: string;
    title: string;
    imageUrl: string;
    thumbnailUrl: string;
    width?: number;
    height?: number;
}

export interface NewsResult {
    url: string;
    title: string;
    description: string;
    // ISO 8601, e.g. "2026-12-12T08:30:00Z". Shown as how long ago it was.
    publishedAt?: string;
    // The outlet, e.g. "The Guardian". The link's host is shown when it's left out.
    publisher?: string;
    thumbnailUrl?: string;
    faviconUrl?: string;
}

export interface VideoResult {
    url: string;
    title: string;
    description: string;
    thumbnailUrl?: string;
    durationSeconds?: number;
    // ISO 8601, e.g. "2026-12-12T08:30:00Z". Shown as how long ago it was.
    publishedAt?: string;
    // The channel or uploader. The link's host is shown when it's left out.
    author?: string;
    faviconUrl?: string;
}

// Each source type maps to the shape of the results it returns.
export interface ResultsByType {
    web: WebResult;
    image: ImageResult;
    news: NewsResult;
    video: VideoResult;
}

export type SourceType = keyof ResultsByType;

export type Result<T extends SourceType = SourceType> = ResultsByType[T];

// Language and region the user wants results for, both optional.
export interface SearchLocale {
    // ISO 639-1 code, e.g. "de".
    language?: string;
    // ISO 3166-1 alpha-2 country code, e.g. "AT".
    region?: string;
}

// How recent results should be. Sources that can't filter by date ignore it.
export type TimeRange = 'day' | 'week' | 'month' | 'year';

export interface SearchQuery<T extends SourceType = SourceType> {
    text: string;
    type: T;
    locale: SearchLocale;
    // Whether the source should ask its engine to filter out explicit results.
    safeSearch: boolean;
    // 1-based results page. Each source maps it to its engine's own offset.
    page: number;
    // Unset means any time.
    timeRange?: TimeRange;
    signal?: AbortSignal;
}

// Key-value store scoped to one extension. Values must be JSON-serialisable.
export interface Cache {
    get<T>(key: string): Promise<T | undefined>;
    set<T>(key: string, value: T, ttlMs: number): Promise<void>;
    delete(key: string): Promise<void>;
}

// What an extension gets from the app for each call.
export interface ExtensionContext {
    // Same signature as the global fetch. A source's goes through the driver its page picks, the rest through plain fetch.
    fetch(input: string | URL, init?: RequestInit): Promise<Response>;
    cache: Cache;
    /**
     * The values the user saved for the manifest's settings, by key, typed by each setting's type.
     * An unset integer is undefined, other unset ones are empty strings or false.
     */
    settings: Record<string, ExtensionSettingValue | undefined>;
}

export interface SourceExtension {
    type: 'source';
    id: string;
    name: string;
    supportedTypes: SourceType[];
    search(query: SearchQuery, context: ExtensionContext): Promise<Result[]>;
}

export interface SuggestionQuery {
    text: string;
    locale: SearchLocale;
    safeSearch: boolean;
    signal?: AbortSignal;
}

// Completes a partial query as the user types it.
export interface SuggestionExtension {
    type: 'suggestion';
    id: string;
    name: string;
    suggest(
        query: SuggestionQuery,
        context: ExtensionContext,
    ): Promise<string[]>;
}

// What a dashboard widget renders with. It never gets the search, so it can't see what anyone searches.
export interface DashboardWidgetRequest {
    locale: SearchLocale;
    signal?: AbortSignal;
}

/**
 * A dashboard widget: a piece of a page that stands on its own, such as a clock or a feed. The config
 * places it in a dashboard's column, or in a search page's header or home. The HTML is sanitized
 * before it's shown, and an empty string shows nothing.
 */
export interface DashboardWidgetExtension {
    type: 'dashboard-widget';
    id: string;
    name: string;
    /**
     * The widget's HTML, shown with the page. With stream set, it's the shell the stream fills in:
     * it must return quickly, so slow work belongs in stream. Left out, a streaming widget gets
     * a spinner until the first piece arrives. For the same spinner in your own shell, put
     * `<p class="ui-loading">Loading…</p>` in the stream target. It hides if the stream fails.
     */
    render?(
        request: DashboardWidgetRequest,
        context: ExtensionContext,
    ): Promise<string>;
    /**
     * HTML pieces that fill the shell's `[data-stream-target]` element once the page has loaded,
     * appended in order. The widget's `.widget` element gets `data-widget-stream-state` set to `streaming`,
     * `done` or `failed`, for showing and hiding parts with CSS. Runs only when render
     * returns HTML, and gets longer than render to finish.
     */
    stream?(
        request: DashboardWidgetRequest,
        context: ExtensionContext,
    ): AsyncIterable<string>;
}

/**
 * A search widget: answers a search next to its results, such as a calculation or a definition.
 * The config places it above, beside or below a search page's results. It returns an empty string
 * for a search that isn't for it, which shows nothing. Its HTML is sanitized before it's shown.
 */
export interface SearchWidgetExtension {
    type: 'search-widget';
    id: string;
    name: string;
    // The search types it shows on, only 'web' by default.
    searchTypes?: SourceType[];
    // Like a dashboard widget's render, for the search.
    render?(query: SearchQuery, context: ExtensionContext): Promise<string>;
    // Like a dashboard widget's stream, for the search.
    stream?(
        query: SearchQuery,
        context: ExtensionContext,
    ): AsyncIterable<string>;
}

// Gives web results that sources found a richer look, e.g. a card for a GitHub repository.
export interface EnricherExtension {
    type: 'enricher';
    id: string;
    name: string;
    // Only results on these hosts are passed to enrich. A leading www. is ignored.
    hosts: string[];
    // HTML for the whole result, sanitized like widget HTML, or an empty string to leave it as is.
    enrich(
        result: WebResult,
        query: SearchQuery,
        context: ExtensionContext,
    ): Promise<string>;
}

export interface CommandQuery {
    // What follows the command, e.g. "foo bar" for "!dummy foo bar". Empty when nothing does.
    text: string;
    locale: SearchLocale;
    safeSearch: boolean;
    signal?: AbortSignal;
}

/**
 * Runs when the search box holds its command, e.g. "!dummy". Its HTML, sanitized like
 * widget HTML, replaces the results entirely.
 */
export interface CommandExtension {
    type: 'command';
    id: string;
    // Typed after the prefix, without it, e.g. "dummy". Shown with the prefix wherever the command is named.
    command: string;
    // What to type, shown when autocompleting it, e.g. "dummy arg1 arg2".
    signature: string;
    // A few words on what it does, shown by the help command, e.g. "Say hello".
    description?: string;
    execute(query: CommandQuery, context: ExtensionContext): Promise<string>;
}

/**
 * Default export of a folder's client/index.ts or client/index.js, called in the browser with each
 * rendered widget's or search widget's element. It runs in a sandboxed frame that holds only that
 * widget, with no origin of its own: it can't reach the page, other widgets, cookies, or anything
 * of the app's beyond its public files. Its links open in the page. The frame follows the widget's height, but
 * nothing drawn past the widget's edges, such as a tooltip, shows.
 * It may import other files in client/ by relative path ending in .js, e.g. './parser.js'.
 * A client/style.css, if there is one, is linked wherever the folder's widgets render: inside the
 * frame for a widget with browser code, otherwise on the page, where it applies to the whole page.
 * So scope its rules under the widget's own class names, and take colours from the tokens, so
 * they follow the theme.
 */
export type WidgetClient = (element: HTMLElement) => void;

/**
 * The default export of a folder's index.ts. A folder holds exactly one, so it's turned on and
 * configured as a whole under its "<repo>/<folder>" key.
 */
export type Extension =
    | SourceExtension
    | SuggestionExtension
    | DashboardWidgetExtension
    | SearchWidgetExtension
    | EnricherExtension
    | CommandExtension;

export type ExtensionSettingType =
    'string' | 'integer' | 'boolean' | 'select' | 'array';

// The types an 'array' setting's items can have. An 'object' item has the setting's fields.
export type ExtensionSettingItemType = 'string' | 'integer' | 'object';

// The types a field of an 'object' item can have.
export type ExtensionSettingFieldType =
    'string' | 'integer' | 'boolean' | 'select';

// An 'object' item by field key. A field the user left out is missing.
export type ExtensionSettingObject = Record<string, string | number | boolean>;

export type ExtensionSettingValue =
    string | number | boolean | string[] | number[] | ExtensionSettingObject[];

export interface ExtensionSettingOption {
    value: string;
    label: string;
}

// A field of each 'object' item of an 'array' setting, e.g. the "url" of each app.
export interface ExtensionSettingField {
    // snake_case, like the setting's own key.
    key: string;
    // 'string' by default.
    type?: ExtensionSettingFieldType;
    label?: string;
    description?: string;
    // The choices of a 'select' field, which needs at least one.
    options?: ExtensionSettingOption[];
}

// A value the user sets under the folder's settings in the config.
export interface ExtensionSettingDefinition {
    // snake_case, e.g. "api_key", like every other key in the config.
    key: string;
    // 'string' by default.
    type?: ExtensionSettingType;
    // Shown in the form instead of the key.
    label?: string;
    // Shown under the label.
    description?: string;
    // The choices of a 'select' setting, which needs at least one.
    options?: ExtensionSettingOption[];
    // The type of each item of an 'array' setting, 'string' by default. The user adds and removes items.
    itemType?: ExtensionSettingItemType;
    // The fields of each item of an 'array' of 'object' items, which needs at least one.
    fields?: ExtensionSettingField[];
    /**
     * Used while the user leaves the setting empty, and offered by its reset button. Its type
     * matches the setting's: a string, an integer, a boolean, one of the options'
     * values, or for an 'array' an array of its item type. An array the user emptied stays empty.
     */
    default?: ExtensionSettingValue;
}

// What a folder may do, shown to the user. Anything not declared is refused.
export interface ExtensionPermissions {
    // Hosts context.fetch may reach, e.g. "api.github.com" or "*.wikipedia.org" for its subdomains.
    hosts?: string[];
    /**
     * Settings that hold URLs the user picks, e.g. of a self-hosted instance or of feeds.
     * context.fetch may reach the host of each saved URL. An entry is a string or array of strings
     * setting's key, or "<key>.<field>" for a string field of an array's object items, e.g.
     * "apps.url". Each value there has to be an http(s) URL. Private addresses stay blocked.
     */
    settingHosts?: string[];
}

export interface ExtensionManifest {
    name: string;
    /**
     * 'theme' for a folder that only restyles the app: its client/style.css is linked after the
     * app's own CSS on every page, so it can override the tokens on :root or any rule. It has no
     * index.ts. Picked with the global theme setting, as "<repo>/<folder>". Any folder's
     * fonts/*.woff2 files are served next to client/, so its CSS loads them as ../fonts/<name>.
     */
    type?: 'theme';
    settings?: ExtensionSettingDefinition[];
    permissions?: ExtensionPermissions;
}
