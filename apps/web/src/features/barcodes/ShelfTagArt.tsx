/** Decorative empty-state art: a shelf tag with a scan beam. Colours come from tokens, so it follows light and dark. */
export function ShelfTagArt({ size = 132 }: { size?: number }) {
  return (
    <svg className="sf-shelf-tag" width={size} height={Math.round(size * 0.78)} viewBox="0 0 132 103" aria-hidden="true" focusable="false">
      <path d="M10 18a8 8 0 0 1 8-8h70a8 8 0 0 1 5.7 2.4l26 26a8 8 0 0 1 0 11.3l-26 26A8 8 0 0 1 88 78H18a8 8 0 0 1-8-8z" fill="var(--surface)" stroke="var(--line-strong)" strokeWidth="2" />
      <circle cx="100" cy="44" r="5" fill="var(--canvas)" stroke="var(--line-strong)" strokeWidth="2" />
      {[24, 29, 33, 40, 44, 49, 57, 61, 68, 72].map((x, i) => <rect key={x} x={x} y="28" width={i % 3 === 0 ? 3 : 2} height="32" fill="var(--ink)" opacity={i < 6 ? 1 : 0.28} />)}
      <rect x="18" y="43" width="66" height="2.5" rx="1.25" fill="var(--accent)" />
      <path d="M18 86h96" stroke="var(--line)" strokeWidth="2" strokeLinecap="round" strokeDasharray="2 7" />
    </svg>
  );
}
