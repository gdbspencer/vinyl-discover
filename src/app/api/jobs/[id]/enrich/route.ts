import { NextRequest, NextResponse } from 'next/server';
import { getJob, saveJob } from '@/lib/redis';
import { DiscogsClient } from '@/lib/discogs';

export const maxDuration = 300;

export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;
  const job = await getJob(id);

  if (!job) {
    return NextResponse.json(
      { error: 'Job expired or not found.' },
      { status: 404 },
    );
  }

  const body = await req.json().catch(() => ({}));
  const startIndex = Math.max(0, parseInt(body.startIndex) || 0);
  const batchSize = Math.min(Math.max(1, parseInt(body.batchSize) || 10), 50);

  const discogs = new DiscogsClient();
  const startTime = Date.now();
  const TIME_LIMIT = 50_000;

  const batch = job.results.slice(startIndex, startIndex + batchSize);
  const enriched = [];

  for (const rec of batch) {
    if (Date.now() - startTime > TIME_LIMIT) break;
    if (rec.title) {
      enriched.push(rec);
      continue; // Already enriched (from scoring phase or previous enrich call)
    }

    try {
      const metadata = await discogs.getReleaseMetadata(rec.releaseId);
      if (metadata) {
        rec.title = metadata.title;
        rec.artist = metadata.artists.map((a) => a.name).join(', ');
        rec.year = metadata.year;
        rec.genres = metadata.genres;
        rec.styles = metadata.styles;
        rec.thumbUrl = metadata.thumb;
        rec.discogsUrl = `https://www.discogs.com/release/${rec.releaseId}`;
        if (metadata.communityHave != null && !rec.globalOwners) {
          rec.globalOwners = metadata.communityHave;
        }
      }
    } catch (err) {
      console.warn(`[Enrich] Failed to enrich release ${rec.releaseId}:`, err instanceof Error ? err.message : err);
    }
    enriched.push(rec);
  }

  await saveJob(job);

  return NextResponse.json({
    results: job.results,
    enrichedCount: job.results.filter((r) => r.title).length,
    totalResults: job.results.length,
  });
}
