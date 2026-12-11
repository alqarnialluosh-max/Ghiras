"use client";
import { useState } from "react";

/** A <details> whose open state belongs to the person, not to the server render (a re-render after saving never closes it). */
export function Disclosure({ summary, initialOpen = false, className = "panel mb-8 p-5", children }: {
  summary: React.ReactNode; initialOpen?: boolean; className?: string; children: React.ReactNode;
}) {
  const [open, setOpen] = useState(initialOpen);
  return (
    <details className={className} open={open} onToggle={(e) => setOpen((e.currentTarget as HTMLDetailsElement).open)}>
      <summary className="cursor-pointer font-medium">{summary}</summary>
      <div className="mt-5">{children}</div>
    </details>
  );
}
