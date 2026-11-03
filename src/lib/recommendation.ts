import { JobState, RawRecommendation, ScoredResultEntry } from './types';
import { DiscogsClient } from './discogs';
import { saveJob, saveJobProgress } from './redis';

const TIME_LIMIT = 280_000; // 280 seconds, leaving 20s buffer for saving state before Vercel's 300s limit (Hobby plan max)
const MAX_RESULTS = 650;
// A taste-twin bar only applies once this many collectors reach it, so one large collection
// that shares many seeds by chance can't supply every candidate
const MIN_TASTE_TWINS = 3;

/** Albums are keyed by master ID, or by release ID for a release with no master. */
function albumKey(releaseId: number, masterId: number | null | undefined): string {
  return masterId ? `m${masterId}` : `r${releaseId}`;
}

/** What one shared seed album adds to a collector's match: rarer seeds say more about taste. */
function seedWeight(owners: number): number {
  return Math.log(1 + 10_000 / Math.max(owners, 1));
}

/** Any big collection holds some seeds by chance, so a collector's match is divided by this. */
function sizePenalty(records: number): number {
  return Math.log10(10 + records);
}

/** Rounds stored weights so checkpoints stay compact. */
function round3(n: number): number {
  return Math.round(n * 1000) / 1000;
}

/** The pressing of an album that most analysed collectors have, lowest release ID on a tie. */
function representativePressing(rec: RawRecommendation): number {
  let best = 0;
  let bestCount = 0;
  for (const [id, count] of Object.entries(rec.pressings)) {
    const releaseId = Number(id);
    if (count > bestCount || (count === bestCount && releaseId < best)) {
      best = releaseId;
      bestCount = count;
    }
  }
  return best;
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
  collectorMatches: JobState['collectorMatches'],
): { preFiltered: [string, RawRecommendation][]; tasteTwinThreshold: number } {
  // Auto-calculate taste twin threshold: the highest seed overlap enough collectors reach
  const allOverlaps = Object.values(collectorMatches).map((m) => m.overlap);
  const maxOverlap = Math.max(...allOverlaps, 0);
  const reachedBy = (overlap: number) => allOverlaps.filter((o) => o >= overlap).length;
  const tasteTwinThreshold = [5, 3, 2].find((overlap) => reachedBy(overlap) >= MIN_TASTE_TWINS) ?? 1;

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
  preFilteredCandidates: [string, RawRecommendation][],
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
    const [, recData] = preFiltered[i];
    // Score the album through the pressing most of your matches have
    const releaseId = representativePressing(recData);
    const supportCount = recData.weightedSupport;
    const bestCollectorOverlap = recData.bestCollectorOverlap;

    const overallPos = i + 1;
    job.progress.currentStep = overallPos;
    job.progress.detail = `Scoring release ${overallPos} of ${job.scoringTotal}`;

    if (i % 10 === 0) await saveJobProgress(job);

    // A lookup that failed because time ran out is retried in the next continuation, unless
    // it was that continuation's first record, so every continuation makes progress
    const retryLater = () => shouldYield() && i > startIndex;

    try {
      const metadata = await discogs.getReleaseMetadata(releaseId);
      if (!metadata) {
        if (retryLater()) {
          job.scoredCount = i;
          job.partialScoredResults = scored;
          return { scored, complete: false };
        }
        // Can't be looked up (a deleted release, say): keep it, but rank it last
        scored.push({ releaseId, supportCount, discoveryScore: 0, globalOwners: 0, bestCollectorOverlap });
        continue;
      }

      let globalOwners: number;

      if (metadata.masterId) {
        if (masterOwnershipCache.has(metadata.masterId)) {
          globalOwners = masterOwnershipCache.get(metadata.masterId)!;
          console.log(`[Score] Master cache hit for master ${metadata.masterId} (${globalOwners} owners)`);
        } else {
          globalOwners = await discogs.getMasterTotalOwnership(metadata.masterId);
          if (globalOwners === 0 && retryLater()) {
            job.scoredCount = i;
            job.partialScoredResults = scored;
            return { scored, complete: false };
          }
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

      console.log(`[Score] Release ${releaseId}: weighted=${supportCount}, bestOverlap=${bestCollectorOverlap}, owners=${globalOwners}, lift=${discoveryScore.toFixed(4)}`);

      scored.push({
        releaseId,
        masterId: metadata.masterId,
        supportCount,
        discoveryScore,
        globalOwners,
        bestCollectorOverlap,
        title: metadata.title,
        artist: metadata.artists.map((a) => a.name).join(', '),
        year: metadata.year,
        genres: metadata.genres,
        styles: metadata.styles,
        thumb: metadata.thumb,
        uri: metadata.uri,
      });
    } catch {
      scored.push({ releaseId, supportCount, discoveryScore: 0, globalOwners: 0, bestCollectorOverlap });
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

/**
 * Run a job until it finishes or reaches the time limit. Every exit saves a
 * checkpoint, so callers only need to report the returned state.
 */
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
          await saveJob(job);
          return job;
        }

        const seedIndex = job.seeds.indexOf(seedId);
        job.progress.currentStep = seedIndex + 1;
        job.progress.detail = `Fetching collectors for release ${seedId}`;

        // Get the contributors and submitters of this release and its other pressings,
        // plus the seed's album and how many people own it
        const { users, masterId, owners } = await discogs.harvestUsersForRelease(seedId, shouldYield);
        if (shouldYield()) {
          await saveJob(job);
          return job;
        }

        job.seedInfo[String(seedId)] = { album: albumKey(seedId, masterId), owners };
        console.log(`[Harvest] Release ${seedId}: found ${users.length} users (via master expansion); album has ${owners} owners`);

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
        await saveJobProgress(job);
      }

      // All seeds processed: checkpoint before moving on to analysis
      await saveJob(job);

      // Filter candidates by how many seeds they share
      console.log(`[Filter] ${Object.keys(job.candidateUsers).length} total unique users found`);

      const { filteredUsers: qualifiedUsers, chosenMinSharedSeeds } = smartUserFilter(
        job.candidateUsers,
        job.seeds.length,
      );
      job.chosenMinSharedSeeds = chosenMinSharedSeeds;
      console.log(`[Smart] User filter: chose minSharedSeeds=${chosenMinSharedSeeds} (gives ${qualifiedUsers.length} users out of ${Object.keys(job.candidateUsers).length} candidates)`);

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

      // Seed albums, and what each adds to the match of a collector who has it
      const seedAlbums = new Map<string, number>();
      for (const { album, owners } of Object.values(job.seedInfo)) {
        seedAlbums.set(album, seedWeight(owners));
      }
      const excludedReleases = new Set(job.excludeReleaseIds.map(String));
      const excludedAlbums = new Set(job.excludeMasterIds.map((id) => `m${id}`));
      let excludedCount = 0;

      while (job.pendingUsers.length > 0) {
        if (shouldYield()) {
          await saveJob(job);
          return job;
        }

        const username = job.pendingUsers[0];
        job.progress.currentStep = job.processedUsers.length + 1;
        job.progress.detail = `Processing user ${username} (${job.processedUsers.length + 1}/${job.progress.totalSteps})`;

        try {
          // Fetch collection
          const collection = await discogs.getUserCollection(username, shouldYield);
          if (shouldYield()) {
            await saveJob(job);
            return job;
          }

          // Fetch wantlist
          const wantlist = await discogs.getUserWantlist(username, shouldYield);
          if (shouldYield()) {
            await saveJob(job);
            return job;
          }

          // Group everything they own or want by album: both lists count the same
          const albums = new Map<string, Set<number>>();
          for (const { id, masterId } of [...collection.items, ...wantlist.items]) {
            const album = albumKey(id, masterId);
            let pressings = albums.get(album);
            if (!pressings) albums.set(album, (pressings = new Set()));
            pressings.add(id);
          }

          // Which seed albums they have, in any pressing, plus the seeds they were found through
          const linkedSeeds = job.candidateUsers[username];
          if (!linkedSeeds) {
            console.warn(`[Analyze] User ${username} is missing from candidateUsers`);
          }
          const shared = new Set<string>();
          for (const seedId of linkedSeeds ?? []) {
            const album = job.seedInfo[seedId]?.album;
            if (album) shared.add(album);
          }
          for (const album of seedAlbums.keys()) {
            if (albums.has(album)) shared.add(album);
          }

          // A collection cut short by the page cap can hide seeds: check the missing ones directly
          if (collection.capped) {
            for (const [seedId, { album }] of Object.entries(job.seedInfo)) {
              if (shared.has(album)) continue;
              if (shouldYield()) {
                await saveJob(job);
                return job;
              }
              if (await discogs.ownsRelease(username, Number(seedId))) shared.add(album);
            }
            if (shouldYield()) {
              await saveJob(job);
              return job;
            }
          }

          // Match strength: shared seed albums weighted by rarity, over a gentle size penalty
          const overlap = shared.size;
          let seedScore = 0;
          for (const album of shared) seedScore += seedAlbums.get(album) ?? 0;
          const match = round3(seedScore / sizePenalty(collection.total + wantlist.total));
          job.collectorMatches[username] = { overlap, match };
          console.log(`[Analyze] User ${username}: has ${overlap} of your seed albums (match ${match}), contributing to their ${albums.size} albums`);

          for (const [album, pressings] of albums) {
            if (seedAlbums.has(album)) continue;
            if (excludedAlbums.has(album) || [...pressings].some((id) => excludedReleases.has(String(id)))) {
              excludedCount++;
              continue;
            }

            let rec = job.rawRecommendations[album];
            if (!rec) {
              rec = job.rawRecommendations[album] = {
                weightedSupport: 0,
                bestCollectorOverlap: 0,
                tasteTwinSupport: 0,
                pressings: {},
              };
            }

            rec.weightedSupport = round3(rec.weightedSupport + match);
            rec.bestCollectorOverlap = Math.max(rec.bestCollectorOverlap, overlap);
            if (overlap >= 3) {
              rec.tasteTwinSupport = round3(rec.tasteTwinSupport + match);
            }
            for (const id of pressings) {
              rec.pressings[id] = (rec.pressings[id] ?? 0) + 1;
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
        console.log(`[Phase 2] Skipped ${excludedCount} excluded albums across ${job.processedUsers.length} collectors`);
      }
      console.log(`[Analyze] ${Object.keys(job.rawRecommendations).length} unique albums found across ${job.processedUsers.length} users (weighted by match strength)`);

      // collectorMatches is kept: every scoring continuation re-runs the taste-twin
      // pre-filter, which needs each collector's seed overlap, and scoring resumes by
      // position in that filtered list, so its input must stay the same until the end.
      job.status = 'filtering';

      // Checkpoint at phase transition
      await saveJob(job);
    }

    // Phase 3: Scoring & Filtering
    if (job.status === 'filtering') {
      job.progress.phase = 'Scoring recommendations...';
      job.progress.currentStep = 0;

      const { preFiltered, tasteTwinThreshold } = tasteTwinPreFilter(
        job.rawRecommendations,
        job.collectorMatches,
      );
      job.chosenTasteTwinThreshold = tasteTwinThreshold;

      const { scored, complete } = await scoreByRarity(
        preFiltered,
        discogs,
        job,
        shouldYield,
      );

      if (!complete) {
        await saveJob(job);
        return job;
      }

      // Sort by discovery score descending
      scored.sort((a, b) => b.discoveryScore - a.discoveryScore);

      // Keep the top results by lift score
      const finalResults = scored.slice(0, MAX_RESULTS);

      job.results = finalResults.map((r, index) => ({
        releaseId: r.releaseId,
        masterId: r.masterId,
        supportCount: r.supportCount,
        discoveryScore: r.discoveryScore,
        globalOwners: r.globalOwners,
        bestCollectorOverlap: r.bestCollectorOverlap,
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
        console.log(`  Release ${r.releaseId}: overlap=${r.bestCollectorOverlap}, owners=${r.globalOwners}, lift=${r.discoveryScore?.toFixed(4)}${r.bestCollectorOverlap && r.bestCollectorOverlap >= 5 ? ' — Taste twin pick' : r.bestCollectorOverlap && r.bestCollectorOverlap >= 3 ? ' — Strong match' : ''}${r.globalOwners != null && r.globalOwners > 0 && r.globalOwners <= 50 ? ', Rare find' : ''}`);
      });
    }
  } catch (err) {
    job.status = 'error';
    console.error('[ProcessJob] Unhandled error:', err);
    job.error = 'An error occurred while processing your request. Please try again.';
  }

  // Checkpoint the finished (or failed) job. A finished job's working data is dropped
  // here, so this save is small even if the failure was a checkpoint that was too big.
  await saveJob(job);
  return job;
}
