export function FactionCrest({ className = "h-4 w-4" }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      aria-hidden="true"
      className={className}
    >
      <path
        d="M12 2.5L4.5 5.6v5.9c0 5.05 3.2 9.45 7.5 10.95 4.3-1.5 7.5-5.9 7.5-10.95V5.6L12 2.5Z"
        stroke="currentColor"
        strokeWidth="1.75"
        strokeLinejoin="round"
      />
      <path
        d="M12 6.8l3.7 4.7-3.7 5.2-3.7-5.2L12 6.8Z"
        fill="currentColor"
        fillOpacity="0.22"
        stroke="currentColor"
        strokeWidth="1.25"
        strokeLinejoin="round"
      />
      <circle cx="12" cy="11.6" r="1.2" fill="currentColor" />
    </svg>
  );
}
