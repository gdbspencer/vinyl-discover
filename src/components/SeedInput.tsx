'use client';

import { useState } from 'react';
import { ArrowRight } from 'lucide-react';

// The jobs API accepts at most this many seeds
const MAX_SEEDS = 50;

function seedCountFeedback(count: number): { text: string; dot: string } | null {
  if (count === 0) return null;
  const records = `${count} record${count !== 1 ? 's' : ''}`;
  if (count > MAX_SEEDS) return { text: `${records} · the limit is ${MAX_SEEDS}`, dot: 'bg-danger' };
  if (count < 10) return { text: `${records} · add more for better results (20–40 is ideal)`, dot: 'bg-amber' };
  if (count < 20) return { text: `${records} · good start, adding more will improve results`, dot: 'bg-muted' };
  if (count <= 40) return { text: `${records} · in the 20–40 sweet spot`, dot: 'bg-accent' };
  return { text: `${records} · this works, but will take a while`, dot: 'bg-amber' };
}

interface SeedInputProps {
  onSubmit: (seeds: number[]) => void;
  disabled?: boolean;
  initialSeeds?: number[];
  onCancel?: () => void;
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

export default function SeedInput({ onSubmit, disabled = false, initialSeeds, onCancel }: SeedInputProps) {
  const [text, setText] = useState(() => initialSeeds?.join('\n') ?? '');
  const { valid, invalidLines } = parseSeeds(text);
  const feedback = seedCountFeedback(valid.length);
  const canSubmit = !disabled && valid.length > 0 && valid.length <= MAX_SEEDS;

  return (
    <div className="flex flex-col gap-3.5 rounded-2xl border border-line bg-surface p-5">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <label htmlFor="seeds" className="text-[15px] font-medium">
          Your records
        </label>
        <span className="font-mono text-xs text-subtle">Discogs links or release IDs, one per line</span>
      </div>
      <textarea
        id="seeds"
        value={text}
        onChange={(e) => setText(e.target.value)}
        disabled={disabled}
        rows={9}
        spellCheck={false}
        placeholder={`446221\nhttps://www.discogs.com/release/30806-Theo-Parrish-Falling-Up\n25684291\nhttps://www.discogs.com/release/690243`}
        className="w-full resize-y rounded-[10px] border border-line-strong bg-ground px-4 py-3.5 font-mono text-sm leading-[1.7] text-ink placeholder:text-subtle disabled:opacity-50"
      />
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex flex-wrap items-center gap-x-5 gap-y-2 font-mono text-[13px]">
          {feedback && (
            <span className="flex items-center gap-2">
              <span className={`h-2 w-2 rounded-full ${feedback.dot}`} aria-hidden="true" />
              {feedback.text}
            </span>
          )}
          {invalidLines.length > 0 && (
            <span className="text-amber">
              {invalidLines.length} line{invalidLines.length !== 1 ? 's' : ''} not recognised
            </span>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {onCancel && (
            <button
              type="button"
              onClick={onCancel}
              className="min-h-12 rounded-full px-5 text-[15px] font-medium text-muted transition-colors hover:text-ink"
            >
              Cancel
            </button>
          )}
          <button
            type="button"
            onClick={() => onSubmit(valid)}
            disabled={!canSubmit}
            className="inline-flex min-h-12 items-center gap-2.5 rounded-full bg-accent px-6 text-base font-bold text-ground transition-opacity enabled:hover:opacity-90 disabled:cursor-not-allowed disabled:bg-line disabled:text-subtle"
          >
            Discover records
            <ArrowRight className="h-[18px] w-[18px]" strokeWidth={2.25} aria-hidden="true" />
          </button>
        </div>
      </div>
    </div>
  );
}
