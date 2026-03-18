'use client';

import { useState, useEffect, useRef } from 'react';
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
    <div className="space-y-2">
      <div className="flex gap-1">
        {[0, 1, 2].map((i) => {
          const completed = isComplete || i < activePhase;
          const active = !isComplete && i === activePhase;
          const showShimmer = isPending && i === 0;

          return (
            <div key={i} className="relative h-2 flex-1 overflow-hidden rounded-full bg-zinc-800">
              {completed && (
                <div className="h-full w-full rounded-full bg-violet-500" />
              )}
              {active && !isPending && (
                <div
                  className="h-full rounded-full bg-violet-500 transition-all duration-500 ease-out"
                  style={{ width: `${pct}%` }}
                />
              )}
              {showShimmer && (
                <div className="absolute inset-0 animate-shimmer rounded-full" />
              )}
            </div>
          );
        })}
      </div>
      <div className="flex gap-1">
        {phaseLabels.map((label, i) => {
          const completed = isComplete || i < activePhase;
          const active = !isComplete && i === activePhase;

          return (
            <div key={label} className="flex-1 text-center">
              <span
                className={`text-xs ${
                  active
                    ? 'font-medium text-violet-400'
                    : completed
                      ? 'text-zinc-400'
                      : 'text-zinc-500'
                }`}
              >
                {completed && !isComplete ? '✓ ' : ''}{label}
              </span>
            </div>
          );
        })}
      </div>
    </div>
  );
}

function ActionText({ status, progress }: { status: string; progress: JobProgress }) {
  const [visible, setVisible] = useState(true);
  const prevDetail = useRef(progress.detail);

  useEffect(() => {
    if (prevDetail.current !== progress.detail) {
      setVisible(false);
      const timer = setTimeout(() => {
        prevDetail.current = progress.detail;
        setVisible(true);
      }, 150);
      return () => clearTimeout(timer);
    }
  }, [progress.detail]);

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

  return (
    <div className="space-y-1 text-center">
      <p className="text-lg font-medium text-zinc-100">{primary}</p>
      <p
        className="text-sm text-zinc-400 transition-opacity duration-300"
        style={{ opacity: visible ? 1 : 0 }}
      >
        {visible ? secondary : prevDetail.current}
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
  const iconClass = 'w-3 h-3 text-zinc-500';

  if (stats.totalCandidateUsers > 0) {
    pills.push({
      key: 'collectors',
      icon: <Search className={iconClass} />,
      label: `${stats.totalCandidateUsers} collectors found`,
    });
  }

  if (stats.processedUsers > 0 && (status === 'analyzing' || status === 'filtering' || status === 'complete')) {
    pills.push({
      key: 'analysed',
      icon: <Users className={iconClass} />,
      label: `${stats.processedUsers} collectors analysed`,
    });
  }

  if (stats.totalRecommendations > 0) {
    pills.push({
      key: 'records',
      icon: <Disc3 className={iconClass} />,
      label: `${stats.totalRecommendations} records scanned`,
    });
  }

  if (pills.length === 0) return null;

  return (
    <div className="flex flex-wrap justify-center gap-3">
      {pills.map((pill) => (
        <span
          key={pill.key}
          className="flex items-center gap-1.5 rounded-full border border-zinc-800 bg-zinc-900 px-3 py-1 text-xs text-zinc-400 transition-all duration-300"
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
    <div className="space-y-6 py-8">
      <PhaseBar status={status} progress={progress} />
      <ActionText status={status} progress={progress} />
      <LiveStats status={status} stats={stats} />
    </div>
  );
}
