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
      const artist = r.artist ? escapeHtml(r.artist) : '';
      const heart = heartedIds.has(r.releaseId) ? '<span class="heart" title="Favourite">&#9829;</span>' : '';
      const owners = r.globalOwners ? `${r.globalOwners.toLocaleString('en-GB')} owners` : '';
      const details = [r.year ? String(r.year) : '', owners].filter(Boolean).join(' · ');
      const styles = escapeHtml(((r.styles?.length ? r.styles : r.genres) || []).slice(0, 3).join(' · '));
      const badges: string[] = [];
      if ((r.bestCollectorOverlap ?? 0) >= 5) badges.push('<span class="badge badge-twin">Taste twin pick</span>');
      else if ((r.bestCollectorOverlap ?? 0) >= 3) badges.push('<span class="badge badge-match">Strong match</span>');
      if (r.globalOwners != null && r.globalOwners > 0 && r.globalOwners <= 50) {
        badges.push('<span class="badge badge-rare">Rare find</span>');
      }

      return `<a class="card" href="https://www.discogs.com/release/${r.releaseId}" target="_blank" rel="noopener">
      <div class="cover">${r.thumbUrl ? `<img src="${escapeHtml(r.thumbUrl)}" alt="" loading="lazy">` : ''}${heart}</div>
      <div class="artist">${artist || title}</div>
      ${artist ? `<div class="title">${title}</div>` : ''}
      ${details ? `<div class="mono">${details}</div>` : ''}
      ${styles ? `<div class="mono">${styles}</div>` : ''}
      ${badges.length ? `<div class="badges">${badges.join('')}</div>` : ''}
    </a>`;
    })
    .join('\n    ');

  const seedLinks = seeds
    .map((id) => `<a href="https://www.discogs.com/release/${id}" target="_blank" rel="noopener">${id}</a>`)
    .join(', ');

  const summary = [
    `Saved ${dateStr}`,
    stats.collectors > 0 ? `from ${stats.collectors} collectors` : '',
    stats.tasteTwinThreshold != null && stats.tasteTwinThreshold > 1
      ? `taste twins share ${stats.tasteTwinThreshold}+ of your records`
      : '',
    `round ${round}`,
  ]
    .filter(Boolean)
    .join(' · ');

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>Vinyl Discover — ${results.length} records to dig through</title>
  <link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Space+Grotesk:wght@400;500;700&family=JetBrains+Mono:wght@400;500&display=swap">
  <style>
    * { box-sizing: border-box; margin: 0; padding: 0; }
    body { background: #0c0c0b; color: #f1efea; font-family: 'Space Grotesk', system-ui, sans-serif; padding: 40px 24px; }
    a { color: inherit; }
    .mono { font-family: 'JetBrains Mono', ui-monospace, monospace; font-size: 12px; color: #8c8982; }
    header { max-width: 1280px; margin: 0 auto 40px; display: grid; gap: 10px; }
    .brand { font-size: 16px; font-weight: 700; margin-bottom: 16px; }
    h1 { font-size: 40px; line-height: 1.05; letter-spacing: -0.03em; }
    .seeds a { color: #d7ff3a; }
    .grid { max-width: 1280px; margin: 0 auto; display: grid; grid-template-columns: repeat(auto-fill, minmax(168px, 1fr)); gap: 32px 20px; }
    .card { display: flex; flex-direction: column; gap: 4px; min-width: 0; text-decoration: none; }
    .card .mono, .artist, .title { overflow: hidden; white-space: nowrap; text-overflow: ellipsis; }
    .cover { position: relative; aspect-ratio: 1; margin-bottom: 6px; overflow: hidden; border-radius: 6px; background: #161614; }
    .cover img { display: block; width: 100%; height: 100%; object-fit: cover; }
    .heart { position: absolute; top: 8px; right: 8px; padding: 5px 7px; border-radius: 999px; background: rgba(12, 12, 11, 0.72); color: #d7ff3a; font-size: 16px; line-height: 1; }
    .artist { font-size: 15px; font-weight: 700; }
    .card:hover .artist { text-decoration: underline; }
    .title { font-size: 14px; color: #a3a09a; }
    .badges { display: flex; flex-wrap: wrap; gap: 6px; margin-top: 4px; }
    .badge { padding: 2px 7px; border: 1px solid; border-radius: 999px; font-size: 11px; font-weight: 700; }
    .badge-twin { background: #d7ff3a; border-color: #d7ff3a; color: #0c0c0b; }
    .badge-match { border-color: #d7ff3a; color: #d7ff3a; }
    .badge-rare { border-color: #ffb547; color: #ffb547; }
  </style>
</head>
<body>
  <header>
    <div class="brand">Vinyl Discover</div>
    <h1>${results.length} records to dig through</h1>
    <p class="mono">${summary}</p>
    <p class="mono seeds">Seeds: ${seedLinks}</p>
  </header>
  <div class="grid">
    ${cards}
  </div>
</body>
</html>`;
}
