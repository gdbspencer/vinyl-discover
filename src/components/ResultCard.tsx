'use client';

import { Recommendation } from '@/lib/types';

interface ResultCardProps {
  rec: Recommendation;
}

export default function ResultCard({ rec }: ResultCardProps) {
  const url = rec.discogsUrl || `https://www.discogs.com/release/${rec.releaseId}`;

  return (
    <a
      href={url}
      target="_blank"
      rel="noopener noreferrer"
      className="group block overflow-hidden rounded-lg border border-zinc-800 bg-zinc-900 transition-colors hover:border-zinc-700"
    >
      {/* Cover art */}
      <div className="aspect-square w-full bg-zinc-800">
        {rec.thumbUrl ? (
          <img
            src={rec.thumbUrl}
            alt={rec.title || `Release ${rec.releaseId}`}
            className="h-full w-full object-cover"
          />
        ) : (
          <div className="flex h-full w-full items-center justify-center">
            <div className="h-8 w-8 animate-pulse rounded bg-zinc-700" />
          </div>
        )}
      </div>

      {/* Info */}
      <div className="p-3">
        <p className="truncate text-sm font-semibold text-zinc-50">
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

        {/* Rarity + support badges */}
        <div className="mt-2 flex flex-wrap items-center gap-1.5">
          {rec.globalOwners != null && rec.globalOwners > 0 && rec.globalOwners < 1000 && (
            <span className="rounded-full bg-amber-900/50 px-2 py-0.5 text-xs text-amber-400">
              Rare find
            </span>
          )}
          <span className="text-xs text-zinc-500">
            {rec.supportCount} collector{rec.supportCount !== 1 ? 's' : ''}
          </span>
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
