import type { ReactNode } from 'react';
import { formatDateTime, formatStarScore } from '../format';
import type { Review } from '../types';
import StarRating from './StarRating';

type Props = {
  review: Review;
  // 좋아요 버튼. 본인 리뷰거나 좋아요를 쓰지 않는 화면이면 undefined
  onToggleLike?: (review: Review) => void;
  likeBusy?: boolean;
  header?: ReactNode;
};

export default function ReviewItem({ review, onToggleLike, likeBusy, header }: Props) {
  return (
    <article className="review">
      {header}
      <div className="review-meta">
        <span className="review-score">
          <StarRating value10={review.rating} size="sm" kind="rating" />
          <span className="review-score-num">{formatStarScore(review.rating, 1)}</span>
        </span>
        <span className="review-author">{review.user.nickname}</span>
        {review.isMine && <span className="badge">내 리뷰</span>}
        <time className="muted" dateTime={review.createdAt}>
          {formatDateTime(review.createdAt)}
        </time>
        {review.edited && (
          <span className="muted" title={`수정: ${formatDateTime(review.updatedAt)}`}>
            (수정됨)
          </span>
        )}
      </div>
      {review.body && <p className="review-body">{review.body}</p>}
      <div className="review-actions">
        {onToggleLike && !review.isMine ? (
          <button
            type="button"
            className={review.likedByMe ? 'like-button liked' : 'like-button'}
            aria-pressed={review.likedByMe}
            disabled={likeBusy}
            onClick={() => onToggleLike(review)}
          >
            {review.likedByMe ? '♥' : '♡'} 도움돼요 {review.likeCount}
          </button>
        ) : (
          <span className="muted">♥ 도움돼요 {review.likeCount}</span>
        )}
      </div>
    </article>
  );
}
