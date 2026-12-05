import { Icon } from "./Icon";

function BoardHydraMark({ size = 18 }: { size?: number }) {
  return (
    <svg viewBox="0 0 24 24" width={size} height={size} fill="none" aria-hidden="true">
      <rect x="3" y="5" width="5" height="14" rx="1.6" fill="#f2c35b" opacity="0.9" />
      <rect x="9.5" y="8" width="5" height="11" rx="1.6" fill="#c69bff" opacity="0.9" />
      <rect x="16" y="3" width="5" height="10" rx="1.6" fill="#5ee0ff" opacity="0.85" />
    </svg>
  );
}

export function BoardHydraAd() {
  return (
    <aside className="ad-card" aria-label="From the maker of StratusNote">
      <div className="ad-head">
        <span className="ad-mark">
          <BoardHydraMark />
        </span>
        <span className="mini-label">From the maker</span>
      </div>
      <strong>Level up your notes with BoardHydra</strong>
      <p>Boards, team chat and six ways to see the same work — for crews, shops, offices and families.</p>
      <a
        className="btn gold full small"
        href="https://boardhydra.com"
        target="_blank"
        rel="noopener noreferrer"
      >
        Visit BoardHydra <Icon name="arrow" size={14} />
      </a>
    </aside>
  );
}
