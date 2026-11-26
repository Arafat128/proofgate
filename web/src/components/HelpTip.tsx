"use client";

export function HelpTip({ text }: { text: string }) {
  return (
    <span className="tip">
      <button type="button" className="tip-btn" aria-label="More information">?</button>
      <span className="tip-bubble" role="tooltip">{text}</span>
    </span>
  );
}
