'use client';

interface SeedSummaryProps {
  seeds: number[];
  onEdit: () => void;
}

const SHOWN = 4;

/** The seed records of the current search, collapsed to one line once a search has started. */
export default function SeedSummary({ seeds, onEdit }: SeedSummaryProps) {
  const more = seeds.length - SHOWN;

  return (
    <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-line bg-surface py-2.5 pl-4 pr-2.5">
      <div className="flex min-w-0 flex-wrap items-center gap-x-3.5 gap-y-2 font-mono text-[13px] text-subtle">
        <span className="text-ink">
          {seeds.length} seed record{seeds.length !== 1 ? 's' : ''}
        </span>
        {seeds.slice(0, SHOWN).map((id) => (
          <span key={id}>{id}</span>
        ))}
        {more > 0 && <span>+{more} more</span>}
      </div>
      <button
        type="button"
        onClick={onEdit}
        className="min-h-11 rounded-lg px-4 text-sm font-medium underline underline-offset-4 transition-colors hover:text-white"
      >
        Edit seeds
      </button>
    </div>
  );
}
