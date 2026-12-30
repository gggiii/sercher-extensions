/**
 * Reads the JSON listing of a subreddit's posts, as www.reddit.com/r/<name>/<sort>.json serves it.
 */

const REDDIT_ORIGIN = 'https://www.reddit.com';

export interface SubredditPost {
    title: string;
    // The post's comments page on Reddit.
    url: string;
    // ISO 8601. Empty when the listing has no date.
    publishedAt: string;
    score: number;
    commentCount: number;
    // Empty for a text post, an NSFW post or one Reddit has no thumbnail for.
    thumbnailUrl: string;
}

export interface SubredditListing {
    // As Reddit spells it, e.g. "r/selfhosted". Empty when the listing has no posts to read it from.
    subredditName: string;
    posts: SubredditPost[];
}

// The parts of a post's data the widget reads. Reddit sends many more.
interface RawPostData {
    title?: unknown;
    permalink?: unknown;
    subreddit_name_prefixed?: unknown;
    created_utc?: unknown;
    score?: unknown;
    num_comments?: unknown;
    thumbnail?: unknown;
    over_18?: unknown;
    stickied?: unknown;
}

interface RawChild {
    kind?: unknown;
    data?: RawPostData;
}

/**
 * The listing's posts, without pinned ones. Throws for a response that isn't a listing.
 */
export function parseSubredditListing(json: unknown): SubredditListing {
    const children = readChildren(json);
    // A missing subreddit's listing can be one of matching subreddits, kind t5, rather than of posts.
    const postData = children
        .filter((child) => child.kind === 't3' && child.data)
        .map((child) => child.data as RawPostData);
    const posts = postData
        .filter((data) => data.stickied !== true)
        .map(readPost)
        .filter((post) => post.title && post.url);

    return {
        subredditName: readString(postData[0]?.subreddit_name_prefixed),
        posts,
    };
}

function readChildren(json: unknown): RawChild[] {
    const listing = json as {
        kind?: unknown;
        data?: { children?: unknown };
    } | null;
    const children = listing?.data?.children;

    if (listing?.kind !== 'Listing' || !Array.isArray(children)) {
        throw new Error('Reddit sent something other than a list of posts');
    }

    return children as RawChild[];
}

function readPost(data: RawPostData): SubredditPost {
    const permalink = readString(data.permalink);

    return {
        title: readString(data.title),
        url: permalink ? REDDIT_ORIGIN + permalink : '',
        publishedAt: readPublishedAt(data.created_utc),
        score: readNumber(data.score),
        commentCount: readNumber(data.num_comments),
        thumbnailUrl: readThumbnailUrl(data),
    };
}

function readPublishedAt(createdUtc: unknown): string {
    if (typeof createdUtc !== 'number') return '';

    return new Date(createdUtc * 1000).toISOString();
}

/**
 * Only a real picture: Reddit puts words like "self", "default" or "nsfw" in its place for posts without one.
 */
function readThumbnailUrl(data: RawPostData): string {
    const thumbnail = readString(data.thumbnail);

    if (data.over_18 === true) return '';
    if (!thumbnail.startsWith('https://')) return '';

    return thumbnail;
}

function readString(value: unknown): string {
    return typeof value === 'string' ? value.trim() : '';
}

function readNumber(value: unknown): number {
    return typeof value === 'number' && Number.isFinite(value) ? value : 0;
}
