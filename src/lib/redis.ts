import { Redis } from '@upstash/redis';
import { JobState } from './types';

let _redis: Redis | null = null;

function getRedis(): Redis {
  if (!_redis) {
    _redis = new Redis({
      url: process.env.UPSTASH_REDIS_REST_URL!,
      token: process.env.UPSTASH_REDIS_REST_TOKEN!,
    });
  }
  return _redis;
}

const JOB_TTL = 3600; // 1 hour

export async function saveJob(job: JobState): Promise<void> {
  job.updatedAt = Date.now();
  await getRedis().set(`job:${job.id}`, JSON.stringify(job), { ex: JOB_TTL });
}

export async function getJob(id: string): Promise<JobState | null> {
  const data = await getRedis().get<string>(`job:${id}`);
  if (!data) return null;
  return typeof data === 'string' ? JSON.parse(data) : data as unknown as JobState;
}

export async function deleteJob(id: string): Promise<void> {
  await getRedis().del(`job:${id}`);
}
