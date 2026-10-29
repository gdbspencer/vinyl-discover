export interface ScoredResultEntry {
  releaseId: number;
  supportCount: number;
  discoveryScore: number;
  globalOwners: number;
  title?: string;
  artist?: string;
  year?: number;
  genres?: string[];
  styles?: string[];
  thumb?: string;
  uri?: string;
}

export interface JobConfig {
  smart: boolean;
  minSharedSeeds: number;
  resultLimit: number;
}

export interface JobProgress {
  phase: string;
  currentStep: number;
  totalSteps: number;
  detail: string;
}

export interface JobState {
  id: string;
  status: 'pending' | 'harvesting' | 'analyzing' | 'filtering' | 'complete' | 'error';
  seeds: number[];
  config: JobConfig;
  progress: JobProgress;
  // Intermediate state for resumption
  candidateUsers: Record<string, string[]>; // username → [seedReleaseIds they share]
  processedSeeds: number[];                 // Seeds already harvested
  processedUsers: string[];                 // Users already analyzed
  pendingUsers: string[];                   // Users still to process
  rawRecommendations: Record<string, {
    weightedSupport: number;
    bestCollectorOverlap: number;
    tasteTwinSupport: number;
  }>;
  // Scoring progress (cumulative across continuations)
  scoringTotal?: number;   // Total candidates to score
  scoredCount?: number;    // How many scored so far (cumulative)
  partialScoredResults?: ScoredResultEntry[]; // Accumulated scored results across continuations
  // Smart mode chosen values
  chosenMinSharedSeeds?: number;
  chosenTasteTwinThreshold?: number;
  excludeReleaseIds: number[];  // Release IDs to exclude from results (previous rounds)
  scoringComplete: boolean;
  // Final output
  results: Recommendation[];
  error?: string;
  createdAt: number;
  updatedAt: number;
}

export interface Recommendation {
  releaseId: number;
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
