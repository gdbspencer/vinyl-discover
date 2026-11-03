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
  const title = rec.title || `Release ${rec.releaseId}`;
  const owners = rec.globalOwners ? `${rec.globalOwners.toLocaleString('en-GB')} owners` : null;
  const details = [rec.year || null, owners].filter(Boolean).join(' · ');
  const styles = (rec.styles?.length ? rec.styles : rec.genres || []).slice(0, 3).join(' · ');

  return (
    <article className="flex min-w-0 flex-col gap-2.5">
      <div className="relative aspect-square overflow-hidden rounded-md bg-surface">
        {/* Duplicate of the text link below, so it is skipped by keyboard and screen readers */}
        <a
          href={url}
          target="_blank"
          rel="noopener noreferrer"
          onClick={onVisit}
          tabIndex={-1}
          aria-hidden="true"
          className="block h-full w-full"
        >
          {rec.thumbUrl ? (
            // eslint-disable-next-line @next/next/no-img-element -- Discogs thumbnails, served as-is
            <img
              src={rec.thumbUrl}
              alt=""
              loading="lazy"
              className={`h-full w-full object-cover transition-opacity${visited ? ' opacity-40' : ''}`}
            />
          ) : (
            <div className="flex h-full w-full items-center justify-center">
              <div className="h-8 w-8 animate-pulse rounded bg-line" />
            </div>
          )}
        </a>
        {visited && (
          <span className="absolute left-2 top-2 rounded bg-ground px-1.5 py-0.5 font-mono text-[11px] text-muted">
            Viewed
          </span>
        )}
        {onToggleHeart && (
          <button
            type="button"
            onClick={onToggleHeart}
            aria-label={hearted ? `Remove ${title} from favourites` : `Add ${title} to favourites`}
            aria-pressed={hearted}
            className={`absolute right-1.5 top-1.5 flex h-11 w-11 items-center justify-center rounded-full bg-ground/70 transition-colors hover:bg-ground ${
              hearted ? 'text-accent' : 'text-ink'
            }`}
          >
            <Heart className={`h-5 w-5${hearted ? ' fill-current' : ''}`} aria-hidden="true" />
          </button>
        )}
      </div>

      <div className="flex min-w-0 flex-col gap-1">
        <a
          href={url}
          target="_blank"
          rel="noopener noreferrer"
          onClick={onVisit}
          className="group flex min-w-0 flex-col gap-1"
        >
          <span className={`truncate text-[15px] font-bold group-hover:underline ${visited ? 'text-muted' : 'text-ink'}`}>
            {rec.artist || title}
          </span>
          {rec.artist && <span className="truncate text-sm text-muted">{title}</span>}
        </a>
        {details && <span className="font-mono text-xs text-subtle">{details}</span>}
        {styles && <span className="truncate font-mono text-xs text-subtle">{styles}</span>}

        <div className="mt-1 flex flex-wrap gap-1.5 empty:hidden">
          {rec.bestCollectorOverlap != null && rec.bestCollectorOverlap >= 5 && (
            <span className="rounded-full bg-accent px-2 py-0.5 text-[11px] font-bold text-ground">Taste twin pick</span>
          )}
          {rec.bestCollectorOverlap != null && rec.bestCollectorOverlap >= 3 && rec.bestCollectorOverlap < 5 && (
            <span className="rounded-full border border-accent px-[7px] py-px text-[11px] font-bold text-accent">
              Strong match
            </span>
          )}
          {rec.globalOwners != null && rec.globalOwners > 0 && rec.globalOwners <= 50 && (
            <span className="rounded-full border border-amber px-[7px] py-px text-[11px] font-bold text-amber">
              Rare find
            </span>
          )}
        </div>
      </div>
    </article>
  );
}
