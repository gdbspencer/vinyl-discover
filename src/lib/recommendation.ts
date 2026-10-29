import { JobState, ScoredResultEntry } from './types';
import { DiscogsClient } from './discogs';
import { saveJob, saveJobProgress } from './redis';

const TIME_LIMIT = 280_000; // 280 seconds, leaving 20s buffer for saving state before Vercel's 300s limit (Hobby plan max)

// Module-level in-memory cache for large data structures.
// These are kept in memory during processing and only written to Redis
// at phase transitions or when yielding for continuation, to avoid
// exceeding Upstash's 10MB request size limit on frequent progress saves.
let inMemoryRawRecommendations: JobState['rawRecommendations'] | null = null;
let inMemoryCandidateUsers: Record<string, string[]> | null = null;

/** Load large fields from job into module-level memory, clearing them from the job object. */
function hydrateInMemoryCache(job: JobState): void {
  inMemoryRawRecommendations = job.rawRecommendations;
  inMemoryCandidateUsers = job.candidateUsers;
  // Clear from job so progress-only saves are small
  job.rawRecommendations = {};
  job.candidateUsers = {};
}

/** Write in-memory data back into the job state for a full Redis save. */
function syncToJobState(job: JobState): void {
  if (inMemoryRawRecommendations) job.rawRecommendations = inMemoryRawRecommendations;
  if (inMemoryCandidateUsers) job.candidateUsers = inMemoryCandidateUsers;
}

/** Full save: sync in-memory data back into job and save to Redis. */
async function fullSave(job: JobState): Promise<void> {
  syncToJobState(job);
  await saveJob(job);
}

function smartUserFilter(
  candidateUsers: Record<string, string[]>,
  seedCount: number,
): { filteredUsers: string[]; chosenMinSharedSeeds: number } {
  const maxThreshold = Math.min(seedCount, 5);

  for (let threshold = maxThreshold; threshold >= 1; threshold--) {
    const qualified = Object.entries(candidateUsers)
      .filter(([, seeds]) => seeds.length >= threshold)
      .map(([username]) => username);

    if (qualified.length >= 20) {
      return { filteredUsers: qualified, chosenMinSharedSeeds: threshold };
    }
  }

  return {
    filteredUsers: Object.keys(candidateUsers),
    chosenMinSharedSeeds: 1,
  };
}

function tasteTwinPreFilter(
  rawRecommendations: JobState['rawRecommendations'],
  candidateUsers: Record<string, string[]>,
): { preFiltered: [string, JobState['rawRecommendations'][string]][]; tasteTwinThreshold: number } {
  // Auto-calculate taste twin threshold
  const allOverlaps = Object.values(candidateUsers).map(seeds => seeds.length);
  const maxOverlap = Math.max(...allOverlaps, 0);

  let tasteTwinThreshold: number;
  if (allOverlaps.some(o => o >= 5)) tasteTwinThreshold = 5;
  else if (allOverlaps.some(o => o >= 3)) tasteTwinThreshold = 3;
  else if (allOverlaps.some(o => o >= 2)) tasteTwinThreshold = 2;
  else tasteTwinThreshold = 1;

  console.log(`[Pre-filter] Taste twin threshold: ${tasteTwinThreshold} (max overlap: ${maxOverlap})`);

  // A record qualifies if its best collector has overlap >= threshold
  const qualified = Object.entries(rawRecommendations)
    .filter(([, data]) => data.bestCollectorOverlap >= tasteTwinThreshold);

  console.log(`[Pre-filter] ${qualified.length} records endorsed by taste twins (threshold: ${tasteTwinThreshold})`);

  // Two-pool cap at 1000 total
  // Pool A: Top 500 by taste-twin support (best signal)
  const poolA = [...qualified]
    .sort((a, b) => b[1].tasteTwinSupport - a[1].tasteTwinSupport)
    .slice(0, 500);

  const poolAIds = new Set(poolA.map(([id]) => id));

  // Pool B: Top 500 by bestCollectorOverlap, then weightedSupport
  const poolB = qualified
    .filter(([id]) => !poolAIds.has(id))
    .sort((a, b) => {
      if (b[1].bestCollectorOverlap !== a[1].bestCollectorOverlap) {
        return b[1].bestCollectorOverlap - a[1].bestCollectorOverlap;
      }
      return b[1].weightedSupport - a[1].weightedSupport;
    })
    .slice(0, 500);

  const preFiltered = [...poolA, ...poolB];
  console.log(`[Pre-filter] Pool A: ${poolA.length} by taste-twin support, Pool B: ${poolB.length} by best collector overlap`);
  console.log(`[Pre-filter] ${preFiltered.length} total candidates for scoring`);

  return { preFiltered, tasteTwinThreshold };
}

async function scoreByRarity(
  preFilteredCandidates: [string, JobState['rawRecommendations'][string]][],
  discogs: DiscogsClient,
  job: JobState,
  shouldYield: () => boolean,
): Promise<{ scored: ScoredResultEntry[]; complete: boolean }> {
  const SCORING_HARD_CAP = 1000;
  const preFiltered = preFilteredCandidates.slice(0, SCORING_HARD_CAP);

  // Set total scoring candidates once so progress is cumulative
  if (!job.scoringTotal) {
    job.scoringTotal = preFiltered.length;
  }
  const scoringOffset = job.scoredCount || 0;

  console.log(`[Score] ${preFiltered.length} candidates to score — overall ${scoringOffset} already scored of ${job.scoringTotal}`);

  // Hard cap check: if we've already scored enough, skip straight to ranking
  if (scoringOffset >= SCORING_HARD_CAP) {
    console.log(`[Score] Hard cap reached at ${scoringOffset} scored records, moving to ranking`);
    return { scored: job.partialScoredResults || [], complete: true };
  }

  job.progress.totalSteps = job.scoringTotal;
  job.progress.detail = `Scoring ${job.scoringTotal} candidates by rarity...`;

  // Pass 2: Fetch global ownership and calculate discovery score
  // Restore any previously accumulated results
  const scored: ScoredResultEntry[] = [...(job.partialScoredResults || [])];
  const masterOwnershipCache = new Map<number, number>();

  // Skip items already scored in previous continuations
  const startIndex = scoringOffset;
  for (let i = startIndex; i < preFiltered.length; i++) {
    const [releaseId, recData] = preFiltered[i];
    const supportCount = recData.weightedSupport;

    const overallPos = i + 1;
    job.progress.currentStep = overallPos;
    job.progress.detail = `Scoring release ${overallPos} of ${job.scoringTotal}`;

    if (i % 10 === 0) await saveJobProgress(job);

    try {
      const metadata = await discogs.getReleaseMetadata(parseInt(releaseId));
      if (!metadata) {
        scored.push({
          releaseId: parseInt(releaseId),
          supportCount,
          discoveryScore: supportCount,
          globalOwners: 0,
        });
        continue;
      }

      let globalOwners: number;

      if (metadata.masterId) {
        if (masterOwnershipCache.has(metadata.masterId)) {
          globalOwners = masterOwnershipCache.get(metadata.masterId)!;
          console.log(`[Score] Master cache hit for master ${metadata.masterId} (${globalOwners} owners)`);
        } else {
          globalOwners = await discogs.getMasterTotalOwnership(metadata.masterId);
          masterOwnershipCache.set(metadata.masterId, globalOwners);
          console.log(`[Score] Release ${releaseId}: master ${metadata.masterId}, total ownership across pressings = ${globalOwners} (individual pressing = ${metadata.communityHave || 0})`);
        }
        // Fall back to individual release ownership if master returned 0
        if (globalOwners === 0) {
          globalOwners = metadata.communityHave || 1;
        }
      } else {
        globalOwners = metadata.communityHave || 1;
        console.log(`[Score] Release ${releaseId}: no master, using individual ownership = ${globalOwners}`);
      }

      const LIFT_SMOOTHING = 10;
      const discoveryScore = supportCount / (globalOwners + LIFT_SMOOTHING);

      console.log(`[Score] Release ${releaseId}: weighted=${supportCount}, bestOverlap=${recData.bestCollectorOverlap}, owners=${globalOwners}, lift=${discoveryScore.toFixed(4)}`);

      scored.push({
        releaseId: parseInt(releaseId),
        supportCount,
        discoveryScore,
        globalOwners,
        title: metadata.title,
        artist: metadata.artists.map((a) => a.name).join(', '),
        year: metadata.year,
        genres: metadata.genres,
        styles: metadata.styles,
        thumb: metadata.thumb,
        uri: metadata.uri,
      });
    } catch {
      scored.push({
        releaseId: parseInt(releaseId),
        supportCount,
        discoveryScore: supportCount,
        globalOwners: 0,
      });
    }

    // Check hard cap mid-loop
    if (i + 1 >= SCORING_HARD_CAP) {
      job.scoredCount = i + 1;
      job.partialScoredResults = scored;
      console.log(`[Score] Hard cap reached at ${job.scoredCount} scored records, moving to ranking`);
      await saveJobProgress(job);
      return { scored, complete: true };
    }

    if (shouldYield()) {
      job.scoredCount = i + 1;
      job.partialScoredResults = scored;
      await saveJobProgress(job);
      return { scored, complete: false };
    }
  }

  job.scoredCount = preFiltered.length;
  job.partialScoredResults = scored;
  return { scored, complete: true };
}

export async function processJob(
  job: JobState,
  discogs: DiscogsClient,
  startTime: number,
): Promise<JobState> {
  function shouldYield(): boolean {
    return Date.now() - startTime >= TIME_LIMIT;
  }

  // Stop Discogs rate-limit/retry waits at the same point, so they can't push us past maxDuration
  discogs.setDeadline(startTime + TIME_LIMIT);

  // Hydrate in-memory cache from job state (loaded from Redis)
  hydrateInMemoryCache(job);

  try {
    // Phase 1: Candidate Harvesting
    if (job.status === 'pending' || job.status === 'harvesting') {
      job.status = 'harvesting';
      job.progress.phase = 'Finding similar collectors...';
      job.progress.totalSteps = job.seeds.length;

      const unprocessedSeeds = job.seeds.filter(
        (s) => !job.processedSeeds.includes(s),
      );

      for (const seedId of unprocessedSeeds) {
        if (shouldYield()) {
          await fullSave(job);
          return job;
        }

        const seedIndex = job.seeds.indexOf(seedId);
        job.progress.currentStep = seedIndex + 1;
        job.progress.detail = `Fetching collectors for release ${seedId}`;

        // Get contributors + marketplace sellers for this release
        const users = await discogs.harvestUsersForRelease(seedId, shouldYield);
        if (shouldYield()) {
          await fullSave(job);
          return job;
        }

        console.log(`[Harvest] Release ${seedId}: found ${users.length} users (via master expansion)`);

        // Add each user to the in-memory candidate map
        for (const username of users) {
          if (!inMemoryCandidateUsers![username]) {
            inMemoryCandidateUsers![username] = [];
          }
          if (!inMemoryCandidateUsers![username].includes(String(seedId))) {
            inMemoryCandidateUsers![username].push(String(seedId));
          }
        }

        job.processedSeeds.push(seedId);
        await saveJobProgress(job);
      }

      // All seeds processed — full save with candidateUsers for phase transition
      await fullSave(job);

      // Filter candidates by minSharedSeeds
      console.log(`[Filter] ${Object.keys(inMemoryCandidateUsers!).length} total unique users found`);

      let qualifiedUsers: string[];

      if (job.config.smart) {
        const { filteredUsers, chosenMinSharedSeeds } = smartUserFilter(
          inMemoryCandidateUsers!,
          job.seeds.length,
        );
        job.chosenMinSharedSeeds = chosenMinSharedSeeds;
        qualifiedUsers = filteredUsers;
        console.log(`[Smart] User filter: chose minSharedSeeds=${chosenMinSharedSeeds} (gives ${filteredUsers.length} users out of ${Object.keys(inMemoryCandidateUsers!).length} candidates)`);
      } else {
        qualifiedUsers = Object.entries(inMemoryCandidateUsers!)
          .filter(([, seeds]) => seeds.length >= job.config.minSharedSeeds)
          .map(([username]) => username);
        console.log(`[Filter] ${qualifiedUsers.length} users with >= ${job.config.minSharedSeeds} shared seeds`);
      }

      job.pendingUsers = qualifiedUsers;
      job.processedUsers = [];
      job.status = 'analyzing';
      job.progress.phase = 'Analyzing collections...';
      job.progress.currentStep = 0;
      job.progress.totalSteps = qualifiedUsers.length;

      if (qualifiedUsers.length === 0) {
        // Skip to filtering with empty results
        job.status = 'filtering';
      }
    }

    // Phase 2: User Analysis
    if (job.status === 'analyzing') {
      job.progress.phase = 'Analyzing collections...';
      job.progress.totalSteps = job.pendingUsers.length + job.processedUsers.length;

      const seedSet = new Set(job.seeds.map(String));
      const excludeSet = new Set((job.excludeReleaseIds || []).map(String));
      let excludedCount = 0;

      while (job.pendingUsers.length > 0) {
        if (shouldYield()) {
          await fullSave(job);
          return job;
        }

        const username = job.pendingUsers[0];
        job.progress.currentStep = job.processedUsers.length + 1;
        job.progress.detail = `Processing user ${username} (${job.processedUsers.length + 1}/${job.progress.totalSteps})`;

        try {
          // Fetch collection
          const collection = await discogs.getUserCollection(username, shouldYield);
          if (shouldYield()) {
            await fullSave(job);
            return job;
          }

          // Fetch wantlist
          const wantlist = await discogs.getUserWantlist(username, shouldYield);
          if (shouldYield()) {
            await fullSave(job);
            return job;
          }

          // Combine and count
          const allReleases = new Set([
            ...collection.map(String),
            ...wantlist.map(String),
          ]);

          // Weight by seed overlap: taste twins (many shared seeds) contribute more
          const seedOverlap = inMemoryCandidateUsers![username]?.length || 1;
          console.log(`[Analyze] User ${username}: seed overlap = ${seedOverlap}, contributing weight ${seedOverlap} to their ${allReleases.size} records`);

          for (const releaseId of allReleases) {
            if (seedSet.has(releaseId)) continue;
            if (excludeSet.has(releaseId)) { excludedCount++; continue; }

            if (!inMemoryRawRecommendations![releaseId]) {
              inMemoryRawRecommendations![releaseId] = {
                weightedSupport: 0,
                bestCollectorOverlap: 0,
                tasteTwinSupport: 0,
              };
            }

            const rec = inMemoryRawRecommendations![releaseId];
            rec.weightedSupport += seedOverlap;
            rec.bestCollectorOverlap = Math.max(rec.bestCollectorOverlap, seedOverlap);

            if (seedOverlap >= 3) {
              rec.tasteTwinSupport += seedOverlap;
            }
          }
        } catch (err) {
          // Skip users with private profiles or errors, but log for debugging
          console.warn(`[Analyze] Skipping user ${username}:`, err instanceof Error ? err.message : err);
        }

        job.pendingUsers.shift();
        job.processedUsers.push(username);
        await saveJobProgress(job);
      }

      if (excludedCount > 0) {
        console.log(`[Phase 2] Skipped ${excludedCount} excluded releases across ${job.processedUsers.length} collectors`);
      }
      console.log(`[Analyze] ${Object.keys(inMemoryRawRecommendations!).length} unique releases found across ${job.processedUsers.length} users (weighted by seed overlap)`);

      // Clear candidateUsers — no longer needed after Phase 2
      inMemoryCandidateUsers = {};
      job.status = 'filtering';

      // Full save with rawRecommendations (but without candidateUsers) at phase transition
      await fullSave(job);
    }

    // Phase 3: Scoring & Filtering
    if (job.status === 'filtering') {
      job.progress.phase = 'Scoring recommendations...';
      job.progress.currentStep = 0;

      // Taste-twin pre-filter — use in-memory data, fall back to job state for continuations
      const rawRecs = Object.keys(inMemoryRawRecommendations!).length > 0
        ? inMemoryRawRecommendations!
        : job.rawRecommendations;
      const candUsers = Object.keys(inMemoryCandidateUsers || {}).length > 0
        ? inMemoryCandidateUsers!
        : job.candidateUsers;

      const { preFiltered, tasteTwinThreshold } = tasteTwinPreFilter(
        rawRecs,
        candUsers,
      );
      job.chosenTasteTwinThreshold = tasteTwinThreshold;

      const { scored, complete } = await scoreByRarity(
        preFiltered,
        discogs,
        job,
        shouldYield,
      );

      if (!complete) {
        await fullSave(job);
        return job;
      }

      // Sort by discovery score descending
      scored.sort((a, b) => b.discoveryScore - a.discoveryScore);

      // Smart mode result tuning: aim for 50-650 results
      let finalResults: ScoredResultEntry[];
      if (job.config.smart) {
        if (scored.length < 50) {
          // Fewer than 50 candidates — take everything
          finalResults = scored;
        } else if (scored.length > 500) {
          // More than 500 candidates — take top 650 by lift score
          finalResults = scored.slice(0, 650);
        } else {
          finalResults = scored.slice(0, job.config.resultLimit);
        }
      } else {
        finalResults = scored.slice(0, job.config.resultLimit);
      }

      // Look up bestCollectorOverlap for each result
      job.results = finalResults.map((r, index) => ({
        releaseId: r.releaseId,
        supportCount: r.supportCount,
        discoveryScore: r.discoveryScore,
        globalOwners: r.globalOwners,
        bestCollectorOverlap: rawRecs[String(r.releaseId)]?.bestCollectorOverlap,
        rank: index + 1,
        title: r.title,
        artist: r.artist,
        year: r.year,
        genres: r.genres,
        styles: r.styles,
        thumbUrl: r.thumb,
        discogsUrl: `https://www.discogs.com/release/${r.releaseId}`,
      }));

      console.log(`[Results] ${job.results.length} recommendations (taste twin threshold: ${tasteTwinThreshold})`);

      job.scoringComplete = true;
      job.status = 'complete';
      job.progress.currentStep = job.progress.totalSteps;
      job.progress.detail = `Found ${job.results.length} recommendations`;

      console.log(`[Results] Top 5 by lift score:`);
      job.results.slice(0, 5).forEach(r => {
        console.log(`  Release ${r.releaseId}: overlap=${r.bestCollectorOverlap}, owners=${r.globalOwners}, lift=${r.discoveryScore?.toFixed(4)}${r.bestCollectorOverlap && r.bestCollectorOverlap >= 5 ? ' — Taste twin pick' : r.bestCollectorOverlap && r.bestCollectorOverlap >= 3 ? ' — Strong match' : ''}${r.globalOwners != null && r.globalOwners < 1000 ? ', Rare find' : ''}`);
      });
    }
  } catch (err) {
    job.status = 'error';
    console.error('[ProcessJob] Unhandled error:', err);
    job.error = 'An error occurred while processing your request. Please try again.';
  }

  // Sync in-memory data back to job state before returning to caller
  syncToJobState(job);
  return job;
}
