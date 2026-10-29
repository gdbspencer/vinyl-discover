'use client';

import { Heart } from 'lucide-react';
import { Recommendation } from '@/lib/types';

interface ResultCardProps {
  rec: Recommendation;
  visited?: boolean;
  onVisit?: () => void;
  hearted?: boolean;
  onToggleHeart?: () => void;
}

export default function ResultCard({ rec, visited, onVisit, hearted, onToggleHeart }: ResultCardProps) {
  const url = rec.discogsUrl || `https://www.discogs.com/release/${rec.releaseId}`;

  return (
    <a
      href={url}
      target="_blank"
      rel="noopener noreferrer"
      onClick={onVisit}
      className="group block overflow-hidden rounded-lg border border-zinc-800 bg-zinc-900 transition-colors hover:border-zinc-700"
    >
      {/* Cover art */}
      <div className="relative aspect-square w-full bg-zinc-800">
        {rec.thumbUrl ? (
          <img
            src={rec.thumbUrl}
            alt={rec.title || `Release ${rec.releaseId}`}
            className={`h-full w-full object-cover${visited ? ' opacity-50' : ''}`}
          />
        ) : (
          <div className="flex h-full w-full items-center justify-center">
            <div className="h-8 w-8 animate-pulse rounded bg-zinc-700" />
          </div>
        )}
        {visited && !hearted && (
          <span className="absolute top-2 left-2 text-xs text-zinc-600">Viewed</span>
        )}
        {onToggleHeart && (
          <button
            onClick={(e) => {
              e.stopPropagation();
              e.preventDefault();
              onToggleHeart();
            }}
            className="absolute top-2 right-2 p-1.5 rounded-full bg-zinc-900/80 hover:bg-zinc-800 transition-colors"
          >
            {hearted ? (
              <Heart className="w-5 h-5 text-red-500 fill-red-500" />
            ) : (
              <Heart className="w-5 h-5 text-zinc-600 hover:text-red-400 transition-colors" />
            )}
          </button>
        )}
      </div>

      {/* Info */}
      <div className="p-3">
        <p className={`truncate text-sm font-semibold ${visited ? 'text-zinc-500' : 'text-zinc-50'}`}>
          {rec.title || `Release ${rec.releaseId}`}
        </p>
        {rec.artist && (
          <p className="mt-0.5 truncate text-xs text-zinc-400">{rec.artist}</p>
        )}
        {rec.year ? (
          <p className="mt-0.5 text-xs text-zinc-500">{rec.year}</p>
        ) : null}

        {/* Tags */}
        {rec.genres && rec.genres.length > 0 && (
          <div className="mt-2 flex flex-wrap gap-1">
            {[...rec.genres, ...(rec.styles || [])].slice(0, 4).map((tag, i) => (
              <span
                key={`${tag}-${i}`}
                className="rounded-full bg-zinc-800 px-2 py-0.5 text-xs text-zinc-300"
              >
                {tag}
              </span>
            ))}
          </div>
        )}

        {/* Rarity + taste twin badges */}
        <div className="mt-2 flex flex-wrap items-center gap-1.5">
          {rec.bestCollectorOverlap != null && rec.bestCollectorOverlap >= 5 && (
            <span className="rounded-full bg-violet-900/50 px-2 py-0.5 text-xs text-violet-400">
              Taste twin pick
            </span>
          )}
          {rec.bestCollectorOverlap != null && rec.bestCollectorOverlap >= 3 && rec.bestCollectorOverlap < 5 && (
            <span className="rounded-full bg-emerald-900/50 px-2 py-0.5 text-xs text-emerald-400">
              Strong match
            </span>
          )}
          {rec.globalOwners != null && rec.globalOwners > 0 && rec.globalOwners <= 50 && (
            <span className="rounded-full bg-amber-900/50 px-2 py-0.5 text-xs text-amber-400">
              Rare find
            </span>
          )}
          {rec.globalOwners != null && rec.globalOwners > 0 && (
            <span className="text-xs text-zinc-500">
              {rec.globalOwners.toLocaleString()} owners on Discogs
            </span>
          )}
        </div>
      </div>
    </a>
  );
}
