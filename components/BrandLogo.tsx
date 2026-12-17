/* eslint-disable @next/next/no-img-element */

export const BRAND_NAME = "Donetella";
export const APP_NAME = "Donetella Tasks";
export const BRAND_TAGLINE = "Feel the luxury";

/** The Donetella "D" mark. Inherits colour from `currentColor`. */
export function BrandMark({ className = "h-6 w-6" }: { className?: string }) {
  return (
    <svg viewBox="0 0 178.5 187" aria-hidden className={className} fill="currentColor">
      <path d="M0 0H85A93.5 93.5 0 0 1 85 187H0Z" />
    </svg>
  );
}

/** "DONETELLA" wordmark from the logo artwork; inverts in dark mode. */
export function BrandWordmark({ className = "h-5" }: { className?: string }) {
  return <img src="/brand/donetella-wordmark.png" alt={BRAND_NAME} className={`${className} w-auto dark:[filter:invert(1)_brightness(1.25)]`} />;
}

/** Full stacked lockup: D mark, wordmark and "Feel the luxury". */
export function BrandLockup({ className = "h-28" }: { className?: string }) {
  return <img src="/brand/donetella-logo.png" alt={`${BRAND_NAME} — ${BRAND_TAGLINE}`} className={`${className} mx-auto w-auto dark:[filter:invert(1)_brightness(1.25)]`} />;
}

/** Inline header logo: mark + wordmark. */
export default function BrandLogo({ size = "md" }: { size?: "sm" | "md" | "lg" }) {
  const h = size === "lg" ? "h-7" : size === "sm" ? "h-4" : "h-5";
  return (
    <span className="inline-flex items-center gap-2.5 text-brand-700 dark:text-slate-100">
      <BrandMark className={h + " w-auto"} />
      <BrandWordmark className={size === "lg" ? "h-6" : size === "sm" ? "h-3.5" : "h-4"} />
    </span>
  );
}
