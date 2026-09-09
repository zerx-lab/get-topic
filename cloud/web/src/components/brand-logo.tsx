import { cn } from "@/lib/utils";

/**
 * BrandLogo — the GetTopic mark.
 *
 * Two stacked pages (the quiz page being captured) with a magnifier over the
 * front one: "find the questions on the page". Pure SVG, theme-agnostic,
 * same artwork as `public/favicon.svg` and the extension icons.
 */
export function BrandLogo({ className }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 32 32"
      role="img"
      aria-label="GetTopic"
      className={cn("size-8 shrink-0", className)}
    >
      <rect x="2" y="6" width="19" height="23" rx="4" fill="#8fbcff" />
      <rect x="7" y="2" width="19" height="23" rx="4" fill="#1677ff" />
      <rect x="11" y="7.5" width="11" height="2.6" rx="1.3" fill="#fff" />
      <rect x="11" y="12.5" width="7.5" height="2.6" rx="1.3" fill="#fff" opacity=".75" />
      <circle cx="22" cy="22" r="5.2" fill="#fff" stroke="#0b4fc2" strokeWidth="2" />
      <path d="M25.8 25.8l3.6 3.6" stroke="#0b4fc2" strokeWidth="2.8" strokeLinecap="round" />
    </svg>
  );
}
