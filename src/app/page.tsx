'use client';

import { useState, useCallback, useRef, useEffect } from 'react';
import { Disc } from 'lucide-react';
import SeedInput from '@/components/SeedInput';
import SeedSummary from '@/components/SeedSummary';
import ProgressTracker from '@/components/ProgressTracker';
import ResultsGrid from '@/components/ResultsGrid';
import HowItWorks from '@/components/HowItWorks';
import { JobProgress, JobStats, JobState, Recommendation, JobStatusResponse } from '@/lib/types';

type AppState = 'idle' | 'submitting' | 'processing' | 'completing' | 'enriching' | 'complete' | 'error';

interface SavedSession {
  seeds: number[];
  results: Recommendation[];
  round: number;
  heartedIds: number[];
  seenReleaseIds: number[];
  seenMasterIds?: number[];
  totalCollectors?: number;
  tasteTwinThreshold?: number;
  savedAt: number;
}

const STORAGE_KEY = 'vinyl-discover-session';
const MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000; // 7 days

function sleep(ms: number) {
  return new Promise((r) => setTimeout(r, ms));
}

function plural(count: number, word: string): string {
  return `${count} ${word}${count !== 1 ? 's' : ''}`;
}

export default function Home() {
  const [appState, setAppState] = useState<AppState>('idle');
  const [chosenTasteTwinThreshold, setChosenTasteTwinThreshold] = useState<number | undefined>();
  const [progress, setProgress] = useState<JobProgress>({
    phase: '',
    currentStep: 0,
    totalSteps: 0,
    detail: '',
  });
  const [stats, setStats] = useState<JobStats>({
    totalCandidateUsers: 0,
    processedUsers: 0,
    totalRecommendations: 0,
  });
  const [results, setResults] = useState<Recommendation[]>([]);
  const [totalCollectors, setTotalCollectors] = useState(0);
  const [jobStatus, setJobStatus] = useState<JobState['status']>('pending');
  const [error, setError] = useState('');
  const [editingSeeds, setEditingSeeds] = useState(false);
  const abortRef = useRef<AbortController | null>(null);
  const isContinueRunning = useRef(false);

  // Iterative refinement state
  const [originalSeeds, setOriginalSeeds] = useState<number[]>([]);
  const [heartedIds, setHeartedIds] = useState<Set<number>>(new Set());
  const [seenReleaseIds, setSeenReleaseIds] = useState<Set<number>>(new Set());
  const [seenMasterIds, setSeenMasterIds] = useState<Set<number>>(new Set());
  const [round, setRound] = useState(1);
  const [showRestoreBanner, setShowRestoreBanner] = useState(false);
  const [restoredDate, setRestoredDate] = useState<string>('');

  // Abort any in-flight polling when the component unmounts
  useEffect(() => {
    return () => {
      abortRef.current?.abort();
    };
  }, []);

  // Load saved session on mount
  useEffect(() => {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return;
      const session: SavedSession = JSON.parse(raw);
      if (Date.now() - session.savedAt > MAX_AGE_MS) {
        localStorage.removeItem(STORAGE_KEY);
        return;
      }
      setOriginalSeeds(session.seeds);
      setResults(session.results);
      setRound(session.round);
      setHeartedIds(new Set(session.heartedIds));
      setSeenReleaseIds(new Set(session.seenReleaseIds));
      setSeenMasterIds(new Set(session.seenMasterIds ?? []));
      setTotalCollectors(session.totalCollectors ?? 0);
      setChosenTasteTwinThreshold(session.tasteTwinThreshold);
      setRestoredDate(
        new Date(session.savedAt).toLocaleDateString('en-GB', {
          day: 'numeric',
          month: 'long',
        })
      );
      setAppState('complete');
      setShowRestoreBanner(true);
    } catch {
      // Corrupted data — ignore
    }
  }, []);

  // Save session whenever results or hearts change
  useEffect(() => {
    if (results.length === 0) return;
    const session: SavedSession = {
      seeds: originalSeeds,
      results,
      round,
      heartedIds: [...heartedIds],
      seenReleaseIds: [...seenReleaseIds],
      seenMasterIds: [...seenMasterIds],
      totalCollectors,
      tasteTwinThreshold: chosenTasteTwinThreshold,
      savedAt: Date.now(),
    };
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(session));
    } catch {
      // localStorage full or unavailable — silently fail
    }
  }, [results, heartedIds, originalSeeds, round, seenReleaseIds, seenMasterIds, totalCollectors, chosenTasteTwinThreshold]);

  const clearSession = useCallback(() => {
    localStorage.removeItem(STORAGE_KEY);
    setShowRestoreBanner(false);
    setResults([]);
    setOriginalSeeds([]);
    setHeartedIds(new Set());
    setSeenReleaseIds(new Set());
    setSeenMasterIds(new Set());
    setRound(1);
    setAppState('idle');
  }, []);

  // Cancel any search in progress and go back to the start screen
  const startNewSearch = useCallback(() => {
    abortRef.current?.abort();
    setEditingSeeds(false);
    setError('');
    clearSession();
  }, [clearSession]);

  const toggleHeart = useCallback((releaseId: number) => {
    setHeartedIds((prev) => {
      const next = new Set(prev);
      if (next.has(releaseId)) {
        next.delete(releaseId);
      } else {
        next.add(releaseId);
      }
      return next;
    });
  }, []);

  const runJob = useCallback(async (seeds: number[], excludeReleaseIds?: number[], excludeMasterIds?: number[]) => {
    // Abort any previous in-flight job
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    const { signal } = controller;

    setAppState('submitting');
    setError('');
    setResults([]);
    setJobStatus('pending');
    setStats({ totalCandidateUsers: 0, processedUsers: 0, totalRecommendations: 0 });
    setChosenTasteTwinThreshold(undefined);
    isContinueRunning.current = false;

    try {
      // 1. Create job
      const createRes = await fetch('/api/jobs', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ seeds, excludeReleaseIds, excludeMasterIds }),
        signal,
      });

      if (!createRes.ok) {
        const err = await createRes.json();
        throw new Error(err.error || 'Failed to create job');
      }

      const { jobId } = await createRes.json();
      setAppState('processing');

      // 2. Poll + continue loop
      while (true) {
        const statusRes = await fetch(`/api/jobs/${jobId}`, { signal });
        if (!statusRes.ok) throw new Error('Failed to fetch job status');

        const status: JobStatusResponse = await statusRes.json();
        setStats(status.stats);
        setJobStatus(status.status);

        if (status.status === 'complete') {
          setProgress(status.progress);
          setTotalCollectors(status.stats.processedUsers);
          setChosenTasteTwinThreshold(status.chosenTasteTwinThreshold);

          // Brief pause so user sees completion state
          setAppState('completing');
          await sleep(1500);

          setResults(status.results);

          // Track all results as seen, by release and by album
          setSeenReleaseIds((prev) => {
            const next = new Set(prev);
            for (const r of status.results) {
              next.add(r.releaseId);
            }
            return next;
          });
          setSeenMasterIds((prev) => {
            const next = new Set(prev);
            for (const r of status.results) {
              if (r.masterId) next.add(r.masterId);
            }
            return next;
          });

          break;
        }

        if (status.status === 'error') {
          throw new Error(status.error || 'Job failed');
        }

        setProgress(status.progress);

        if (status.needsContinuation && !isContinueRunning.current) {
          isContinueRunning.current = true;
          fetch(`/api/jobs/${jobId}/continue`, { method: 'POST', signal })
            .then(() => {
              isContinueRunning.current = false;
            })
            .catch((err) => {
              isContinueRunning.current = false;
              // Network errors are non-fatal — next poll cycle will retry
              if (err.name !== 'AbortError') {
                console.warn('continue request failed, will retry:', err);
              }
            });
        }

        await sleep(3000);
      }

      // 3. Enrich results in batches
      setAppState('enriching');
      const statusRes = await fetch(`/api/jobs/${jobId}`, { signal });
      const finalStatus: JobStatusResponse = await statusRes.json();
      const totalResults = finalStatus.results.length;

      for (let i = 0; i < totalResults; i += 10) {
        const enrichRes = await fetch(`/api/jobs/${jobId}/enrich`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ startIndex: i, batchSize: 10 }),
          signal,
        });

        if (enrichRes.ok) {
          const data = await enrichRes.json();
          setResults([...data.results]);
        }
      }

      setAppState('complete');
    } catch (err) {
      if (signal.aborted) return; // Component unmounted or new job started — discard silently
      setError(err instanceof Error ? err.message : 'Something went wrong');
      setAppState('error');
    }
  }, []);

  const handleInitialSubmit = useCallback((seeds: number[]) => {
    localStorage.removeItem(STORAGE_KEY);
    setShowRestoreBanner(false);
    setEditingSeeds(false);
    setOriginalSeeds(seeds);
    setHeartedIds(new Set());
    setSeenReleaseIds(new Set());
    setSeenMasterIds(new Set());
    setRound(1);
    runJob(seeds);
  }, [runJob]);

  const generateMore = useCallback(() => {
    const newSeeds = [...originalSeeds, ...heartedIds];

    setRound((prev) => prev + 1);
    runJob(newSeeds, [...seenReleaseIds], [...seenMasterIds]);
  }, [originalSeeds, heartedIds, seenReleaseIds, seenMasterIds, runJob]);

  const isProcessing = appState === 'submitting' || appState === 'processing' || appState === 'completing';
  const showStart = appState === 'idle';
  const showResults = results.length > 0 && !isProcessing;

  // Map appState to the status string ProgressTracker expects (must be the job status enum, not phase text)
  const progressStatus = appState === 'submitting' ? 'pending' : jobStatus;

  return (
    <div className="min-h-screen">
      <header className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-4 px-5 py-6 sm:px-10 sm:py-7">
        <div className="flex items-center gap-3">
          <Disc className="h-7 w-7" aria-hidden="true" />
          <span className="text-lg font-bold tracking-[-0.01em]">Vinyl Discover</span>
        </div>
        {!showStart && (
          <button
            type="button"
            onClick={startNewSearch}
            className="min-h-11 rounded-full border border-line-strong px-5 text-[15px] font-medium transition-colors hover:border-muted"
          >
            New search
          </button>
        )}
      </header>

      <main className="mx-auto max-w-7xl px-5 pb-24 sm:px-10">
        {showStart ? (
          <div className="flex flex-wrap items-start gap-14 pt-2 sm:pt-8">
            <section className="flex min-w-0 flex-[999_1_560px] flex-col gap-7">
              <h1 className="max-w-[820px] text-[40px] font-bold leading-[1.02] tracking-[-0.035em] sm:text-[56px] lg:text-[64px]">
                Dig through the crates of collectors who share your taste.
              </h1>
              <p className="max-w-[600px] text-lg leading-relaxed text-muted">
                Paste the records you love. We find the Discogs collectors who own them too, then bring the rare
                records in their collections to the top.
              </p>
              <SeedInput onSubmit={handleInitialSubmit} />
            </section>
            <HowItWorks />
          </div>
        ) : (
          <div className="flex flex-col gap-6">
            {editingSeeds ? (
              <SeedInput
                initialSeeds={originalSeeds}
                onSubmit={handleInitialSubmit}
                onCancel={() => setEditingSeeds(false)}
              />
            ) : (
              <SeedSummary seeds={originalSeeds} onEdit={() => setEditingSeeds(true)} />
            )}

            {/* Restore banner */}
            {showRestoreBanner && showResults && (
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-line bg-surface px-4 py-3 text-sm">
                <p className="text-muted">
                  Restored your session from {restoredDate}: {plural(results.length, 'recommendation')},{' '}
                  {plural(heartedIds.size, 'favourite')}
                </p>
                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={() => setShowRestoreBanner(false)}
                    className="min-h-10 rounded-lg border border-line-strong px-3.5 font-medium transition-colors hover:border-muted"
                  >
                    Continue
                  </button>
                  <button
                    type="button"
                    onClick={startNewSearch}
                    className="min-h-10 rounded-lg px-3.5 font-medium text-muted transition-colors hover:text-ink"
                  >
                    Start fresh
                  </button>
                </div>
              </div>
            )}

            {/* Progress */}
            {isProcessing && (
              <ProgressTracker
                progress={progress}
                status={appState === 'completing' ? 'complete' : progressStatus}
                stats={stats}
              />
            )}

            {/* Enrichment note */}
            {appState === 'enriching' && (
              <p className="font-mono text-xs text-subtle">Loading artwork and details…</p>
            )}

            {/* Error */}
            {appState === 'error' && (
              <div role="alert" className="rounded-xl border border-danger/40 bg-danger/10 p-4 text-sm text-danger">
                {error}
              </div>
            )}

            {/* Exclusion size warning */}
            {seenReleaseIds.size > 5000 && showResults && (
              <p className="font-mono text-xs text-amber">You&apos;ve explored a lot! Results may be limited.</p>
            )}

            {/* Results */}
            {showResults && (
              <ResultsGrid
                results={results}
                totalCollectors={totalCollectors}
                chosenTasteTwinThreshold={chosenTasteTwinThreshold}
                heartedIds={heartedIds}
                onToggleHeart={toggleHeart}
                round={round}
                originalSeedCount={originalSeeds.length}
                onGenerateMore={generateMore}
                isGenerating={appState === 'enriching'}
                seeds={originalSeeds}
              />
            )}

            {/* Empty state */}
            {appState === 'complete' && results.length === 0 && (
              <div className="rounded-xl border border-line bg-surface p-8 text-center text-sm text-muted">
                No recommendations this time. Try adding more seed records, or different ones.
              </div>
            )}
          </div>
        )}
      </main>
    </div>
  );
}
