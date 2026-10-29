'use client';

import { useState, useCallback, useRef, useEffect } from 'react';
import SeedInput from '@/components/SeedInput';
import ParameterControls from '@/components/ParameterControls';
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
  savedAt: number;
}

const STORAGE_KEY = 'vinyl-discover-session';
const MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000; // 7 days

function sleep(ms: number) {
  return new Promise((r) => setTimeout(r, ms));
}

export default function Home() {
  const [appState, setAppState] = useState<AppState>('idle');
  const [smart, setSmart] = useState(true);
  const [minSharedSeeds, setMinSharedSeeds] = useState(1);
  const [chosenMinSharedSeeds, setChosenMinSharedSeeds] = useState<number | undefined>();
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
  const abortRef = useRef<AbortController | null>(null);
  const isContinueRunning = useRef(false);

  // Iterative refinement state
  const [originalSeeds, setOriginalSeeds] = useState<number[]>([]);
  const [heartedIds, setHeartedIds] = useState<Set<number>>(new Set());
  const [seenReleaseIds, setSeenReleaseIds] = useState<Set<number>>(new Set());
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
      savedAt: Date.now(),
    };
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(session));
    } catch {
      // localStorage full or unavailable — silently fail
    }
  }, [results, heartedIds, originalSeeds, round, seenReleaseIds]);

  const clearSession = useCallback(() => {
    localStorage.removeItem(STORAGE_KEY);
    setShowRestoreBanner(false);
    setResults([]);
    setOriginalSeeds([]);
    setHeartedIds(new Set());
    setSeenReleaseIds(new Set());
    setRound(1);
    setAppState('idle');
  }, []);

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

  const runJob = useCallback(async (seeds: number[], excludeReleaseIds?: number[]) => {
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
    setChosenMinSharedSeeds(undefined);
    setChosenTasteTwinThreshold(undefined);
    isContinueRunning.current = false;

    try {
      // 1. Create job
      const createRes = await fetch('/api/jobs', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          seeds,
          config: smart
            ? { smart: true, resultLimit: 650 }
            : { smart: false, minSharedSeeds, resultLimit: 100 },
          excludeReleaseIds,
        }),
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
          setTotalCollectors(status.progress.totalSteps);
          setChosenMinSharedSeeds(status.chosenMinSharedSeeds);
          setChosenTasteTwinThreshold(status.chosenTasteTwinThreshold);

          // Brief pause so user sees completion state
          setAppState('completing');
          await sleep(1500);

          setResults(status.results);

          // Track all result release IDs as seen
          setSeenReleaseIds((prev) => {
            const next = new Set(prev);
            for (const r of status.results) {
              next.add(r.releaseId);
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
  }, [smart, minSharedSeeds]);

  const handleInitialSubmit = useCallback((seeds: number[]) => {
    localStorage.removeItem(STORAGE_KEY);
    setShowRestoreBanner(false);
    setOriginalSeeds(seeds);
    setHeartedIds(new Set());
    setSeenReleaseIds(new Set());
    setRound(1);
    runJob(seeds);
  }, [runJob]);

  const generateMore = useCallback(() => {
    const newSeeds = [...originalSeeds, ...heartedIds];
    const excludeIds = [...seenReleaseIds];

    setRound((prev) => prev + 1);
    runJob(newSeeds, excludeIds);
  }, [originalSeeds, heartedIds, seenReleaseIds, runJob]);

  const isProcessing = appState === 'submitting' || appState === 'processing' || appState === 'completing';
  const showProgress = isProcessing;
  const showResults = results.length > 0 && !isProcessing;

  // Map appState to the status string ProgressTracker expects (must be the job status enum, not phase text)
  const progressStatus = appState === 'submitting' ? 'pending' : jobStatus;

  return (
    <div className="mx-auto max-w-5xl px-4 py-12">
      <header className="mb-12">
        <h1 className="text-2xl font-semibold text-zinc-50">Vinyl Discover</h1>
        <p className="mt-1 text-sm text-zinc-500">
          Find new records based on what collectors with similar taste own.
        </p>
      </header>

      <div className="space-y-8">
        {/* Input section */}
        <section className="grid gap-6 md:grid-cols-2">
          <SeedInput onSubmit={handleInitialSubmit} disabled={isProcessing || appState === 'enriching'} />
          <ParameterControls
            smart={smart}
            onSmartChange={setSmart}
            minSharedSeeds={minSharedSeeds}
            onMinSharedSeedsChange={setMinSharedSeeds}
            disabled={isProcessing || appState === 'enriching'}
          />
        </section>

        {/* How it works — visible only on idle */}
        {appState === 'idle' && <HowItWorks />}

        {/* Progress */}
        {showProgress && (
          <ProgressTracker
            progress={progress}
            status={appState === 'completing' ? 'complete' : progressStatus}
            stats={stats}
          />
        )}

        {/* Enrichment banner */}
        {appState === 'enriching' && (
          <p className="py-2 text-center text-xs text-zinc-500">
            Loading artwork and details...
          </p>
        )}

        {/* Error */}
        {appState === 'error' && (
          <div className="rounded-lg border border-red-900 bg-red-950/50 p-4 text-sm text-red-400">
            {error}
          </div>
        )}

        {/* Restore banner */}
        {showRestoreBanner && showResults && (
          <div className="flex items-center justify-between rounded-md border border-zinc-800 bg-zinc-900 px-4 py-3 text-sm">
            <p className="text-zinc-300">
              Restored your session from {restoredDate} — {results.length} recommendation{results.length !== 1 ? 's' : ''}, {heartedIds.size} favourite{heartedIds.size !== 1 ? 's' : ''}
            </p>
            <div className="flex gap-2">
              <button
                onClick={() => setShowRestoreBanner(false)}
                className="rounded-md bg-zinc-800 px-3 py-1 text-xs font-medium text-zinc-300 hover:bg-zinc-700"
              >
                Continue
              </button>
              <button
                onClick={clearSession}
                className="rounded-md bg-zinc-800 px-3 py-1 text-xs font-medium text-zinc-400 hover:bg-zinc-700 hover:text-zinc-200"
              >
                Start Fresh
              </button>
            </div>
          </div>
        )}

        {/* Exclusion size warning */}
        {seenReleaseIds.size > 5000 && showResults && (
          <p className="text-xs text-amber-400">
            You&apos;ve explored a lot! Results may be limited.
          </p>
        )}

        {/* Results */}
        {showResults && (
          <ResultsGrid
            results={results}
            totalCollectors={totalCollectors}
            chosenMinSharedSeeds={chosenMinSharedSeeds}
            chosenTasteTwinThreshold={chosenTasteTwinThreshold}
            heartedIds={heartedIds}
            onToggleHeart={toggleHeart}
            round={round}
            originalSeedCount={originalSeeds.length}
            onGenerateMore={generateMore}
            isGenerating={isProcessing || appState === 'enriching'}
            seeds={originalSeeds}
          />
        )}

        {/* Empty state */}
        {appState === 'complete' && results.length === 0 && (
          <div className="rounded-lg border border-zinc-800 bg-zinc-900 p-8 text-center">
            <p className="text-sm text-zinc-400">
              No recommendations found. Try lowering the minimum shared seeds or adding more seed records.
            </p>
          </div>
        )}
      </div>
    </div>
  );
}
