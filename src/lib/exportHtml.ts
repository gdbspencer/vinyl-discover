import { Recommendation } from './types';

function escapeHtml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;');
}

export function generateResultsHtml(
  results: Recommendation[],
  heartedIds: Set<number>,
  seeds: number[],
  round: number,
  stats: { collectors: number; tasteTwinThreshold?: number }
): string {
  const dateStr = new Date().toLocaleDateString('en-GB', {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  });

  const cards = results
    .map((r) => {
      const title = escapeHtml(r.title || `Release ${r.releaseId}`);
      const artist = escapeHtml(r.artist || 'Unknown Artist');
      const heart = heartedIds.has(r.releaseId) ? '<span class="heart">&#9829;</span>' : '';
      const badges: string[] = [];
      if ((r.bestCollectorOverlap ?? 0) >= 5) badges.push('<span class="badge-twin">Taste twin pick</span>');
      else if ((r.bestCollectorOverlap ?? 0) >= 3) badges.push('<span class="badge-match">Strong match</span>');
      if ((r.globalOwners ?? Infinity) <= 50) badges.push('<span class="badge-rare">Rare find</span>');
      const tags = (r.genres || []).map((g) => `<span class="tag">${escapeHtml(g)}</span>`).join('');

      return `<div class="card">
      <a href="https://www.discogs.com/release/${r.releaseId}" target="_blank" rel="noopener">
        ${r.thumbUrl ? `<img src="${escapeHtml(r.thumbUrl)}" alt="${title}" loading="lazy">` : ''}
        <div class="card-body">
          <div class="title">${heart}${title}</div>
          <div class="artist">${artist}</div>
          <div class="year">${r.year || ''}</div>
          <div class="tags">${badges.join('')}${tags}</div>
          <div class="meta">${r.globalOwners ?? 0} owners on Discogs</div>
        </div>
      </a>
    </div>`;
    })
    .join('\n    ');

  const seedLinks = seeds
    .map((id) => `<a href="https://www.discogs.com/release/${id}" target="_blank" rel="noopener">${id}</a>`)
    .join(', ');

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>Vinyl Discover — Recommendations</title>
  <style>
    * { box-sizing: border-box; margin: 0; padding: 0; }
    body { background: #09090b; color: #fafafa; font-family: system-ui, sans-serif; padding: 2rem; }
    .header { max-width: 1200px; margin: 0 auto 2rem; }
    .header h1 { font-size: 1.5rem; font-weight: 600; margin-bottom: 0.5rem; }
    .header p { color: #a1a1aa; font-size: 0.875rem; }
    .grid { max-width: 1200px; margin: 0 auto; display: grid; grid-template-columns: repeat(auto-fill, minmax(250px, 1fr)); gap: 1rem; }
    .card { background: #18181b; border: 1px solid #27272a; border-radius: 0.5rem; overflow: hidden; }
    .card:hover { border-color: #3f3f46; }
    .card a { text-decoration: none; color: inherit; }
    .card img { width: 100%; aspect-ratio: 1; object-fit: cover; }
    .card-body { padding: 0.75rem; }
    .title { font-weight: 600; font-size: 0.875rem; margin-bottom: 0.25rem; }
    .artist { color: #a1a1aa; font-size: 0.8rem; }
    .year { color: #71717a; font-size: 0.8rem; }
    .tags { display: flex; flex-wrap: wrap; gap: 0.25rem; margin-top: 0.5rem; }
    .tag { background: #27272a; color: #d4d4d8; padding: 0.125rem 0.5rem; border-radius: 9999px; font-size: 0.7rem; }
    .badge-rare { background: #451a03; color: #fbbf24; padding: 0.125rem 0.5rem; border-radius: 9999px; font-size: 0.7rem; }
    .badge-twin { background: #2e1065; color: #a78bfa; padding: 0.125rem 0.5rem; border-radius: 9999px; font-size: 0.7rem; }
    .badge-match { background: #022c22; color: #34d399; padding: 0.125rem 0.5rem; border-radius: 9999px; font-size: 0.7rem; }
    .heart { color: #ef4444; margin-right: 0.25rem; }
    .meta { color: #71717a; font-size: 0.7rem; margin-top: 0.5rem; }
    .seeds { color: #71717a; font-size: 0.75rem; margin-top: 1rem; }
    .seeds a { color: #a78bfa; }
  </style>
</head>
<body>
  <div class="header">
    <h1>Vinyl Discover — Your Recommendations</h1>
    <p>Generated on ${dateStr} · ${results.length} recommendations from ${stats.collectors} collectors · Round ${round}</p>
    <div class="seeds">
      <p>Seeds: ${seedLinks}</p>
    </div>
  </div>
  <div class="grid">
    ${cards}
  </div>
</body>
</html>`;
}
