"use client";

const LABELS = ["Connect", "Verify", "Result"];

export function Stepper({ step, total = 3 }: { step: number; total?: number }) {
  return (
    <div className="stepper" aria-label={`Step ${step} of ${total}`}>
      <p className="stepper-kicker">Step {step} of {total}</p>
      <ol className="stepper-list">
        {LABELS.slice(0, total).map((label, i) => {
          const n = i + 1;
          const state = n < step ? "done" : n === step ? "current" : "todo";
          return (
            <li key={label} className={`stepper-item ${state}`}>
              <span className="stepper-dot" aria-hidden="true">{n < step ? "✓" : n}</span>
              <span className="stepper-label">{label}</span>
            </li>
          );
        })}
      </ol>
    </div>
  );
}
