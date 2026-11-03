export interface ScoredResultEntry {
  releaseId: number;
  masterId?: number;
  supportCount: number;
  discoveryScore: number;
  globalOwners: number;
  bestCollectorOverlap?: number;
  title?: string;
  artist?: string;
  year?: number;
  genres?: string[];
  styles?: string[];
  thumb?: string;
  uri?: string;
}

export interface JobProgress {
  phase: string;
  currentStep: number;
  totalSteps: number;
  detail: string;
}

export interface SeedInfo {
  album: string;  // Album key: 'm<masterId>', or 'r<releaseId>' for a release with no master
  owners: number; // Discogs users who own the album across its pressings
}

export interface CollectorMatch {
  overlap: number; // How many seed albums the collector has (collection or wantlist)
  match: number;   // That overlap weighted by seed rarity and adjusted for collection size
}

export interface RawRecommendation {
  weightedSupport: number;
  bestCollectorOverlap: number;
  tasteTwinSupport: number;
  pressings: Record<string, number>; // Release ID → how many analysed collectors have that pressing
}

export interface JobState {
  id: string;
  status: 'pending' | 'harvesting' | 'analyzing' | 'filtering' | 'complete' | 'error';
  seeds: number[];
  progress: JobProgress;
  // Intermediate state for resumption
  seedInfo: Record<string, SeedInfo>;       // seed release ID → its album and popularity
  candidateUsers: Record<string, string[]>; // username → [seedReleaseIds they share]
  processedSeeds: number[];                 // Seeds already harvested
  processedUsers: string[];                 // Users already analyzed
  pendingUsers: string[];                   // Users still to process
  collectorMatches: Record<string, CollectorMatch>; // username → how well they match the seeds
  rawRecommendations: Record<string, RawRecommendation>; // keyed by album
  // Scoring progress (cumulative across continuations)
  scoringTotal?: number;   // Total candidates to score
  scoredCount?: number;    // How many scored so far (cumulative)
  partialScoredResults?: ScoredResultEntry[]; // Accumulated scored results across continuations
  // Smart mode chosen values
  chosenMinSharedSeeds?: number;
  chosenTasteTwinThreshold?: number;
  excludeReleaseIds: number[];  // Release IDs to exclude from results (previous rounds)
  excludeMasterIds: number[];   // Albums to exclude from results (previous rounds)
  scoringComplete: boolean;
  // Final output
  results: Recommendation[];
  error?: string;
  createdAt: number;
  updatedAt: number;
}

export interface Recommendation {
  releaseId: number;
  masterId?: number;
  supportCount: number;
  rank: number;
  discoveryScore?: number;
  globalOwners?: number;
  bestCollectorOverlap?: number;
  // Enrichment fields (populated in phase 2)
  title?: string;
  artist?: string;
  year?: number;
  genres?: string[];
  styles?: string[];
  thumbUrl?: string;
  discogsUrl?: string;
}

export interface DiscogsRelease {
  id: number;
  title: string;
  artists: { name: string }[];
  year: number;
  genres: string[];
  styles: string[];
  thumb: string;
  uri: string;
  communityHave?: number;
  masterId?: number;
}

export interface JobStats {
  totalCandidateUsers: number;
  processedUsers: number;
  totalRecommendations: number;
}

export interface JobStatusResponse {
  id: string;
  status: JobState['status'];
  progress: JobProgress;
  results: Recommendation[];
  needsContinuation: boolean;
  error?: string;
  stats: JobStats;
  chosenMinSharedSeeds?: number;
  chosenTasteTwinThreshold?: number;
}
