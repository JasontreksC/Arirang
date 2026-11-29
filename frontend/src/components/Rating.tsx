import { formatRating } from '../format';

type Props = {
  value: number | null | undefined;
  digits?: number;
  size?: 'sm' | 'md' | 'lg';
  /** 목록처럼 좁을 때는 /10 을 생략한다 */
  compact?: boolean;
};

export default function Rating({ value, digits = 1, size = 'md', compact = false }: Props) {
  const text = formatRating(value, digits);
  const empty = text === '-';
  return (
    <span className={`rating rating-${size}${compact ? ' is-compact' : ''}${empty ? ' is-empty' : ''}`}>
      {/* 하이픈은 굵은 자간에서 점으로 줄어 보여, 빈 평점은 엔대시로 둔다 */}
      <span className="rating-value">{empty ? '–' : text}</span>
      {!compact && !empty && <span className="rating-scale">/10</span>}
    </span>
  );
}
