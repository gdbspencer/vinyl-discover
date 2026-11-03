import { Redis } from '@upstash/redis';
import { JobProgress, JobState, JobStats } from './types';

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

// A job is stored under three keys:
// - job:{id}           the checkpoint a continuation resumes from (small fields only)
// - job:{id}:data      large working data, which only processJob reads
// - job:{id}:progress  live progress for the status endpoint
// saveJob writes all three in one transaction. saveJobProgress writes only the
// progress key, so a function killed mid-chunk can never leave the checkpoint
// and its data out of step: the next continuation redoes the work since the
// last checkpoint instead.
const stateKey = (id: string) => `job:${id}`;
const dataKey = (id: string) => `job:${id}:data`;
const progressKey = (id: string) => `job:${id}:progress`;

type JobData = Pick<JobState, 'rawRecommendations' | 'candidateUsers' | 'collectorMatches' | 'partialScoredResults'>;

/** A job without its working data: what the status endpoint can read cheaply. */
export type JobSummary = Omit<JobState, keyof JobData>;

export interface JobProgressRecord {
  status: JobState['status'];
  progress: JobProgress;
  stats: JobStats;
  updatedAt: number;
}

function progressRecord(job: JobState): JobProgressRecord {
  return {
    status: job.status,
    progress: job.progress,
    stats: {
      totalCandidateUsers: Object.keys(job.candidateUsers).length,
      processedUsers: job.processedUsers.length,
      totalRecommendations: Object.keys(job.rawRecommendations).length,
    },
    updatedAt: job.updatedAt,
  };
}

/** Upstash returns stored JSON already parsed, but handle a raw string too. */
function parse<T>(value: unknown): T | null {
  if (value == null) return null;
  return typeof value === 'string' ? JSON.parse(value) as T : value as T;
}

function sizeKb(json: string): string {
  return (Buffer.byteLength(json) / 1024).toFixed(0);
}

/**
 * Save a checkpoint: everything a continuation needs to resume from this point.
 * Once a job is complete or has failed its working data is no longer needed, so
 * it is deleted rather than saved.
 */
export async function saveJob(job: JobState): Promise<void> {
  job.updatedAt = Date.now();
  const { rawRecommendations, candidateUsers, collectorMatches, partialScoredResults, ...summary } = job;
  const summaryJson = JSON.stringify(summary);
  const finished = job.status === 'complete' || job.status === 'error';

  const tx = getRedis().multi();
  tx.set(stateKey(job.id), summaryJson, { ex: JOB_TTL });
  if (finished) {
    tx.del(dataKey(job.id));
  } else {
    const dataJson = JSON.stringify({ rawRecommendations, candidateUsers, collectorMatches, partialScoredResults });
    // Upstash rejects requests over 10 MB, so keep an eye on how big checkpoints get
    console.log(`[Redis] Checkpoint ${job.id} (${job.status}): state ${sizeKb(summaryJson)} KB, data ${sizeKb(dataJson)} KB`);
    tx.set(dataKey(job.id), dataJson, { ex: JOB_TTL });
  }
  tx.set(progressKey(job.id), JSON.stringify(progressRecord(job)), { ex: JOB_TTL });
  await tx.exec();
}

/**
 * Save live progress for the status endpoint after each seed, collector or
 * scoring batch. Only the progress key is written, never the checkpoint.
 */
export async function saveJobProgress(job: JobState): Promise<void> {
  job.updatedAt = Date.now();
  await getRedis().set(progressKey(job.id), JSON.stringify(progressRecord(job)), { ex: JOB_TTL });
}

/** Load the last checkpoint with its working data, to continue processing. */
export async function getJob(id: string): Promise<JobState | null> {
  const [summaryValue, dataValue] = await getRedis().mget<[unknown, unknown]>(stateKey(id), dataKey(id));
  const summary = parse<JobSummary>(summaryValue);
  if (!summary) return null;
  const data = parse<Partial<JobData>>(dataValue);
  return {
    ...summary,
    rawRecommendations: data?.rawRecommendations ?? {},
    candidateUsers: data?.candidateUsers ?? {},
    collectorMatches: data?.collectorMatches ?? {},
    partialScoredResults: data?.partialScoredResults,
  };
}

/** Load the last checkpoint and live progress, without the working data. */
export async function getJobStatus(id: string): Promise<{ job: JobSummary; live: JobProgressRecord | null } | null> {
  const [summaryValue, progressValue] = await getRedis().mget<[unknown, unknown]>(stateKey(id), progressKey(id));
  const job = parse<JobSummary>(summaryValue);
  if (!job) return null;
  return { job, live: parse<JobProgressRecord>(progressValue) };
}

export async function deleteJob(id: string): Promise<void> {
  await getRedis().del(stateKey(id), dataKey(id), progressKey(id));
}
