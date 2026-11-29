type Props = { variant?: 'rows' | 'hero'; rows?: number };

export default function Skeleton({ variant = 'rows', rows = 6 }: Props) {
  if (variant === 'hero') {
    return (
      <div className="skeleton-hero" role="status">
        <span className="sr-only">불러오는 중…</span>
        <div className="skeleton-cover" />
        <div className="skeleton-copy">
          <div className="skeleton-line lg" />
          <div className="skeleton-line" />
          <div className="skeleton-line sm" />
        </div>
      </div>
    );
  }
  return (
    <div className="skeleton-list" role="status">
      <span className="sr-only">불러오는 중…</span>
      {Array.from({ length: rows }, (_, i) => (
        <div key={i} className="skeleton-row" />
      ))}
    </div>
  );
}
