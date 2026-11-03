'use client';

import { useState, useEffect } from 'react';
import { Search, Users, Disc3 } from 'lucide-react';
import { JobProgress, JobStats } from '@/lib/types';

interface ProgressTrackerProps {
  progress: JobProgress;
  status: string;
  stats: JobStats;
}

type PhaseIndex = 0 | 1 | 2;

function getPhaseIndex(status: string): PhaseIndex {
  switch (status) {
    case 'harvesting':
      return 0;
    case 'analyzing':
      return 1;
    case 'filtering':
    case 'complete':
      return 2;
    default:
      return 0;
  }
}

function getPhaseProgress(status: string, progress: JobProgress): number {
  if (status === 'complete') return 100;
  if (progress.totalSteps === 0) return 0;
  return Math.round((progress.currentStep / progress.totalSteps) * 100);
}

const phaseLabels = ['Harvesting', 'Analysing', 'Scoring'] as const;

function PhaseBar({ status, progress }: { status: string; progress: JobProgress }) {
  const activePhase = getPhaseIndex(status);
  const pct = getPhaseProgress(status, progress);
  const isPending = status === 'pending' || status === 'submitting';
  const isComplete = status === 'complete';

  return (
    <div className="space-y-3">
      <div className="flex gap-1.5">
        {[0, 1, 2].map((i) => {
          const completed = isComplete || i < activePhase;
          const active = !isComplete && i === activePhase;
          const showShimmer = isPending && i === 0;

          return (
            <div key={i} className="relative h-1.5 flex-1 overflow-hidden rounded-full bg-line">
              {completed && <div className="h-full w-full rounded-full bg-accent" />}
              {active && !isPending && (
                <div
                  className="h-full rounded-full bg-accent transition-all duration-500 ease-out"
                  style={{ width: `${pct}%` }}
                />
              )}
              {showShimmer && <div className="absolute inset-0 animate-shimmer rounded-full" />}
            </div>
          );
        })}
      </div>
      <div className="flex gap-1.5">
        {phaseLabels.map((label, i) => {
          const completed = isComplete || i < activePhase;
          const active = !isComplete && i === activePhase;

          return (
            <div key={label} className="flex-1">
              <span
                className={`font-mono text-[11px] uppercase tracking-[0.08em] ${
                  active ? 'font-medium text-accent' : completed ? 'text-muted' : 'text-subtle'
                }`}
              >
                {String(i + 1).padStart(2, '0')} {label}
                {completed && !isComplete ? ' ✓' : ''}
              </span>
            </div>
          );
        })}
      </div>
    </div>
  );
}

function ActionText({ status, progress }: { status: string; progress: JobProgress }) {
  const isPending = status === 'pending' || status === 'submitting';

  let primary: string;
  let secondary: string;

  if (isPending) {
    primary = 'Starting up...';
    secondary = 'Connecting to Discogs and preparing your search';
  } else if (status === 'harvesting') {
    primary = 'Finding similar collectors...';
    secondary = progress.totalSteps > 0
      ? `Scanning release ${progress.currentStep} of ${progress.totalSteps}`
      : progress.detail || 'Scanning seed releases';
  } else if (status === 'analyzing') {
    primary = 'Analysing collections...';
    secondary = progress.totalSteps > 0
      ? `Processing collector ${progress.currentStep} of ${progress.totalSteps}`
      : progress.detail || 'Processing collectors';
  } else if (status === 'filtering') {
    primary = 'Scoring recommendations by rarity...';
    secondary = progress.totalSteps > 0
      ? `Scoring release ${progress.currentStep} of ${progress.totalSteps}`
      : progress.detail || 'Scoring candidates';
  } else {
    primary = progress.phase || 'Working...';
    secondary = progress.detail || '';
  }

  // When the detail line changes, fade the old text out before showing the new one
  const [displayed, setDisplayed] = useState(secondary);
  const fading = displayed !== secondary;

  useEffect(() => {
    if (!fading) return;
    const timer = setTimeout(() => setDisplayed(secondary), 150);
    return () => clearTimeout(timer);
  }, [fading, secondary]);

  return (
    <div className="space-y-1.5">
      <p className="text-2xl font-bold tracking-[-0.02em]">{primary}</p>
      <p
        className="font-mono text-sm text-muted transition-opacity duration-300"
        style={{ opacity: fading ? 0 : 1 }}
      >
        {displayed}
      </p>
    </div>
  );
}

interface StatPill {
  key: string;
  icon: React.ReactNode;
  label: string;
}

function LiveStats({ status, stats }: { status: string; stats: JobStats }) {
  const pills: StatPill[] = [];
  const iconClass = 'h-3.5 w-3.5 text-subtle';

  if (stats.totalCandidateUsers > 0) {
    pills.push({
      key: 'collectors',
      icon: <Search className={iconClass} aria-hidden="true" />,
      label: `${stats.totalCandidateUsers} collectors found`,
    });
  }

  if (stats.processedUsers > 0 && (status === 'analyzing' || status === 'filtering' || status === 'complete')) {
    pills.push({
      key: 'analysed',
      icon: <Users className={iconClass} aria-hidden="true" />,
      label: `${stats.processedUsers} collectors analysed`,
    });
  }

  if (stats.totalRecommendations > 0) {
    pills.push({
      key: 'records',
      icon: <Disc3 className={iconClass} aria-hidden="true" />,
      label: `${stats.totalRecommendations.toLocaleString('en-GB')} records scanned`,
    });
  }

  if (pills.length === 0) return null;

  return (
    <div className="flex flex-wrap gap-2.5">
      {pills.map((pill) => (
        <span
          key={pill.key}
          className="flex items-center gap-2 rounded-full border border-line bg-ground px-3 py-1.5 font-mono text-xs text-muted"
          style={{ animation: 'fadeScaleIn 300ms ease-out' }}
        >
          {pill.icon}
          {pill.label}
        </span>
      ))}
    </div>
  );
}

export default function ProgressTracker({ progress, status, stats }: ProgressTrackerProps) {
  return (
    <section aria-label="Search progress" className="space-y-7 rounded-2xl border border-line bg-surface p-6 sm:p-8">
      <PhaseBar status={status} progress={progress} />
      <ActionText status={status} progress={progress} />
      <LiveStats status={status} stats={stats} />
    </section>
  );
}
