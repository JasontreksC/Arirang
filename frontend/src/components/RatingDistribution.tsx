import type { TrackDetail } from '../types';

// 1~10점 분포를 CSS 막대로 그린다(차트 라이브러리 미사용)
export default function RatingDistribution({ data }: { data: TrackDetail['ratingDistribution'] }) {
  // 서버가 1~10을 모두 준다고 했지만, 빠진 점수가 있어도 0으로 채워 막대 10개를 유지한다
  const counts = new Map(data.map((d) => [d.rating, Number(d.count)]));
  const rows = Array.from({ length: 10 }, (_, i) => ({ rating: 10 - i, count: counts.get(10 - i) ?? 0 }));
  const max = Math.max(1, ...rows.map((r) => r.count));
  const total = rows.reduce((s, r) => s + r.count, 0);

  return (
    <figure className="dist">
      <figcaption>평점 분포 (총 {total}건)</figcaption>
      <ul>
        {rows.map((r) => (
          <li key={r.rating} className="dist-row">
            <span className="dist-label">{r.rating}</span>
            <span className="dist-track" aria-hidden="true">
              <span className="dist-bar" style={{ width: `${(r.count / max) * 100}%` }} />
            </span>
            <span className="dist-count">{r.count}</span>
          </li>
        ))}
      </ul>
    </figure>
  );
}
