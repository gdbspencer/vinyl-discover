import { NextRequest, NextResponse } from 'next/server';
import { getJob } from '@/lib/redis';

export const maxDuration = 300;
import { JobStatusResponse } from '@/lib/types';

export async function GET(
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

  const response: JobStatusResponse = {
    id: job.id,
    status: job.status,
    progress: job.progress,
    results: job.results,
    needsContinuation: job.status !== 'complete' && job.status !== 'error',
    error: job.error,
    stats: {
      totalCandidateUsers: Object.keys(job.candidateUsers).length,
      processedUsers: job.processedUsers.length,
      totalRecommendations: Object.keys(job.rawRecommendations).length,
    },
    chosenMinSharedSeeds: job.chosenMinSharedSeeds,
    chosenTasteTwinThreshold: job.chosenTasteTwinThreshold,
  };

  return NextResponse.json(response);
}
