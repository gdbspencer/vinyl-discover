import { NextRequest, NextResponse } from 'next/server';
import { getJob, saveJob } from '@/lib/redis';
import { DiscogsClient } from '@/lib/discogs';
import { processJob } from '@/lib/recommendation';

export const maxDuration = 800;

export async function POST(
  _req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;
  const job = await getJob(id);

  if (!job) {
    return NextResponse.json(
      { error: 'Job expired or not found. Please start a new search.' },
      { status: 404 },
    );
  }

  if (job.status === 'complete' || job.status === 'error') {
    return NextResponse.json({
      id: job.id,
      status: job.status,
      progress: job.progress,
      results: job.results,
      needsContinuation: false,
      error: job.error,
    });
  }

  const discogs = new DiscogsClient();
  const startTime = Date.now();
  const updatedJob = await processJob(job, discogs, startTime);
  await saveJob(updatedJob);

  return NextResponse.json({
    id: updatedJob.id,
    status: updatedJob.status,
    progress: updatedJob.progress,
    results: updatedJob.results,
    needsContinuation: updatedJob.status !== 'complete' && updatedJob.status !== 'error',
    error: updatedJob.error,
  });
}
