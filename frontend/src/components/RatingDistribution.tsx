import { useId, useState } from 'react';
import { ratingToStars } from '../format';
import type { TrackDetail } from '../types';
import { StarGlyph } from './StarRating';

// DB rating 1~10 을 0.5~5.0 세로 막대 10개로 그린다. 차트 라이브러리는 쓰지 않는다.
export default function RatingDistribution({ data }: { data: TrackDetail['ratingDistribution'] }) {
  const peakId = `dist-peak-${useId().replace(/:/g, '')}`;
  const [active, setActive] = useState<number | null>(null);
  const counts = new Map(data.map((d) => [d.rating, Number(d.count)]));
  const buckets = Array.from({ length: 10 }, (_, i) => {
    const rating = i + 1;
    const count = counts.get(rating) ?? 0;
    return { rating, count, label: ratingToStars(rating).toFixed(1) };
  });
  const max = Math.max(0, ...buckets.map((b) => b.count));
  const total = buckets.reduce((sum, b) => sum + b.count, 0);
  const peak = total > 0 ? buckets.reduce((best, b) => (b.count > best.count ? b : best), buckets[0]) : null;
  const detail = buckets.find((b) => b.rating === active) ?? (peak && peak.count > 0 ? peak : null);
  const detailPct = detail && total > 0 ? Math.round((detail.count / total) * 100) : 0;

  return (
    <figure className="dist">
      <figcaption className="dist-head">
        <span className="dist-title">평점 분포</span>
        <span className="muted">총 {total}건</span>
        {peak && peak.count > 0 && (
          <span className="dist-peak">
            최다 <StarGlyph id={peakId} fill={1} size={14} /> {peak.label}
          </span>
        )}
      </figcaption>
      <p className="hist-detail">
        {detail ? `${detail.label}점 · ${detail.count}건 · ${detailPct}%` : '막대를 누르면 건수가 보입니다'}
      </p>
      <div className="hist" onMouseLeave={() => setActive(null)}>
        {buckets.map((b) => {
          const pct = total > 0 ? Math.round((b.count / total) * 100) : 0;
          const height = b.count === 0 || max === 0 ? '3px' : `${Math.max(8, (b.count / max) * 100)}%`;
          const isPeak = peak !== null && b.count > 0 && b.count === peak.count;
          return (
            <button
              key={b.rating}
              type="button"
              className={isPeak ? 'hist-col is-peak' : 'hist-col'}
              aria-label={`${b.label}점 ${b.count}건, ${pct}%`}
              onMouseEnter={() => setActive(b.rating)}
              onFocus={() => setActive(b.rating)}
              onClick={() => setActive(b.rating)}
            >
              <span className="hist-track" aria-hidden="true">
                <span className={b.count === 0 ? 'hist-bar is-empty' : 'hist-bar'} style={{ height }} />
              </span>
              <span className="hist-label">{b.label}</span>
            </button>
          );
        })}
      </div>
      {total === 0 && <p className="dist-empty">아직 등록된 평점이 없습니다.</p>}
    </figure>
  );
}
