import { useState, type FormEvent } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { api, ApiRequestError } from '../api';
import { useAuth } from '../auth';
import { formatDateTime } from '../format';
import type { Review } from '../types';
import ErrorBox from './ErrorBox';
import Glass from './Glass';
import Rating from './Rating';

const BODY_MAX = 5000;

type Props = {
  trackId: number;
  myReview: Review | null;
  // 쓰기/수정/삭제 후 곡 정보(평균·분포는 DB 트리거가 갱신)와 리뷰 목록을 다시 불러오게 한다
  onChanged: () => void;
};

export default function MyReviewEditor({ trackId, myReview, onChanged }: Props) {
  const { user, loading } = useAuth();
  const location = useLocation();
  const [editing, setEditing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);

  if (loading) return null;
  if (!user) {
    return (
      <Glass>
        <p>
          리뷰를 남기려면{' '}
          <Link to="/login" state={{ from: location.pathname + location.search }}>
            로그인
          </Link>
          하세요.
        </p>
      </Glass>
    );
  }

  const onDelete = async () => {
    if (!myReview) return;
    if (!window.confirm('내 리뷰를 삭제할까요? 되돌릴 수 없습니다.')) return;
    setBusy(true);
    setError(null);
    try {
      await api.deleteReview(myReview.id);
      onChanged();
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  };

  if (myReview && !editing) {
    return (
      <Glass className="my-review">
        <h2>내 리뷰</h2>
        <p>
          <Rating value={myReview.rating} digits={0} size="sm" />{' '}
          <span className="muted">
            {formatDateTime(myReview.createdAt)}
            {myReview.edited && ' (수정됨)'}
          </span>
        </p>
        {myReview.body && <p className="review-body">{myReview.body}</p>}
        <div className="button-row">
          <button type="button" onClick={() => setEditing(true)} disabled={busy}>
            수정
          </button>
          <button type="button" className="danger" onClick={onDelete} disabled={busy}>
            삭제
          </button>
        </div>
        <ErrorBox error={error} />
      </Glass>
    );
  }

  return (
    <ReviewForm
      // 다른 리뷰로 바뀌면 폼 초기값을 새로 잡는다
      key={myReview ? `${myReview.id}-${myReview.updatedAt}` : 'new'}
      trackId={trackId}
      existing={myReview}
      onCancel={myReview ? () => setEditing(false) : undefined}
      onDone={() => {
        setEditing(false);
        onChanged();
      }}
    />
  );
}

function ReviewForm({
  trackId,
  existing,
  onCancel,
  onDone,
}: {
  trackId: number;
  existing: Review | null;
  onCancel?: () => void;
  onDone: () => void;
}) {
  const [rating, setRating] = useState<number | null>(existing?.rating ?? null);
  const [body, setBody] = useState(existing?.body ?? '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [localError, setLocalError] = useState<string | null>(null);

  const onSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setLocalError(null);
    setError(null);
    if (rating === null) {
      setLocalError('평점을 선택하세요.');
      return;
    }
    if (body.length > BODY_MAX) {
      setLocalError(`본문은 ${BODY_MAX}자 이하로 써 주세요.`);
      return;
    }
    const trimmed = body.trim();
    setBusy(true);
    try {
      if (existing) {
        // 본문을 비우면 null 로 보내 서버에서 본문을 삭제한다(계약)
        await api.updateReview(existing.id, { rating, body: trimmed ? trimmed : null });
      } else {
        await api.createReview(trackId, trimmed ? { rating, body: trimmed } : { rating });
      }
      onDone();
    } catch (err) {
      setError(err);
      // 다른 탭에서 이미 작성한 경우: 곡 정보를 다시 불러오면 내 리뷰가 보인다
      if (err instanceof ApiRequestError && err.status === 409) onDone();
    } finally {
      setBusy(false);
    }
  };

  return (
    <Glass>
    <form className="review-form" onSubmit={onSubmit}>
      <h2>{existing ? '내 리뷰 수정' : '리뷰 쓰기'}</h2>
      <fieldset className="rating-picker">
        <legend>평점 (1~10)</legend>
        {Array.from({ length: 10 }, (_, i) => i + 1).map((n) => (
          <label key={n} className={rating === n ? 'rating-option selected' : 'rating-option'}>
            <input type="radio" name="rating" value={n} checked={rating === n} onChange={() => setRating(n)} />
            {n}
          </label>
        ))}
      </fieldset>
      <label className="field">
        <span>
          한줄평·리뷰 (선택) <small className="muted">{body.length}/{BODY_MAX}</small>
        </span>
        <textarea value={body} onChange={(e) => setBody(e.target.value)} maxLength={BODY_MAX} rows={4} />
      </label>
      {localError && <p className="bad">{localError}</p>}
      <ErrorBox error={error} />
      <div className="button-row">
        <button type="submit" className="primary" disabled={busy}>
          {busy ? '저장 중…' : existing ? '수정 저장' : '등록'}
        </button>
        {onCancel && (
          <button type="button" onClick={onCancel} disabled={busy}>
            취소
          </button>
        )}
      </div>
    </form>
    </Glass>
  );
}
