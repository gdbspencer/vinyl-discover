import { JobState, ScoredResultEntry } from './types';
import { DiscogsClient } from './discogs';
import { saveJob } from './redis';

const TIME_LIMIT = 780_000; // 780 seconds (13 minutes), leaving 20s buffer for saving state before Vercel's 800s limit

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

async function scoreByRarity(
  rawRecommendations: Record<string, number>,
  minSupport: number,
  cap: number,
  discogs: DiscogsClient,
  job: JobState,
  shouldYield: () => boolean,
): Promise<{ scored: ScoredResultEntry[]; complete: boolean }> {
  // Pass 1: Pre-filter by raw support count
  const SCORING_HARD_CAP = 1000;
  const supportFiltered = Object.entries(rawRecommendations)
    .filter(([, count]) => count >= minSupport)
    .sort((a, b) => b[1] - a[1]);

  if (supportFiltered.length > SCORING_HARD_CAP) {
    console.log(`[Score] Capped scoring candidates from ${supportFiltered.length} to ${SCORING_HARD_CAP} (top by weighted support)`);
  }

  const preFiltered = supportFiltered.slice(0, SCORING_HARD_CAP).slice(0, cap);

  // Set total scoring candidates once (before cap slicing) so progress is cumulative
  if (!job.scoringTotal) {
    job.scoringTotal = Math.min(supportFiltered.length, SCORING_HARD_CAP);
  }
  const scoringOffset = job.scoredCount || 0;

  console.log(`[Score] Pre-filtered ${preFiltered.length} candidates (support >= ${minSupport}) from ${Object.keys(rawRecommendations).length} total — overall ${scoringOffset} already scored of ${job.scoringTotal}`);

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
    const [releaseId, supportCount] = preFiltered[i];

    const overallPos = i + 1;
    job.progress.currentStep = overallPos;
    job.progress.detail = `Scoring release ${overallPos} of ${job.scoringTotal}`;

    if (i % 10 === 0) await saveJob(job);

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

      const LIFT_SMOOTHING = 50; // Prevents ultra-rare records from dominating; increase for more mainstream results, decrease for rarer results
      const discoveryScore = supportCount / (globalOwners + LIFT_SMOOTHING);

      console.log(`[Score] Release ${releaseId}: support=${supportCount}, globalOwners=${globalOwners}, lift=${discoveryScore.toFixed(4)}`);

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
      await saveJob(job);
      return { scored, complete: true };
    }

    if (shouldYield()) {
      job.scoredCount = i + 1;
      job.partialScoredResults = scored;
      await saveJob(job);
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
    return Date.now() - startTime > TIME_LIMIT;
  }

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
        if (shouldYield()) return job;

        const seedIndex = job.seeds.indexOf(seedId);
        job.progress.currentStep = seedIndex + 1;
        job.progress.detail = `Fetching collectors for release ${seedId}`;

        // Get contributors + marketplace sellers for this release
        const users = await discogs.harvestUsersForRelease(seedId, shouldYield);
        if (shouldYield()) return job;

        console.log(`[Harvest] Release ${seedId}: found ${users.length} users (via master expansion)`);

        // Add each user to the candidate map
        for (const username of users) {
          if (!job.candidateUsers[username]) {
            job.candidateUsers[username] = [];
          }
          if (!job.candidateUsers[username].includes(String(seedId))) {
            job.candidateUsers[username].push(String(seedId));
          }
        }

        job.processedSeeds.push(seedId);
        await saveJob(job);
      }

      // All seeds processed — filter candidates by minSharedSeeds
      console.log(`[Filter] ${Object.keys(job.candidateUsers).length} total unique users found`);

      let qualifiedUsers: string[];

      if (job.config.smart) {
        const { filteredUsers, chosenMinSharedSeeds } = smartUserFilter(
          job.candidateUsers,
          job.seeds.length,
        );
        job.chosenMinSharedSeeds = chosenMinSharedSeeds;
        qualifiedUsers = filteredUsers;
        console.log(`[Smart] User filter: chose minSharedSeeds=${chosenMinSharedSeeds} (gives ${filteredUsers.length} users out of ${Object.keys(job.candidateUsers).length} candidates)`);
      } else {
        qualifiedUsers = Object.entries(job.candidateUsers)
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

      while (job.pendingUsers.length > 0) {
        if (shouldYield()) return job;

        const username = job.pendingUsers[0];
        job.progress.currentStep = job.processedUsers.length + 1;
        job.progress.detail = `Processing user ${username} (${job.processedUsers.length + 1}/${job.progress.totalSteps})`;

        try {
          // Fetch collection
          const collection = await discogs.getUserCollection(username, shouldYield);
          if (shouldYield()) return job;

          // Fetch wantlist
          const wantlist = await discogs.getUserWantlist(username, shouldYield);
          if (shouldYield()) return job;

          // Combine and count
          const allReleases = new Set([
            ...collection.map(String),
            ...wantlist.map(String),
          ]);

          // Weight by seed overlap: taste twins (many shared seeds) contribute more
          const seedOverlap = job.candidateUsers[username]?.length || 1;
          console.log(`[Analyze] User ${username}: seed overlap = ${seedOverlap}, contributing weight ${seedOverlap} to their ${allReleases.size} records`);

          for (const releaseId of allReleases) {
            if (seedSet.has(releaseId)) continue; // Skip seed releases
            job.rawRecommendations[releaseId] =
              (job.rawRecommendations[releaseId] || 0) + seedOverlap;
          }
        } catch (err) {
          // Skip users with private profiles or errors, but log for debugging
          console.warn(`[Analyze] Skipping user ${username}:`, err instanceof Error ? err.message : err);
        }

        job.pendingUsers.shift();
        job.processedUsers.push(username);
        await saveJob(job);
      }

      console.log(`[Analyze] ${Object.keys(job.rawRecommendations).length} unique releases found across ${job.processedUsers.length} users (weighted by seed overlap)`);
      job.status = 'filtering';
    }

    // Phase 3: Scoring & Filtering
    if (job.status === 'filtering') {
      job.progress.phase = 'Scoring recommendations...';
      job.progress.currentStep = 0;

      if (job.config.smart) {
        // Smart mode: use low support threshold, let rarity scoring sort it out
        const minSupport = Math.max(2, 1);
        const { scored, complete } = await scoreByRarity(
          job.rawRecommendations,
          minSupport,
          500,
          discogs,
          job,
          shouldYield,
        );

        if (!complete) return job;

        // Sort by discovery score descending
        scored.sort((a, b) => b.discoveryScore - a.discoveryScore);

        // Find cutoff that gives 50-200 results
        let finalResults: ScoredResultEntry[];
        if (scored.length > 500) {
          finalResults = scored.slice(0, 500);
        } else {
          finalResults = scored;
        }

        finalResults = finalResults.slice(0, job.config.resultLimit);

        job.results = finalResults.map((r, index) => ({
          releaseId: r.releaseId,
          supportCount: r.supportCount,
          discoveryScore: r.discoveryScore,
          globalOwners: r.globalOwners,
          rank: index + 1,
          title: r.title,
          artist: r.artist,
          year: r.year,
          genres: r.genres,
          styles: r.styles,
          thumbUrl: r.thumb,
          discogsUrl: `https://www.discogs.com/release/${r.releaseId}`,
        }));

        job.chosenMinCommon = minSupport;
      } else {
        // Manual mode: score by rarity using the user's minCommon threshold
        const { scored, complete } = await scoreByRarity(
          job.rawRecommendations,
          job.config.minCommon,
          500,
          discogs,
          job,
          shouldYield,
        );

        if (!complete) return job;

        scored.sort((a, b) => b.discoveryScore - a.discoveryScore);
        const limited = scored.slice(0, job.config.resultLimit);

        job.results = limited.map((r, index) => ({
          releaseId: r.releaseId,
          supportCount: r.supportCount,
          discoveryScore: r.discoveryScore,
          globalOwners: r.globalOwners,
          rank: index + 1,
          title: r.title,
          artist: r.artist,
          year: r.year,
          genres: r.genres,
          styles: r.styles,
          thumbUrl: r.thumb,
          discogsUrl: `https://www.discogs.com/release/${r.releaseId}`,
        }));

        console.log(`[Results] ${job.results.length} recommendations after scoring (minCommon=${job.config.minCommon})`);
      }

      job.scoringComplete = true;
      job.status = 'complete';
      job.progress.currentStep = job.progress.totalSteps;
      job.progress.detail = `Found ${job.results.length} recommendations`;

      console.log(`[Results] Top 5 by discovery score:`);
      job.results.slice(0, 5).forEach(r => {
        console.log(`  Release ${r.releaseId}: support=${r.supportCount}, owners=${r.globalOwners}, score=${r.discoveryScore?.toFixed(2)}`);
      });
    }
  } catch (err) {
    job.status = 'error';
    console.error('[ProcessJob] Unhandled error:', err);
    job.error = 'An error occurred while processing your request. Please try again.';
  }

  return job;
}
