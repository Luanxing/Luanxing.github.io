import { writeFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';

const start = '2026-12-14T00:00:00+09:00';
const japan = new Intl.DateTimeFormat('sv-SE', {timeZone: 'Asia/Tokyo'});

export async function sync(username, key, request = fetch) {
  const name = username?.trim().replace(/^@/, '').toLowerCase();
  if (!name || !key) throw Error('Configure TRAKT_USERNAME and TRAKT_CLIENT_ID');
  // A history request can return HTTP 200 with zero items for an invalid slug.
  const candidate = name.replaceAll('_', '-');
  if (!/^[a-z0-9-]+$/.test(candidate)) throw Error('Invalid Trakt username or slug');
  const response = await request(new URL('https://api.trakt.tv/users/' + candidate), {
    headers: {'trakt-api-key': key, 'trakt-api-version': '2', 'Content-Type': 'application/json'},
    signal: AbortSignal.timeout(30000), redirect: 'error'
  });
  if (!response.ok) throw Error('Trakt profile HTTP ' + response.status);
  const profile = await response.json();
  const slug = profile.ids?.slug;
  if (slug !== candidate || (name !== slug && profile.username?.toLowerCase() !== name))
    throw Error('Trakt profile mismatch');
  if (profile.private) throw Error('Private Trakt profile requires authorization');
  return collect(slug, key, request);
}

export async function collect(user, key, request = fetch) {
  if (!user || !key) throw Error('Configure TRAKT_USERNAME and TRAKT_CLIENT_ID');
  async function pages(kind) {
    const rows = [];
    for (let page = 1; page <= 500; page++) {
      const url = new URL('https://api.trakt.tv/users/' + encodeURIComponent(user) + '/' + kind);
      url.search = new URLSearchParams({page: String(page), limit: '100', ...(kind.startsWith('history/') ? {start_at: new Date(start).toISOString(), extended: 'full'} : {})});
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
  const entries = new Map();
  for (const type of ['movie', 'show']) {
    const ratings = new Map();
    for (const row of await pages('ratings/' + type + 's')) {
      const id = row[type]?.ids?.trakt;
      if (Number.isSafeInteger(id) && Number.isInteger(row.rating) && row.rating >= 1 && row.rating <= 10)
        ratings.set(id, row.rating);
    }
    const series = type === 'show';
    const episodeRatings = new Map();
    if (series) {
      for (const row of await pages('ratings/episodes')) {
        const id = row.episode?.ids?.trakt;
        if (Number.isSafeInteger(id) && Number.isInteger(row.rating) && row.rating >= 1 && row.rating <= 10)
          episodeRatings.set(id, row.rating);
      }
    }
    const history = await pages(series ? 'history/episodes' : 'history/movies');
    for (const row of history) {
      const item = row[type];
      const id = item?.ids?.trakt;
      const time = Date.parse(row.watched_at);
      if (!(time >= Date.parse(start)) || !item.title) continue;
      const slug = item.ids.slug;
      if (!/^[a-z0-9-]+$/i.test(slug || '')) continue;
      const key = type + ':' + id;
      const previous = entries.get(key);
      if (previous && previous.time >= time) continue;
      const image = item.images?.poster?.[0] || '';
      const poster = /^(https:\/\/)?([a-z0-9-]+\.)*(trakt\.tv|trakt\.com|trakt\.us|tmdb\.org)\//i.test(image)
        ? image.replace(/^(https:\/\/)?/, 'https://') : '';
      const entry = {type, time, date:japan.format(time), title:item.title, slug, poster, score:ratings.get(id) ?? null};
      if (series) {
        const {season, number} = row.episode ?? {};
        if (![season, number].every(n => Number.isInteger(n) && n >= 0)) continue;
        const episodeScore = episodeRatings.get(row.episode?.ids?.trakt);
        if (episodeScore !== undefined) {
          entry.score = episodeScore;
          entry.scoreScope = 'episode';
        } else if (entry.score !== null) entry.scoreScope = 'show';
        entry.latest = 'S' + String(season).padStart(2,'0') + 'E' + String(number).padStart(2,'0');
      } else {
        entry.minutes = Number.isInteger(item.runtime) && item.runtime > 0 ? item.runtime : 0;
      }
      entries.set(key, entry);
    }

    // Only top-level reviews of eligible titles. Never include episode discussions or replies.
    let comments;
    try {
      comments = await pages('comments/all/' + type + 's');
    } catch {
      console.warn('Trakt comments unavailable for ' + type);
      continue;
    }
    for (const row of comments) {
      const entry = entries.get(type + ':' + row[type]?.ids?.trakt);
      const note = row.comment;
      if (!entry || row.type !== type || row.episode || row.season || note?.parent_id ||
          note?.private || note?.user?.private || typeof note?.comment !== 'string') continue;
      const created = Date.parse(note.created_at);
      if (!(created >= Date.parse(start)) || created <= (entry.reviewTime ?? 0) || !note.comment.trim()) continue;
      entry.reviewTime = created;
      entry.review = note.comment.trim();
      entry.spoiler = Boolean(note.spoiler);
    }
  }
  return [...entries.values()].sort((a,b) => b.time - a.time)
    .map(({time, reviewTime, ...entry}) => entry);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const films = await sync(process.env.TRAKT_USERNAME, process.env.TRAKT_CLIENT_ID);
  await writeFile(new URL('../src/rated-films.json', import.meta.url), JSON.stringify(films));
  console.log('Watched titles:', films.length);
  console.log('Synced titles:', films.map(({title, latest, score, scoreScope}) => ({title, latest, score, scoreScope})));
}
