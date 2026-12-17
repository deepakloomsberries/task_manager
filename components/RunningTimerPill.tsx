"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { fmtDuration } from "@/lib/ui";
import { LONG_TIMER_HOURS } from "@/components/LongTimerPrompt";

/** Compact live timer shown in the top bar whenever a task is being timed. */
export default function RunningTimerPill({
  taskId,
  title,
  startedAt,
}: {
  taskId: number;
  title: string;
  startedAt: string;
}) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, []);
  const elapsed = (now - new Date(startedAt).getTime()) / 1000;
  const long = elapsed >= LONG_TIMER_HOURS * 3600;

  return (
    <Link
      href={`/tasks/${taskId}`}
      title={long ? `Still running after ${LONG_TIMER_HOURS}h+ — forgot to stop it? (${title})` : `Timing: ${title}`}
      className={`hidden items-center gap-2 rounded-full border px-3 py-1.5 text-xs font-medium sm:inline-flex ${
        long
          ? "border-amber-300 bg-amber-50 text-amber-800 hover:bg-amber-100 dark:border-amber-800 dark:bg-amber-950/50 dark:text-amber-300"
          : "border-brand-200 bg-brand-50 text-brand-700 hover:bg-brand-100 dark:border-brand-900/60 dark:bg-brand-950/50 dark:text-brand-300"
      }`}
    >
      <span className="relative flex h-2 w-2">
        <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-brand-400 opacity-75" />
        <span className="relative inline-flex h-2 w-2 rounded-full bg-brand-500" />
      </span>
      {/* The seconds tick between server render and hydration; that's expected. */}
      <span className="font-mono tabular-nums" suppressHydrationWarning>
        {fmtDuration(elapsed)}
      </span>
      <span className="max-w-[9rem] truncate text-brand-600/80 dark:text-brand-300/80">{title}</span>
    </Link>
  );
}
