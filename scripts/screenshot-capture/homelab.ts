/**
 * Answers for the self-hosted services and the AI provider the widgets ask, with sample data.
 *
 * - Loaded into sercher itself with node --import, where it takes over fetch for homelab.example.com.
 * - Reddit gets sample posts too, as it blocks many networks and its posts are other people's.
 * - Every other request goes out as usual, so widgets on public services show live data.
 */

type Reply = (path: string) => Response | Promise<Response>;

const HOMELAB_HOST = 'homelab.example.com';
const REDDIT_HOST = 'www.reddit.com';
const REDDIT_API_HOST = 'oauth.reddit.com';
const COMMONS_FILE_URL = 'https://commons.wikimedia.org/wiki/Special:FilePath';
const POSTER_WIDTH = '500';
const MINUTE_MS = 60 * 1000;
const DAY_MS = 24 * 60 * MINUTE_MS;
const HOUR_SECONDS = 60 * 60;
const DAY_SECONDS = 24 * HOUR_SECONDS;
const GIGABYTE = 1024 ** 3;

// By the first part of the path, e.g. "beszel" for https://homelab.example.com/beszel/api/…
const REPLIES_BY_SERVICE: Record<string, Reply> = {
    adguard: replyAsAdGuardHome,
    ai: replyAsAiProvider,
    beszel: replyAsBeszel,
    calendars: replyWithCalendar,
    immich: () => Response.json(IMMICH_STATISTICS),
    jellyfin: replyAsJellyfin,
    kuma: replyAsUptimeKuma,
};

const BESZEL_SYSTEMS = [
    beszelSystem('nas', '10.0.0.2', {
        cpu: 12.4,
        mp: 48.6,
        dp: 71.2,
        u: 38 * DAY_SECONDS,
        dt: 42,
        v: '0.12.0',
    }),
    beszelSystem('proxmox', '10.0.0.3', {
        cpu: 34.1,
        mp: 76.3,
        dp: 38.9,
        u: 112 * DAY_SECONDS,
        dt: 51,
        v: '0.12.0',
    }),
    beszelSystem('raspberry-pi', '10.0.0.4', {
        cpu: 5.2,
        mp: 31.8,
        dp: 22.4,
        u: 9 * DAY_SECONDS,
        dt: 47,
        v: '0.12.0',
    }),
    beszelSystem('vps', '10.0.0.5', {
        cpu: 61.7,
        mp: 83.5,
        dp: 92.1,
        u: 203 * DAY_SECONDS,
        v: '0.12.0',
    }),
];

const ADGUARD_HOURLY_QUERIES = [
    410, 280, 190, 160, 150, 240, 620, 980, 1120, 1040, 960, 1010, 1180, 1090,
    980, 1060, 1240, 1480, 1720, 1890, 1810, 1530, 1080, 690,
];
const ADGUARD_HOURLY_BLOCKED = ADGUARD_HOURLY_QUERIES.map((queries, hour) =>
    Math.round(queries * (0.14 + (hour % 5) * 0.02)),
);

const IMMICH_STATISTICS = {
    photos: 48_213,
    videos: 3_127,
    usage: 612 * GIGABYTE,
    usagePhotos: 221 * GIGABYTE,
    usageVideos: 391 * GIGABYTE,
    usageByUser: [
        {
            userName: 'Alex',
            photos: 31_870,
            videos: 2_104,
            usage: 402 * GIGABYTE,
        },
        {
            userName: 'Sam',
            photos: 16_343,
            videos: 1_023,
            usage: 210 * GIGABYTE,
        },
    ],
};

// Films with freely licensed or public domain posters, credited in THIRD_PARTY_NOTICES.md.
const JELLYFIN_FILMS = [
    {
        title: 'Spring',
        year: 2019,
        poster: 'Spring2019PillarPosterBlender.jpg',
    },
    { title: 'Sintel', year: 2010, poster: 'Sintel poster.jpg' },
    { title: 'The Kid', year: 1921, poster: 'The Kid (1921) poster.jpg' },
    {
        title: 'Big Buck Bunny',
        year: 2008,
        poster: 'Big buck bunny poster big.jpg',
    },
    { title: 'Tears of Steel', year: 2012, poster: 'Tos-poster.png' },
    { title: 'Safety Last!', year: 1923, poster: 'Safetylast-1.jpg' },
];

const KUMA_MONITOR_GROUPS = [
    {
        name: 'Services',
        monitorList: [
            { id: 1, name: 'Jellyfin', type: 'http' },
            { id: 2, name: 'Nextcloud', type: 'http' },
            { id: 3, name: 'Immich', type: 'docker' },
        ],
    },
    {
        name: 'Network',
        monitorList: [
            { id: 4, name: 'Router', type: 'ping' },
            { id: 5, name: 'AdGuard Home', type: 'dns' },
        ],
    },
];
const KUMA_HEARTBEAT_COUNT = 100;
const KUMA_UP = 1;
const KUMA_DOWN = 0;
const KUMA_NEXTCLOUD_ID = 2;

// The check the widget passes for its token: a form, and the seed of its solution in a script.
const REDDIT_CHECK_PAGE =
    '<script>solve("abc123")</script><form action="/"><input name="solution"></form>';
const REDDIT_POSTS_BY_SUBREDDIT: Record<
    string,
    ReturnType<typeof redditPost>[]
> = {
    selfhosted: [
        redditPost(
            'selfhosted',
            'What did you stop self-hosting this year, and why?',
            5,
            1243,
            418,
        ),
        redditPost(
            'selfhosted',
            'A beginner’s guide to reverse proxies',
            9,
            862,
            97,
        ),
        redditPost(
            'selfhosted',
            'I finally moved my photos off the cloud',
            14,
            640,
            153,
        ),
    ],
    homelab: [
        redditPost(
            'homelab',
            'My first rack: quiet, tiny and under 40 watts',
            3,
            2107,
            236,
        ),
        redditPost('homelab', 'Is 10 gigabit worth it at home?', 11, 394, 201),
    ],
};

const CALENDAR_EVENTS_BY_PATH: Record<string, string[][]> = {
    '/home.ics': [
        [
            'SUMMARY:Dentist',
            `DTSTART:${icalTimeInDays(1, 9)}`,
            `DTEND:${icalTimeInDays(1, 10)}`,
        ],
        [
            'SUMMARY:Dinner with Sam',
            'LOCATION:Old Town',
            `DTSTART:${icalTimeInDays(3, 18)}`,
            `DTEND:${icalTimeInDays(3, 21)}`,
        ],
    ],
    '/work.ics': [
        [
            'SUMMARY:Team planning',
            'LOCATION:Room 4',
            `DTSTART:${icalTimeInDays(2, 13)}`,
            `DTEND:${icalTimeInDays(2, 14)}`,
        ],
        [
            'SUMMARY:Release day',
            `DTSTART;VALUE=DATE:${icalTimeInDays(6, 0).slice(0, 8)}`,
        ],
    ],
};

const AI_ANSWER_PIECES = [
    '<p>Saturn’s rings are made of <strong>billions of pieces of ice and rock</strong>, ',
    'from grains of dust to chunks as big as a house.</p>',
    '<ul><li><strong>Where they came from:</strong> most likely a moon or comet that was torn apart by Saturn’s gravity.</li>',
    '<li><strong>How old they are:</strong> still debated, from about 100 million years to as old as Saturn itself.</li>',
    '<li><strong>How long they’ll last:</strong> they slowly rain down onto the planet, and could be gone in 300 million years.</li></ul>',
];

const fetchFromInternet = globalThis.fetch;

globalThis.fetch = (input, init) => {
    const url = new URL(input instanceof Request ? input.url : String(input));

    if (url.hostname === REDDIT_HOST)
        return Promise.resolve(replyAsRedditCheck());
    if (url.hostname === REDDIT_API_HOST)
        return Promise.resolve(replyAsRedditApi(url.pathname));
    if (url.hostname !== HOMELAB_HOST) return fetchFromInternet(input, init);

    const [, service] = url.pathname.split('/');
    const reply = REPLIES_BY_SERVICE[service] ?? replyNotFound;

    return Promise.resolve(reply(url.pathname.slice(service.length + 1)));
};

function replyNotFound(): Response {
    return new Response('', { status: 404 });
}

function replyAsBeszel(path: string): Response {
    if (path.endsWith('/auth-with-password'))
        return Response.json({ token: 'sample-token' });

    return Response.json({ items: BESZEL_SYSTEMS });
}

function beszelSystem(
    name: string,
    host: string,
    info: Record<string, number | string>,
) {
    return {
        id: name,
        name,
        host,
        status: 'up',
        updated: new Date().toISOString(),
        info,
    };
}

function replyAsAdGuardHome(path: string): Response {
    if (path === '/control/status')
        return Response.json({ protection_enabled: true });

    return Response.json({
        time_units: 'hours',
        num_dns_queries: sum(ADGUARD_HOURLY_QUERIES),
        num_blocked_filtering: sum(ADGUARD_HOURLY_BLOCKED),
        avg_processing_time: 0.018,
        top_blocked_domains: [
            { 'telemetry.example.com': 1204 },
            { 'ads.example.net': 873 },
            { 'tracker.example.org': 512 },
            { 'metrics.example.com': 347 },
            { 'pixel.example.net': 196 },
        ],
        dns_queries: ADGUARD_HOURLY_QUERIES,
        blocked_filtering: ADGUARD_HOURLY_BLOCKED,
    });
}

function sum(counts: number[]): number {
    return counts.reduce((total, count) => total + count, 0);
}

function replyAsJellyfin(path: string): Response | Promise<Response> {
    const [, filmIndex] = /^\/Items\/(\d+)\/Images\//.exec(path) ?? [];

    if (filmIndex) return fetchPoster(JELLYFIN_FILMS[Number(filmIndex)].poster);
    if (path === '/Users') return Response.json([{ Id: 'alex', Name: 'alex' }]);

    return Response.json(JELLYFIN_FILMS.map(toJellyfinItem));
}

function fetchPoster(fileName: string): Promise<Response> {
    return fetchFromInternet(
        `${COMMONS_FILE_URL}/${encodeURIComponent(fileName)}?width=${POSTER_WIDTH}`,
        {
            headers: { 'User-Agent': 'sercher-extensions-screenshots' },
        },
    );
}

function toJellyfinItem(
    { title, year }: (typeof JELLYFIN_FILMS)[number],
    index: number,
) {
    return {
        Id: String(index),
        Name: title,
        Type: 'Movie',
        ProductionYear: year,
        DateCreated: new Date(Date.now() - (index + 1) * DAY_MS).toISOString(),
        ImageTags: { Primary: 'poster' },
    };
}

function replyAsUptimeKuma(path: string): Response {
    if (!path.includes('/heartbeat/')) {
        return Response.json({
            config: { title: 'Home lab' },
            publicGroupList: KUMA_MONITOR_GROUPS,
        });
    }

    const monitorIds = KUMA_MONITOR_GROUPS.flatMap((group) =>
        group.monitorList.map((monitor) => monitor.id),
    );

    return Response.json({
        heartbeatList: Object.fromEntries(
            monitorIds.map((id) => [id, kumaHeartbeats(id)]),
        ),
        uptimeList: Object.fromEntries(
            monitorIds.map((id) => [
                `${id}_24`,
                id === KUMA_NEXTCLOUD_ID ? 0.984 : 1,
            ]),
        ),
    });
}

// One heartbeat a minute, oldest first. Nextcloud has a short outage.
function kumaHeartbeats(monitorId: number) {
    return Array.from({ length: KUMA_HEARTBEAT_COUNT }, (_, index) => {
        const minutesAgo = KUMA_HEARTBEAT_COUNT - 1 - index;
        const isDown =
            monitorId === KUMA_NEXTCLOUD_ID &&
            minutesAgo > 24 &&
            minutesAgo < 29;

        return {
            status: isDown ? KUMA_DOWN : KUMA_UP,
            time: new Date(Date.now() - minutesAgo * MINUTE_MS)
                .toISOString()
                .replace('T', ' ')
                .replace('Z', ''),
            ping: isDown ? null : 24,
            msg: '',
        };
    });
}

function replyWithCalendar(path: string): Response {
    const events = (CALENDAR_EVENTS_BY_PATH[path] ?? []).flatMap(
        (eventLines, index) => [
            'BEGIN:VEVENT',
            `UID:${index}`,
            ...eventLines,
            'END:VEVENT',
        ],
    );

    return new Response(
        ['BEGIN:VCALENDAR', 'VERSION:2.0', ...events, 'END:VCALENDAR'].join(
            '\r\n',
        ),
        {
            headers: { 'Content-Type': 'text/calendar' },
        },
    );
}

// "20261218T090000Z" for 9:00 UTC, that many days from now.
function icalTimeInDays(days: number, hour: number): string {
    const date = new Date(Date.now() + days * DAY_MS);

    date.setUTCHours(hour, 0, 0, 0);

    return date.toISOString().replace(/[-:]|\.\d+/g, '');
}

function replyAsAiProvider(): Response {
    const chunks = AI_ANSWER_PIECES.map(
        (content) =>
            `data: ${JSON.stringify({ choices: [{ delta: { content } }] })}\n\n`,
    );

    return new Response([...chunks, 'data: [DONE]\n\n'].join(''), {
        headers: { 'Content-Type': 'text/event-stream' },
    });
}

function replyAsRedditCheck(): Response {
    return new Response(REDDIT_CHECK_PAGE, {
        headers: { 'Set-Cookie': 'token_v2=sample-token' },
    });
}

// Paths are like "/r/homelab/hot.json".
function replyAsRedditApi(path: string): Response {
    const [, , subreddit] = path.split('/');
    const posts = REDDIT_POSTS_BY_SUBREDDIT[subreddit] ?? [];

    return Response.json({
        kind: 'Listing',
        data: { children: posts.map((data) => ({ kind: 't3', data })) },
    });
}

function redditPost(
    subreddit: string,
    title: string,
    hoursAgo: number,
    score: number,
    commentCount: number,
) {
    return {
        title,
        permalink: `/r/${subreddit}/`,
        subreddit_name_prefixed: `r/${subreddit}`,
        created_utc: Date.now() / 1000 - hoursAgo * HOUR_SECONDS,
        score,
        num_comments: commentCount,
        thumbnail: 'self',
        stickied: false,
        over_18: false,
    };
}
