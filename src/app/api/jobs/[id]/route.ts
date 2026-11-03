import { NextRequest, NextResponse } from 'next/server';
import { getJobStatus } from '@/lib/redis';

export const maxDuration = 300;
import { JobStatusResponse } from '@/lib/types';

export async function GET(
  _req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;
  const record = await getJobStatus(id);

  if (!record) {
    return NextResponse.json(
      { error: 'Job expired or not found. Please start a new search.' },
      { status: 404 },
    );
  }

  // Status, progress and stats come from the live progress record, which is updated
  // after every step. Everything else comes from the last checkpoint.
  const { job, live } = record;
  const status = live?.status ?? job.status;

  const response: JobStatusResponse = {
    id: job.id,
    status,
    progress: live?.progress ?? job.progress,
    results: job.results,
    needsContinuation: status !== 'complete' && status !== 'error',
    error: job.error,
    stats: live?.stats ?? { totalCandidateUsers: 0, processedUsers: 0, totalRecommendations: 0 },
    chosenMinSharedSeeds: job.chosenMinSharedSeeds,
    chosenTasteTwinThreshold: job.chosenTasteTwinThreshold,
  };

  return NextResponse.json(response);
}
