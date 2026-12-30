/**
 * Fixed web results for the searches in shots.ts, so no search engine is asked.
 */

const RESULTS_BY_QUERY = {
    saturn: [
        {
            url: 'https://science.nasa.gov/saturn/',
            title: 'Saturn - NASA Science',
            description:
                'Saturn is the sixth planet from the Sun and the second largest in our solar system. It is surrounded by beautiful rings.',
        },
        {
            url: 'https://www.esa.int/Science_Exploration/Space_Science/Cassini-Huygens',
            title: 'ESA - Cassini-Huygens',
            description:
                'The mission that spent thirteen years around Saturn, and landed a probe on Titan, its largest moon.',
        },
        {
            url: 'https://en.wikipedia.org/wiki/Rings_of_Saturn',
            title: 'Rings of Saturn - Wikipedia',
            description:
                'Saturn has the most extensive ring system of any planet. The rings are made almost entirely of water ice.',
        },
        {
            url: 'https://www.planetary.org/worlds/saturn',
            title: 'Saturn, the ringed planet - The Planetary Society',
            description:
                'Why we study Saturn, facts about the planet and its moons, and how to see it from Earth.',
        },
    ],
    jellyfin: [
        {
            url: 'https://github.com/jellyfin/jellyfin',
            title: 'jellyfin/jellyfin - GitHub',
            description: 'The Free Software Media System.',
        },
    ],
    'eta npm': [
        {
            url: 'https://www.npmjs.com/package/eta',
            title: 'eta - npm',
            description:
                'Lightweight, fast and powerful embedded JS template engine.',
        },
    ],
};

export default {
    type: 'source',
    id: 'sample',
    name: 'Sample',
    supportedTypes: ['web'],
    search: (query: { text: string }) =>
        Promise.resolve(
            RESULTS_BY_QUERY[query.text as keyof typeof RESULTS_BY_QUERY] ?? [],
        ),
};
