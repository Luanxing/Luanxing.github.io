import { writeFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';

const start = '2026-12-14T00:00:00+09:00';
const japan = new Intl.DateTimeFormat('sv-SE', {timeZone: 'Asia/Tokyo'});

export async function collect(user, key, request = fetch) {
  if (!user || !key) throw Error('Configure TRAKT_USERNAME and TRAKT_CLIENT_ID');
  async function pages(kind) {
    const rows = [];
    for (let page = 1; page <= 500; page++) {
      const url = new URL('https://api.trakt.tv/users/' + encodeURIComponent(user) + '/' + kind + '/movies');
      url.search = new URLSearchParams({page: String(page), limit: '100', ...(kind === 'history' ? {start_at: new Date(start).toISOString(), extended: 'full'} : {})});
      const response = await request(url, {
        headers: {'trakt-api-key': key, 'trakt-api-version': '2', 'Content-Type': 'application/json'},
        signal: AbortSignal.timeout(30000), redirect: 'error'
      });
      if (!response.ok) throw Error('Trakt ' + kind + ' HTTP ' + response.status);
      const batch = await response.json();
      if (!Array.isArray(batch)) throw Error('Invalid Trakt response');
      rows.push(...batch);
      const count = response.headers.get('x-pagination-page-count');
      if (!batch.length || (count ? page >= Number(count) : batch.length < 100)) return rows;
    }
    throw Error('Unexpected pagination');
  }
  const ratings = new Map();
  for (const {movie, rating} of await pages('ratings')) {
    const id = movie?.ids?.trakt;
    if (Number.isSafeInteger(id) && Number.isInteger(rating) && rating >= 1 && rating <= 10) ratings.set(id, rating);
  }
  const films = new Map();
  for (const {movie, watched_at} of await pages('history')) {
    const id = movie?.ids?.trakt;
    const time = Date.parse(watched_at);
    if (!ratings.has(id) || !(time >= Date.parse(start)) || !movie.title) continue;
    const date = japan.format(time);
    const slug = movie.ids.slug;
    if (!/^[a-z0-9-]+$/i.test(slug || '')) continue;
    if (films.has(id) && films.get(id).date >= date) continue;
    const image = movie.images?.poster?.[0] || '';
    const poster = /^(https:\/\/)?([a-z0-9-]+\.)*(trakt\.tv|trakt\.com|trakt\.us|tmdb\.org)\//i.test(image)
      ? image.replace(/^(https:\/\/)?/, 'https://') : '';
    films.set(id, {date, title: movie.title, slug, poster, score: ratings.get(id),
      minutes: Number.isInteger(movie.runtime) && movie.runtime > 0 ? movie.runtime : 0});
  }
  return [...films.values()].sort((a,b) => b.date.localeCompare(a.date));
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const films = await collect(process.env.TRAKT_USERNAME, process.env.TRAKT_CLIENT_ID);
  await writeFile(new URL('../src/rated-films.json', import.meta.url), JSON.stringify(films));
  console.log('Rated movies:', films.length);
}
