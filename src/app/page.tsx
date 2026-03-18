'use client';

import { useState, useCallback, useRef, useEffect } from 'react';
import SeedInput from '@/components/SeedInput';
import ParameterControls from '@/components/ParameterControls';
import ProgressTracker from '@/components/ProgressTracker';
import ResultsGrid from '@/components/ResultsGrid';
import HowItWorks from '@/components/HowItWorks';
import { JobProgress, JobStats, JobState, Recommendation, JobStatusResponse } from '@/lib/types';

type AppState = 'idle' | 'submitting' | 'processing' | 'completing' | 'enriching' | 'complete' | 'error';

function sleep(ms: number) {
  return new Promise((r) => setTimeout(r, ms));
}

export default function Home() {
  const [appState, setAppState] = useState<AppState>('idle');
  const [smart, setSmart] = useState(true);
  const [minSharedSeeds, setMinSharedSeeds] = useState(1);
  const [minCommon, setMinCommon] = useState(2);
  const [chosenMinSharedSeeds, setChosenMinSharedSeeds] = useState<number | undefined>();
  const [chosenMinCommon, setChosenMinCommon] = useState<number | undefined>();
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

  // Abort any in-flight polling when the component unmounts
  useEffect(() => {
    return () => {
      abortRef.current?.abort();
    };
  }, []);

  const runJob = useCallback(async (seeds: number[]) => {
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
    setChosenMinCommon(undefined);
    isContinueRunning.current = false;

    try {
      // 1. Create job
      const createRes = await fetch('/api/jobs', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          seeds,
          config: smart
            ? { smart: true, resultLimit: 200 }
            : { smart: false, minSharedSeeds, minCommon, resultLimit: 100 },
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
          setChosenMinCommon(status.chosenMinCommon);

          // Brief pause so user sees completion state
          setAppState('completing');
          await sleep(1500);

          setResults(status.results);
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
  }, [smart, minSharedSeeds, minCommon]);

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
          <SeedInput onSubmit={runJob} disabled={isProcessing || appState === 'enriching'} />
          <ParameterControls
            smart={smart}
            onSmartChange={setSmart}
            minSharedSeeds={minSharedSeeds}
            minCommon={minCommon}
            onMinSharedSeedsChange={setMinSharedSeeds}
            onMinCommonChange={setMinCommon}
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

        {/* Results */}
        {showResults && (
          <ResultsGrid
            results={results}
            totalCollectors={totalCollectors}
            chosenMinSharedSeeds={chosenMinSharedSeeds}
            chosenMinCommon={chosenMinCommon}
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
