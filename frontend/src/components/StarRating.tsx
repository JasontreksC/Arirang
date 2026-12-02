import { useId } from 'react';
import { toFiveScale } from '../format';

export const STAR_PATH =
  'M12 1.8l2.85 6.12 6.72.86-4.94 4.58 1.26 6.66L12 16.9 6.11 20.02l1.26-6.66L2.43 8.78l6.72-.86L12 1.8z';

type Fill = 0 | 0.5 | 1;

// 10점 평균을 0.5점 단위 별 채움으로. Math.round(value10) / 2 와 같다.
export function starFillValue(value10: number): number {
  return Math.round(value10) / 2;
}

export function fillAt(stars: number, index: number): Fill {
  if (stars >= index) return 1;
  if (stars >= index - 0.5) return 0.5;
  return 0;
}

export function StarGlyph({ id, fill, size }: { id: string; fill: Fill; size?: number }) {
  const clip = `${id}-clip`;
  const width = fill === 1 ? 24 : fill === 0.5 ? 12 : 0;
  return (
    <svg className="star-svg" viewBox="0 0 24 24" width={size} height={size} aria-hidden="true">
      {width > 0 && (
        <defs>
          <clipPath id={clip}>
            <rect x="0" y="0" width={width} height="24" />
          </clipPath>
        </defs>
      )}
      <path className="star-shape" d={STAR_PATH} />
      {width > 0 && <path className="star-fill" d={STAR_PATH} clipPath={`url(#${clip})`} />}
    </svg>
  );
}

const PX = { sm: 16, md: 22, lg: 30 } as const;

type Props = {
  value10: number | null | undefined;
  size?: keyof typeof PX;
  /** 곡 평균이면 "평균 …", 리뷰 한 건이면 그 점수만 읽는다 */
  kind?: 'average' | 'rating';
};

export default function StarRating({ value10, size = 'md', kind = 'average' }: Props) {
  const rawId = useId().replace(/:/g, '');
  const five = toFiveScale(value10);
  const stars = five === null ? null : starFillValue(Number(value10));
  const label =
    five === null
      ? '평점 없음'
      : kind === 'average'
        ? `평균 5점 만점에 ${five.toFixed(1)}점`
        : `5점 만점에 ${five.toFixed(1)}점`;

  return (
    <span className={`stars stars-${size}`} role="img" aria-label={label}>
      {[1, 2, 3, 4, 5].map((index) => (
        <StarGlyph key={index} id={`${rawId}-${index}`} fill={stars === null ? 0 : fillAt(stars, index)} size={PX[size]} />
      ))}
    </span>
  );
}
