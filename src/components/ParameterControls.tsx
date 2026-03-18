'use client';

interface ParameterControlsProps {
  smart: boolean;
  onSmartChange: (v: boolean) => void;
  minSharedSeeds: number;
  minCommon: number;
  onMinSharedSeedsChange: (v: number) => void;
  onMinCommonChange: (v: number) => void;
  disabled: boolean;
}

export default function ParameterControls({
  smart,
  onSmartChange,
  minSharedSeeds,
  minCommon,
  onMinSharedSeedsChange,
  onMinCommonChange,
  disabled,
}: ParameterControlsProps) {
  return (
    <div className="space-y-4">
      <div className="flex gap-1 rounded-lg bg-zinc-900 p-1">
        <button
          onClick={() => onSmartChange(true)}
          disabled={disabled}
          className={`rounded-md px-3 py-1.5 text-sm font-medium transition-colors ${
            smart
              ? 'bg-violet-600 text-white'
              : 'text-zinc-400 hover:text-zinc-200'
          }`}
        >
          Smart (recommended)
        </button>
        <button
          onClick={() => onSmartChange(false)}
          disabled={disabled}
          className={`rounded-md px-3 py-1.5 text-sm font-medium transition-colors ${
            !smart
              ? 'bg-violet-600 text-white'
              : 'text-zinc-400 hover:text-zinc-200'
          }`}
        >
          Manual
        </button>
      </div>

      {smart ? (
        <p className="max-w-md text-sm leading-relaxed text-zinc-400">
          We cast a wide net first — finding as many similar collectors as possible and scanning their full collections. Then we automatically adjust the filters to surface 50-200 of the strongest recommendations. No tuning needed.
        </p>
      ) : (
        <>
          <div>
            <div className="flex items-center justify-between">
              <label className="text-sm font-medium text-zinc-300">
                Min shared seeds
              </label>
              <span className="font-mono text-sm text-zinc-400">{minSharedSeeds}</span>
            </div>
            <input
              type="range"
              min={1}
              max={10}
              value={minSharedSeeds}
              onChange={(e) => onMinSharedSeedsChange(parseInt(e.target.value))}
              disabled={disabled}
              className="mt-1 w-full accent-violet-500"
            />
            <p className="mt-1 text-xs text-zinc-500">
              How many of your seed records a collector must be connected to. Start at 1 for more results, increase to narrow down.
            </p>
          </div>
          <div>
            <div className="flex items-center justify-between">
              <label className="text-sm font-medium text-zinc-300">
                Min support count
              </label>
              <span className="font-mono text-sm text-zinc-400">{minCommon}</span>
            </div>
            <input
              type="range"
              min={1}
              max={20}
              value={minCommon}
              onChange={(e) => onMinCommonChange(parseInt(e.target.value))}
              disabled={disabled}
              className="mt-1 w-full accent-violet-500"
            />
            <p className="mt-1 text-xs text-zinc-500">
              Minimum similar users who must own a record for it to be recommended. Higher = more confident picks.
            </p>
          </div>
        </>
      )}
    </div>
  );
}
