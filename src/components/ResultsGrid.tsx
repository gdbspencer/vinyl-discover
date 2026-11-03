'use client';

import { useState, useCallback } from 'react';
import { Download, Heart } from 'lucide-react';
import { Recommendation } from '@/lib/types';
import { generateResultsHtml } from '@/lib/exportHtml';
import ResultCard from './ResultCard';

interface ResultsGridProps {
  results: Recommendation[];
  totalCollectors: number;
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

const sortOptions: { key: SortKey; label: string }[] = [
  { key: 'discovery', label: 'Discovery' },
  { key: 'support', label: 'Collectors' },
  { key: 'year', label: 'Year' },
  { key: 'artist', label: 'Artist' },
];

function plural(count: number, word: string): string {
  return `${count} ${word}${count !== 1 ? 's' : ''}`;
}

export default function ResultsGrid({
  results,
  totalCollectors,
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

  let summary: string;
  if (round > 1) {
    summary = `Round ${round}, based on ${plural(originalSeedCount, 'seed record')} and ${plural(heartedCount, 'favourite')}.`;
  } else {
    const ranked = hasDiscoveryScores ? 'ranked by discovery score' : 'ranked by how many collectors own them';
    summary = totalCollectors > 0 ? `From ${plural(totalCollectors, 'collector')}, ${ranked}.` : `${ranked[0].toUpperCase()}${ranked.slice(1)}.`;
    if (chosenTasteTwinThreshold != null && chosenTasteTwinThreshold > 1) {
      summary += ` Taste twins share ${chosenTasteTwinThreshold}+ of your records.`;
    }
  }

  return (
    <section aria-labelledby="results-heading" className="flex flex-col gap-6">
      <div className="flex flex-wrap items-end justify-between gap-5 pt-4">
        <div className="flex min-w-0 flex-col gap-2">
          <h1 id="results-heading" className="text-[32px] font-bold leading-[1.05] tracking-[-0.03em] sm:text-[44px]">
            {plural(results.length, 'record')} to dig through
          </h1>
          <p className="text-[15px] leading-normal text-muted">{summary}</p>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <div role="group" aria-label="Sort by" className="flex flex-wrap gap-1 rounded-full border border-line bg-surface p-1">
            {sortOptions.map(({ key, label }) => (
              <button
                key={key}
                type="button"
                onClick={() => setSortBy(key)}
                aria-pressed={sortBy === key}
                className={`min-h-9 rounded-full px-3.5 text-sm transition-colors ${
                  sortBy === key ? 'bg-accent font-bold text-ground' : 'font-medium text-muted hover:text-ink'
                }`}
              >
                {label}
              </button>
            ))}
          </div>
          <button
            type="button"
            onClick={downloadResults}
            className="inline-flex min-h-11 items-center gap-2 rounded-full border border-line-strong px-4 text-sm font-medium transition-colors hover:border-muted"
          >
            <Download className="h-4 w-4" aria-hidden="true" />
            Save list
          </button>
        </div>
      </div>

      {onGenerateMore && (
        <div
          className={`sticky top-4 z-10 flex flex-wrap items-center justify-between gap-3 rounded-xl border bg-ground py-2 pl-4 pr-2 ${
            heartedCount > 0 ? 'border-accent' : 'border-line'
          }`}
        >
          <span className="flex items-center gap-2.5 text-[15px]">
            <Heart
              className={`h-[18px] w-[18px] ${heartedCount > 0 ? 'fill-accent text-accent' : 'text-subtle'}`}
              aria-hidden="true"
            />
            {heartedCount > 0
              ? `${plural(heartedCount, 'favourite')} — find more records like them`
              : 'Heart the records you like to find more like them'}
          </span>
          <button
            type="button"
            onClick={onGenerateMore}
            disabled={heartedCount === 0 || isGenerating}
            className="min-h-11 rounded-lg bg-accent px-5 text-[15px] font-bold text-ground transition-opacity enabled:hover:opacity-90 disabled:cursor-not-allowed disabled:bg-line disabled:text-subtle"
          >
            Dig deeper
          </button>
        </div>
      )}

      <div className="grid grid-cols-2 gap-x-4 gap-y-8 pt-2 sm:grid-cols-[repeat(auto-fill,minmax(168px,1fr))] sm:gap-x-5">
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
    </section>
  );
}
