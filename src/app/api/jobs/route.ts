import { NextRequest, NextResponse } from 'next/server';
import { saveJob } from '@/lib/redis';
import { JobState } from '@/lib/types';
import { ratelimit } from '@/lib/ratelimit';

export async function POST(req: NextRequest) {
  try {
    const ip = req.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ?? '127.0.0.1';
    const { success } = await ratelimit.limit(ip);
    if (!success) {
      return NextResponse.json(
        { error: 'Too many requests. Please wait a minute and try again.' },
        { status: 429 },
      );
    }

    const body = await req.json();
    const { seeds, config, excludeReleaseIds } = body;

    // Validate seeds
    if (!Array.isArray(seeds) || seeds.length === 0 || seeds.length > 50) {
      return NextResponse.json(
        { error: 'Seeds must be an array of 1-50 release IDs' },
        { status: 400 },
      );
    }

    const validSeeds = seeds.filter(
      (s: unknown) => typeof s === 'number' && Number.isInteger(s) && s > 0,
    );

    if (validSeeds.length === 0) {
      return NextResponse.json(
        { error: 'No valid release IDs provided' },
        { status: 400 },
      );
    }

    // Validate excludeReleaseIds — optional array of positive integers, max 5000
    let validExcludeIds: number[] = [];
    if (Array.isArray(excludeReleaseIds)) {
      validExcludeIds = excludeReleaseIds
        .filter((id: unknown) => typeof id === 'number' && Number.isInteger(id) && id > 0)
        .slice(0, 5000);
    }

    const jobId = crypto.randomUUID();

    const job: JobState = {
      id: jobId,
      status: 'pending',
      seeds: validSeeds,
      config: {
        smart: config?.smart ?? false,
        minSharedSeeds: config?.smart ? 1 : (config?.minSharedSeeds ?? 1),
        resultLimit: Math.min(config?.resultLimit ?? 650, 650),
      },
      progress: {
        phase: 'Starting...',
        currentStep: 0,
        totalSteps: validSeeds.length,
        detail: '',
      },
      candidateUsers: {},
      processedSeeds: [],
      processedUsers: [],
      pendingUsers: [],
      rawRecommendations: {},
      excludeReleaseIds: validExcludeIds,
      scoringComplete: false,
      results: [],
      createdAt: Date.now(),
      updatedAt: Date.now(),
    };

    await saveJob(job);

    return NextResponse.json({
      jobId: job.id,
      status: job.status,
    });
  } catch (err) {
    console.error('Failed to create job:', err);
    return NextResponse.json(
      { error: 'Failed to create job' },
      { status: 500 },
    );
  }
}
