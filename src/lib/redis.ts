import { Redis } from '@upstash/redis';
import { JobState } from './types';

let _redis: Redis | null = null;

function getRedis(): Redis {
  if (!_redis) {
    // Reads UPSTASH_REDIS_REST_URL/TOKEN, falling back to the KV_REST_API_URL/TOKEN
    // variables injected by the Vercel Upstash integration.
    _redis = Redis.fromEnv();
  }
  return _redis;
}

const JOB_TTL = 3600; // 1 hour

export async function saveJob(job: JobState): Promise<void> {
  job.updatedAt = Date.now();
  await getRedis().set(`job:${job.id}`, JSON.stringify(job), { ex: JOB_TTL });
}

/**
 * Saves only lightweight progress fields to Redis, avoiding large data
 * like rawRecommendations and candidateUsers. This keeps frequent
 * mid-loop saves well under Upstash's 10MB request size limit.
 */
export async function saveJobProgress(job: JobState): Promise<void> {
  const progressOnly: Partial<JobState> & { id: string; updatedAt: number } = {
    id: job.id,
    status: job.status,
    progress: job.progress,
    processedSeeds: job.processedSeeds,
    processedUsers: job.processedUsers,
    pendingUsers: job.pendingUsers,
    seeds: job.seeds,
    config: job.config,
    excludeReleaseIds: job.excludeReleaseIds,
    scoringComplete: job.scoringComplete,
    scoringTotal: job.scoringTotal,
    scoredCount: job.scoredCount,
    partialScoredResults: job.partialScoredResults,
    results: job.results,
    error: job.error,
    createdAt: job.createdAt,
    updatedAt: Date.now(),
    chosenMinSharedSeeds: job.chosenMinSharedSeeds,
    chosenTasteTwinThreshold: job.chosenTasteTwinThreshold,
    // Intentionally omit rawRecommendations and candidateUsers
    rawRecommendations: {},
    candidateUsers: {},
  };
  job.updatedAt = progressOnly.updatedAt;
  await getRedis().set(`job:${job.id}`, JSON.stringify(progressOnly), { ex: JOB_TTL });
}

export async function getJob(id: string): Promise<JobState | null> {
  const data = await getRedis().get<string>(`job:${id}`);
  if (!data) return null;
  return typeof data === 'string' ? JSON.parse(data) : data as unknown as JobState;
}

export async function deleteJob(id: string): Promise<void> {
  await getRedis().del(`job:${id}`);
}
