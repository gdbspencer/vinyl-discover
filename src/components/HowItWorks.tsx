'use client';

const steps = [
  {
    title: 'Paste records you love',
    description:
      'Add 20–40 Discogs links or release IDs. The more you add, the better we can map your taste.',
  },
  {
    title: 'We find your taste twins',
    description:
      'We look across every pressing of your records for the collectors connected to them. The more of your records someone shares, the more we trust their taste.',
  },
  {
    title: 'Hidden gems rise to the top',
    description:
      'We rank what those collectors own. Records from your closest matches score highest, and rare records beat ones everybody already has.',
  },
];

export default function HowItWorks() {
  return (
    <aside className="flex min-w-0 flex-[1_1_300px] flex-col gap-7 pt-2.5">
      <h2 className="font-mono text-xs font-medium uppercase tracking-[0.08em] text-subtle">How it works</h2>
      <ol className="flex flex-col gap-7">
        {steps.map((step, i) => (
          <li key={step.title} className="flex gap-4">
            <span className="font-mono text-sm font-medium text-accent">{String(i + 1).padStart(2, '0')}</span>
            <div className="flex flex-col gap-1.5">
              <h3 className="text-lg font-bold">{step.title}</h3>
              <p className="text-[15px] leading-relaxed text-muted">{step.description}</p>
            </div>
          </li>
        ))}
      </ol>
    </aside>
  );
}
