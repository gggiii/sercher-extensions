/**
 * What to capture for each extension. Themes aren't listed: each one gets the same search page.
 */

export interface Shot {
    // The page as sercher's config takes it.
    page: Record<string, unknown>;
    // What to search for. A page without one is a dashboard.
    query?: string;
    // The part of the page to keep.
    selector: string;
    // The browser window's width, which the widget fills up to the page's own maximum.
    windowWidth: number;
}

const WIDGET_SELECTOR = '.widget';
const RICH_RESULT_SELECTOR = '.result-rich';
const SAMPLE_SOURCE = 'samples/sample-source';
const HOMELAB_URL = 'https://homelab.example.com';
const NARROW_WINDOW_WIDTH = 400;
const MEDIUM_WINDOW_WIDTH = 640;
const WIDE_WINDOW_WIDTH = 960;
// Wide enough for the sidebar to sit beside the results.
const SEARCH_WINDOW_WIDTH = 1200;

export const THEME_SHOT: Shot = {
    page: searchPage([
        { 'sercher/wikipedia-search-widget': { slot: 'sidebar' } },
    ]),
    query: 'saturn',
    selector: 'body',
    windowWidth: SEARCH_WINDOW_WIDTH,
};

export const SHOTS: Record<string, Shot> = {
    // Search widgets
    'ai-overview-search-widget': searchWidget(
        'ai-overview-search-widget',
        'why does saturn have rings',
        {
            base_url: `${HOMELAB_URL}/ai`,
        },
    ),
    'dictionary-search-widget': searchWidget(
        'dictionary-search-widget',
        'define serendipity',
    ),
    'math-search-widget': searchWidget('math-search-widget', 'plot sin x'),
    'time-search-widget': searchWidget('time-search-widget', 'time in tokyo'),
    'wikipedia-search-widget': searchWidget(
        'wikipedia-search-widget',
        'saturn',
        { slot: 'sidebar' },
    ),

    // Dashboard widgets
    'beszel-hosts-widget': dashboardWidget(
        'beszel-hosts-widget',
        MEDIUM_WINDOW_WIDTH,
        {
            url: `${HOMELAB_URL}/beszel`,
            email: 'alex@example.com',
            password: 'sample',
        },
    ),
    'calendar-events-widget': dashboardWidget(
        'calendar-events-widget',
        NARROW_WINDOW_WIDTH,
        {
            calendars: [
                { name: 'Home', url: `${HOMELAB_URL}/calendars/home.ics` },
                { name: 'Work', url: `${HOMELAB_URL}/calendars/work.ics` },
            ],
        },
    ),
    'calendar-widget': dashboardWidget('calendar-widget', NARROW_WINDOW_WIDTH),
    'clock-widget': dashboardWidget('clock-widget', NARROW_WINDOW_WIDTH, {
        time_zone: 'Europe/Vienna',
    }),
    'dns-stats-widget': dashboardWidget(
        'dns-stats-widget',
        NARROW_WINDOW_WIDTH,
        { url: `${HOMELAB_URL}/adguard` },
    ),
    'immich-stats-widget': dashboardWidget(
        'immich-stats-widget',
        NARROW_WINDOW_WIDTH,
        {
            url: `${HOMELAB_URL}/immich`,
            api_key: 'sample',
        },
    ),
    'launchpad-widget': dashboardWidget('launchpad-widget', WIDE_WINDOW_WIDTH, {
        apps: [
            {
                title: 'Jellyfin',
                url: 'https://jellyfin.example.com',
                icon: 'jellyfin',
            },
            {
                title: 'Nextcloud',
                url: 'https://nextcloud.example.com',
                icon: 'nextcloud',
            },
            {
                title: 'Immich',
                url: 'https://immich.example.com',
                icon: 'immich',
            },
            {
                title: 'Home Assistant',
                url: 'https://home.example.com',
                icon: 'home-assistant',
            },
            {
                title: 'Audiobookshelf',
                url: 'https://books.example.com',
                icon: 'audiobookshelf',
            },
            {
                title: 'Paperless-ngx',
                url: 'https://paperless.example.com',
                icon: 'paperless-ngx',
            },
            {
                title: 'Proxmox',
                url: 'https://proxmox.example.com',
                icon: 'proxmox',
            },
            {
                title: 'Portainer',
                url: 'https://portainer.example.com',
                icon: 'portainer',
            },
        ],
    }),
    'media-server-widget': dashboardWidget(
        'media-server-widget',
        WIDE_WINDOW_WIDTH,
        {
            mode: 'recently_added',
            url: `${HOMELAB_URL}/jellyfin`,
            api_key: 'sample',
            username: 'alex',
        },
    ),
    'reddit-widget': dashboardWidget('reddit-widget', MEDIUM_WINDOW_WIDTH, {
        subreddits: ['selfhosted', 'homelab'],
    }),
    'releases-widget': dashboardWidget('releases-widget', NARROW_WINDOW_WIDTH, {
        repositories: [
            'immich-app/immich',
            'jellyfin/jellyfin',
            'codeberg:forgejo/forgejo',
            'gitlab:gitlab-org/cli',
        ],
    }),
    // NASA's pictures and videos are in the public domain.
    'rss-feed-widget': dashboardWidget('rss-feed-widget', MEDIUM_WINDOW_WIDTH, {
        feeds: ['https://www.nasa.gov/feeds/iotd-feed/'],
        item_count: 3,
    }),
    'uptime-kuma-widget': dashboardWidget(
        'uptime-kuma-widget',
        MEDIUM_WINDOW_WIDTH,
        {
            status_page: `${HOMELAB_URL}/kuma/status/home`,
        },
    ),
    'weather-widget': dashboardWidget('weather-widget', NARROW_WINDOW_WIDTH, {
        location: 'Vienna',
    }),
    'youtube-widget': dashboardWidget('youtube-widget', WIDE_WINDOW_WIDTH, {
        // NASA Goddard and NASA's Jet Propulsion Laboratory
        channels: ['UCAY-SMFNfynqz1bdoaV8BeQ', 'UCryGec9PdUCLjpJW2mgCuLw'],
    }),

    // Enrichers
    'github-enricher': enricher('github-enricher', 'jellyfin'),
    'npm-enricher': enricher('npm-enricher', 'eta npm'),
};

function dashboardWidget(
    folder: string,
    windowWidth: number,
    settings: Record<string, unknown> = {},
): Shot {
    return {
        page: {
            type: 'dashboard',
            columns: 1,
            widgets: [{ [`sercher/${folder}`]: settings }],
        },
        selector: WIDGET_SELECTOR,
        windowWidth,
    };
}

function searchWidget(
    folder: string,
    query: string,
    settings: Record<string, unknown> = {},
): Shot {
    return {
        page: searchPage([{ [`sercher/${folder}`]: settings }]),
        query,
        selector: WIDGET_SELECTOR,
        windowWidth: SEARCH_WINDOW_WIDTH,
    };
}

function enricher(folder: string, query: string): Shot {
    return {
        page: searchPage([`sercher/${folder}`]),
        query,
        selector: RICH_RESULT_SELECTOR,
        windowWidth: SEARCH_WINDOW_WIDTH,
    };
}

function searchPage(extensions: unknown[]): Record<string, unknown> {
    return {
        type: 'search',
        show_source_badges: false,
        extensions: [SAMPLE_SOURCE, ...extensions],
    };
}
