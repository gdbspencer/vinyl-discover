'use client';

import { useState } from 'react';

function seedCountFeedback(count: number): { text: string; color: string } | null {
  if (count === 0) return null;
  if (count < 10)
    return { text: `${count} valid ID${count !== 1 ? 's' : ''} — add more for better results (20–40 is ideal)`, color: 'text-amber-400' };
  if (count < 20)
    return { text: `${count} valid IDs — good start, adding more will improve results`, color: 'text-zinc-400' };
  if (count <= 40)
    return { text: `${count} valid IDs — great, this is the sweet spot`, color: 'text-emerald-400' };
  return { text: `${count} valid IDs — this will work but may take a while to process`, color: 'text-amber-400' };
}

interface SeedInputProps {
  onSubmit: (seeds: number[]) => void;
  disabled: boolean;
}

function extractReleaseId(line: string): number | null {
  const trimmed = line.trim();

  // Try raw integer first
  if (/^\d+$/.test(trimmed)) {
    return parseInt(trimmed, 10);
  }

  // Try Discogs URL — extract ID after /release/
  const match = trimmed.match(/discogs\.com\/release\/(\d+)/i);
  if (match) {
    return parseInt(match[1], 10);
  }

  return null;
}

function parseSeeds(text: string): { valid: number[]; invalidLines: number[] } {
  const lines = text.split(/[\n,]+/).map((l) => l.trim());
  const valid: number[] = [];
  const invalidLines: number[] = [];

  lines.forEach((line, i) => {
    if (!line || line.startsWith('#')) return;
    const id = extractReleaseId(line);
    if (id !== null) {
      valid.push(id);
    } else {
      invalidLines.push(i + 1);
    }
  });

  return { valid: [...new Set(valid)], invalidLines };
}

export default function SeedInput({ onSubmit, disabled }: SeedInputProps) {
  const [text, setText] = useState('');
  const { valid, invalidLines } = parseSeeds(text);

  return (
    <div className="space-y-3">
      <label className="block text-sm font-medium text-zinc-300">
        <span className="inline-flex items-center gap-1.5">
          Seed Records
          <span className="relative group">
            <svg
              xmlns="http://www.w3.org/2000/svg"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth={2}
              strokeLinecap="round"
              strokeLinejoin="round"
              className="w-4 h-4 text-zinc-500 cursor-help"
            >
              <circle cx={12} cy={12} r={10} />
              <path d="M12 16v-4" />
              <path d="M12 8h.01" />
            </svg>
            <span className="pointer-events-none absolute bottom-full left-1/2 -translate-x-1/2 mb-2 w-64 rounded-md border border-zinc-700 bg-zinc-800 px-3 py-2 text-sm font-normal text-zinc-300 opacity-0 transition-opacity duration-150 group-hover:opacity-100">
              Paste 20–40 Discogs release IDs for best results. The more records you add, the better we can find collectors who share your taste. Too few and we can&apos;t find meaningful overlaps.
              <span className="absolute top-full left-1/2 -translate-x-1/2 border-4 border-transparent border-t-zinc-700" />
            </span>
          </span>
        </span>
      </label>
      <textarea
        value={text}
        onChange={(e) => setText(e.target.value)}
        disabled={disabled}
        rows={6}
        placeholder={`446221\nhttps://www.discogs.com/release/30806-Theo-Parrish-Falling-Up\n25684291\nhttps://www.discogs.com/release/690243`}
        className="w-full rounded-md border border-zinc-800 bg-zinc-900 px-3 py-2 font-mono text-sm text-zinc-50 placeholder-zinc-600 focus:border-violet-500 focus:outline-none focus:ring-1 focus:ring-violet-500 disabled:opacity-50"
      />
      <p className="text-xs text-zinc-500">
        Paste Discogs URLs or release IDs — one per line
      </p>
      <div className="flex items-center justify-between">
        <div className="text-xs">
          {(() => {
            const feedback = seedCountFeedback(valid.length);
            return feedback ? <span className={feedback.color}>{feedback.text}</span> : null;
          })()}
          {invalidLines.length > 0 && (
            <span className="ml-2 text-red-400">
              {invalidLines.length} invalid line{invalidLines.length !== 1 ? 's' : ''}
            </span>
          )}
        </div>
        <button
          onClick={() => onSubmit(valid)}
          disabled={disabled || valid.length === 0}
          className="rounded-md bg-violet-600 px-4 py-2 text-sm font-medium text-white transition-colors hover:bg-violet-500 disabled:cursor-not-allowed disabled:opacity-50"
        >
          Discover Records
        </button>
      </div>
    </div>
  );
}
