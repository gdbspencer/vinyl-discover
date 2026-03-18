'use client';

const steps = [
  {
    number: 1,
    title: 'You pick your favourites',
    description:
      'Paste the Discogs release IDs of records you love. The more you add, the better we can map your taste.',
  },
  {
    number: 2,
    title: 'We find your taste twins',
    description:
      'We search across every pressing and edition of your records to find collectors connected to them. The more of your records someone shares, the more we trust their taste — they become your taste twins.',
  },
  {
    number: 3,
    title: 'Hidden gems rise to the top',
    description:
      'We scan your taste twins\' collections and rank what they own. Records recommended by your closest matches score highest, and rare records that fewer people own are prioritised over popular releases.',
  },
];

export default function HowItWorks() {
  return (
    <section className="border-t border-zinc-800 py-8">
      <h2 className="mb-6 text-sm font-medium uppercase tracking-wide text-zinc-400">
        How it works
      </h2>
      <div className="grid grid-cols-1 gap-6 md:grid-cols-3">
        {steps.map((step) => (
          <div key={step.number} className="rounded-lg bg-zinc-900/50 p-5">
            <div className="mb-3 flex h-7 w-7 items-center justify-center rounded-full bg-violet-500/20 text-sm font-semibold text-violet-400">
              {step.number}
            </div>
            <h3 className="mb-2 text-sm font-medium text-zinc-200">
              {step.title}
            </h3>
            <p className="text-sm leading-relaxed text-zinc-500">
              {step.description}
            </p>
          </div>
        ))}
      </div>
      <p className="mt-6 text-center text-xs text-zinc-500">
        The best recommendations come from collectors who share several of your records and own things most people haven&apos;t discovered yet.
      </p>
    </section>
  );
}
