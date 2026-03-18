'use client';

import { useState } from 'react';
import { Recommendation } from '@/lib/types';
import ResultCard from './ResultCard';

interface ResultsGridProps {
  results: Recommendation[];
  totalCollectors: number;
  chosenMinSharedSeeds?: number;
  chosenMinCommon?: number;
}

type SortKey = 'discovery' | 'support' | 'year' | 'artist';

export default function ResultsGrid({ results, totalCollectors, chosenMinSharedSeeds, chosenMinCommon }: ResultsGridProps) {
  const hasDiscoveryScores = results.some((r) => r.discoveryScore != null);
  const [sortBy, setSortBy] = useState<SortKey>(hasDiscoveryScores ? 'discovery' : 'support');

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
      <div className="flex items-center justify-between">
        <p className="text-sm text-zinc-400">
          {results.length} recommendation{results.length !== 1 ? 's' : ''} from {totalCollectors} similar collectors{hasDiscoveryScores ? ', ranked by discovery score' : ''}
          {chosenMinCommon != null && chosenMinSharedSeeds != null && (
            <span className="text-zinc-500 text-sm">
              {' '}(auto: min support = {chosenMinCommon}, min shared seeds = {chosenMinSharedSeeds})
            </span>
          )}
        </p>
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
      </div>

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4">
        {sorted.map((rec) => (
          <ResultCard key={rec.releaseId} rec={rec} />
        ))}
      </div>
    </div>
  );
}
