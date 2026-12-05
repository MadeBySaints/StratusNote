export function Logo({ size = 30 }: { size?: number }) {
  return (
    <span className="brand-mark" style={{ width: size, height: size }} aria-hidden="true">
      <svg viewBox="0 0 24 24" width={size * 0.62} height={size * 0.62} fill="none">
        <rect x="3" y="9" width="2.6" height="6" rx="1.3" fill="currentColor" />
        <rect x="7.6" y="5" width="2.6" height="14" rx="1.3" fill="currentColor" />
        <rect x="12.2" y="7.5" width="2.6" height="9" rx="1.3" fill="currentColor" />
        <rect x="16.8" y="3" width="2.6" height="18" rx="1.3" fill="currentColor" opacity="0.72" />
        <circle cx="20.6" cy="4.2" r="1.7" fill="#5ee0ff" />
      </svg>
    </span>
  );
}

export function Brand({ compact = false }: { compact?: boolean }) {
  return (
    <span className="brand">
      <Logo size={compact ? 26 : 30} />
      <span>StratusNote</span>
    </span>
  );
}
