'use client';

import { useState, useCallback } from 'react';
import { Recommendation } from '@/lib/types';
import { generateResultsHtml } from '@/lib/exportHtml';
import ResultCard from './ResultCard';

interface ResultsGridProps {
  results: Recommendation[];
  totalCollectors: number;
  chosenMinSharedSeeds?: number;
  chosenTasteTwinThreshold?: number;
  heartedIds: Set<number>;
  onToggleHeart: (releaseId: number) => void;
  round: number;
  originalSeedCount: number;
  onGenerateMore?: () => void;
  isGenerating?: boolean;
  seeds: number[];
}

type SortKey = 'discovery' | 'support' | 'year' | 'artist';

export default function ResultsGrid({
  results,
  totalCollectors,
  chosenMinSharedSeeds,
  chosenTasteTwinThreshold,
  heartedIds,
  onToggleHeart,
  round,
  originalSeedCount,
  onGenerateMore,
  isGenerating,
  seeds,
}: ResultsGridProps) {
  const hasDiscoveryScores = results.some((r) => r.discoveryScore != null);
  const [sortBy, setSortBy] = useState<SortKey>(hasDiscoveryScores ? 'discovery' : 'support');
  const [visitedIds, setVisitedIds] = useState<Set<number>>(new Set());

  const heartedCount = heartedIds.size;

  const downloadResults = useCallback(() => {
    const html = generateResultsHtml(results, heartedIds, seeds, round, {
      collectors: totalCollectors,
      tasteTwinThreshold: chosenTasteTwinThreshold,
    });
    const blob = new Blob([html], { type: 'text/html' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `vinyl-discover-round-${round}-${new Date().toISOString().split('T')[0]}.html`;
    a.click();
    URL.revokeObjectURL(url);
  }, [results, heartedIds, seeds, round, totalCollectors, chosenTasteTwinThreshold]);

  const sorted = [...results].sort((a, b) => {
    switch (sortBy) {
      case 'discovery': {
        const scoreDiff = (b.discoveryScore || 0) - (a.discoveryScore || 0);
        if (scoreDiff !== 0) return scoreDiff;
        return (a.globalOwners || Infinity) - (b.globalOwners || Infinity);
      }
      case 'year':
        return (b.year || 0) - (a.year || 0);
      case 'artist':
        return (a.artist || '').localeCompare(b.artist || '');
      default:
        return b.supportCount - a.supportCount;
    }
  });

  return (
    <div className="space-y-4">
      {/* Round indicator (round 2+) */}
      {round > 1 && (
        <p className="text-sm text-zinc-500">
          Round {round} — {heartedCount} favourite{heartedCount !== 1 ? 's' : ''} selected
        </p>
      )}

      {/* Generate More button */}
      {onGenerateMore && (
        <div className="sticky top-0 z-10 bg-zinc-950/90 backdrop-blur-sm py-2">
          <button
            onClick={onGenerateMore}
            disabled={heartedCount === 0 || isGenerating}
            className={`rounded-md px-4 py-2 text-sm font-medium transition-colors ${
              heartedCount > 0 && !isGenerating
                ? 'bg-violet-600 hover:bg-violet-500 text-white'
                : 'bg-zinc-800 text-zinc-500 cursor-not-allowed'
            }`}
            title={heartedCount === 0 ? 'Heart some recommendations first' : undefined}
          >
            {isGenerating
              ? 'Generating...'
              : heartedCount > 0
                ? `Generate More from ${heartedCount} Favourite${heartedCount !== 1 ? 's' : ''}`
                : 'Heart some recommendations to generate more'}
          </button>
        </div>
      )}

      <div className="flex items-center justify-between">
        <p className="text-sm text-zinc-400">
          {round > 1 ? (
            <>
              {results.length} new recommendation{results.length !== 1 ? 's' : ''} (round {round}) — based on {originalSeedCount} seed{originalSeedCount !== 1 ? 's' : ''} + {heartedCount} favourite{heartedCount !== 1 ? 's' : ''}
            </>
          ) : (
            <>
              {results.length} recommendation{results.length !== 1 ? 's' : ''} from {totalCollectors} collector{totalCollectors !== 1 ? 's' : ''}{hasDiscoveryScores ? ', ranked by discovery score' : ''}
              {chosenTasteTwinThreshold != null && (
                <span className="text-zinc-500 text-sm">
                  {' '}(taste twin threshold: {chosenTasteTwinThreshold} shared seed{chosenTasteTwinThreshold !== 1 ? 's' : ''})
                </span>
              )}
            </>
          )}
        </p>
        <div className="flex items-center gap-2">
          <div className="flex gap-1">
            {(['discovery', 'support', 'year', 'artist'] as SortKey[]).map((key) => (
              <button
                key={key}
                onClick={() => setSortBy(key)}
                className={`rounded px-2 py-1 text-xs font-medium transition-colors ${
                  sortBy === key
                    ? 'bg-violet-600 text-white'
                    : 'bg-zinc-800 text-zinc-400 hover:text-zinc-200'
                }`}
              >
                {key.charAt(0).toUpperCase() + key.slice(1)}
              </button>
            ))}
          </div>
          <button
            onClick={downloadResults}
            className="flex items-center gap-1.5 rounded-md bg-zinc-800 px-3 py-1.5 text-sm font-medium text-zinc-300 hover:bg-zinc-700"
          >
            <svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="w-4 h-4"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" x2="12" y1="15" y2="3"/></svg>
            Save Results
          </button>
        </div>
      </div>

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4">
        {sorted.map((rec) => (
          <ResultCard
            key={rec.releaseId}
            rec={rec}
            visited={visitedIds.has(rec.releaseId)}
            onVisit={() => setVisitedIds((prev) => new Set(prev).add(rec.releaseId))}
            hearted={heartedIds.has(rec.releaseId)}
            onToggleHeart={() => onToggleHeart(rec.releaseId)}
          />
        ))}
      </div>
    </div>
  );
}
