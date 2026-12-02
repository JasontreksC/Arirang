import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { api, ApiRequestError } from '../api';
import { useAuth } from '../auth';
import { formatDateTime, formatStarScore } from '../format';
import type { Review } from '../types';
import ErrorBox from './ErrorBox';
import Glass from './Glass';
import StarPicker from './StarPicker';
import StarRating from './StarRating';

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
  const from = location.pathname + location.search;
  const [editing, setEditing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [guestRating, setGuestRating] = useState<number | null>(null);

  if (loading) return null;
  if (!user) {
    return (
      <Glass className="review-compose">
        <h2>이 곡 평가하기</h2>
        <StarPicker value={guestRating} onChange={setGuestRating} />
        <p className={guestRating === null ? 'muted' : 'login-nudge'}>
          {guestRating === null ? (
            <>
              별을 눌러 점수를 고르려면 <Link to="/login" state={{ from }}>로그인</Link>하세요.
            </>
          ) : (
            <>
              {formatStarScore(guestRating, 1)}점을 골랐습니다. 리뷰를 남기려면{' '}
              <Link to="/login" state={{ from }}>
                로그인
              </Link>
              하세요.
            </>
          )}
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
        <p className="my-score">
          <StarRating value10={myReview.rating} size="sm" kind="rating" />
          <span className="score-num">{formatStarScore(myReview.rating, 1)}</span>
          <span className="score-denom">/ 5.0</span>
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
  const areaRef = useRef<HTMLTextAreaElement>(null);
  const wasOpen = useRef(rating !== null);
  const open = rating !== null;

  // 별을 처음 고르는 순간에만 입력창으로 포커스를 옮긴다. 수정 화면은 이미 열려 있다.
  useEffect(() => {
    if (open && !wasOpen.current) areaRef.current?.focus({ preventScroll: true });
    wasOpen.current = open;
  }, [open]);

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
        await api.updateReview(existing.id, { rating, body: trimmed ? trimmed : null });
      } else {
        await api.createReview(trackId, trimmed ? { rating, body: trimmed } : { rating });
      }
      onDone();
    } catch (err) {
      setError(err);
      if (err instanceof ApiRequestError && err.status === 409) onDone();
    } finally {
      setBusy(false);
    }
  };

  const resetNew = () => {
    setRating(null);
    setBody('');
    setLocalError(null);
    setError(null);
  };

  return (
    <Glass className="review-compose">
      <form className="review-form" onSubmit={onSubmit}>
        <h2>{existing ? '내 리뷰 수정' : '이 곡 평가하기'}</h2>
        <StarPicker value={rating} onChange={setRating} />
        {!existing && !open && <p className="muted">별을 채워 클릭하면 리뷰 입력창이 열립니다.</p>}
        <div className={open ? 'composer-collapse is-open' : 'composer-collapse'} inert={open ? undefined : true}>
          <div className="composer-collapse-inner">
            <label className="field">
              <span>
                한줄평·리뷰 (선택){' '}
                <small className="muted">
                  {body.length}/{BODY_MAX}
                </small>
              </span>
              <textarea
                ref={areaRef}
                value={body}
                onChange={(e) => setBody(e.target.value)}
                maxLength={BODY_MAX}
                rows={4}
              />
            </label>
            {localError && <p className="bad">{localError}</p>}
            <ErrorBox error={error} />
            <div className="button-row">
              <button type="submit" className="primary" disabled={busy}>
                {busy ? '저장 중…' : existing ? '수정 저장' : '등록'}
              </button>
              <button type="button" onClick={existing ? onCancel : resetNew} disabled={busy}>
                취소
              </button>
            </div>
          </div>
        </div>
      </form>
    </Glass>
  );
}
