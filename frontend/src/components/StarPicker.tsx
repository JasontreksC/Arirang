import { useId, useRef, useState, type KeyboardEvent, type PointerEvent as ReactPointerEvent } from 'react';
import { fillAt, StarGlyph } from './StarRating';

const WORDS = [
  '아쉬워요',
  '별로예요',
  '조금 아쉬워요',
  '그저 그래요',
  '보통이에요',
  '괜찮아요',
  '좋아요',
  '아주 좋아요',
  '최고에 가까워요',
  '최고의 곡!',
] as const;

type Props = {
  /** 확정된 DB 점수 1~10. 아직 고르지 않았으면 null */
  value: number | null;
  onChange: (rating10: number) => void;
};

// 별 하나의 좌우 절반이 0.5점. 호버는 미리보기이고, 클릭·드래그 업·키보드가 점수를 확정한다.
export default function StarPicker({ value, onChange }: Props) {
  const name = `rating-${useId().replace(/:/g, '')}`;
  const rootRef = useRef<HTMLFieldSetElement>(null);
  const drag = useRef(false);
  const hoverRef = useRef<number | null>(null);
  const [hover, setHover] = useState<number | null>(null);

  const shown = hover ?? value ?? 0;
  const stars = shown / 2;
  const hot = hover === null ? 0 : Math.ceil(hover / 2);

  const preview = (next: number | null) => {
    hoverRef.current = next;
    setHover(next);
  };

  const valueAt = (clientX: number) => {
    const root = rootRef.current;
    if (!root) return null;
    const picks = [...root.querySelectorAll<HTMLElement>('.star-pick')];
    for (let i = 0; i < picks.length; i += 1) {
      const rect = picks[i].getBoundingClientRect();
      if (clientX < rect.left || clientX > rect.right) continue;
      return clientX < rect.left + rect.width / 2 ? i * 2 + 1 : i * 2 + 2;
    }
    return null;
  };

  const onPointerDown = (e: ReactPointerEvent<HTMLFieldSetElement>) => {
    if (e.button !== 0) return;
    drag.current = true;
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // 캡처가 거절돼도 이동 이벤트는 영역 안에서 이어진다.
    }
    const next = valueAt(e.clientX);
    if (next) preview(next);
  };

  const onPointerMove = (e: ReactPointerEvent<HTMLFieldSetElement>) => {
    if (e.pointerType === 'touch' && !drag.current) return;
    const next = valueAt(e.clientX);
    if (next) preview(next);
  };

  const finish = (clientX: number) => {
    const next = valueAt(clientX) ?? hoverRef.current;
    drag.current = false;
    preview(null);
    if (next) onChange(next);
  };

  const onPointerUp = (e: ReactPointerEvent<HTMLFieldSetElement>) => {
    if (!drag.current) return;
    finish(e.clientX);
  };

  const onPointerLeave = () => {
    if (!drag.current) preview(null);
  };

  const onKeyDown = (e: KeyboardEvent<HTMLFieldSetElement>) => {
    if (e.key === 'Home') {
      e.preventDefault();
      onChange(1);
    } else if (e.key === 'End') {
      e.preventDefault();
      onChange(10);
    }
  };

  const word = shown > 0 ? WORDS[shown - 1] : null;

  return (
    <div className="star-picker-wrap">
      <fieldset
        ref={rootRef}
        className="star-picker"
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={() => {
          drag.current = false;
          preview(null);
        }}
        onLostPointerCapture={() => {
          drag.current = false;
        }}
        onPointerLeave={onPointerLeave}
        onKeyDown={onKeyDown}
      >
        <legend className="sr-only">평점, 5점 만점, 0.5점 단위</legend>
        {[1, 2, 3, 4, 5].map((index) => {
          const left = index * 2 - 1;
          const right = index * 2;
          return (
            <span key={index} className={hot === index ? 'star-pick is-hot' : 'star-pick'}>
              <StarGlyph id={`${name}-${index}`} fill={fillAt(stars, index)} />
              <Half name={name} rating={left} checked={value === left} onChange={onChange} />
              <Half name={name} rating={right} checked={value === right} onChange={onChange} />
            </span>
          );
        })}
      </fieldset>
      <p className="star-readout" aria-live="polite">
        <span className="star-readout-score">{shown > 0 ? (shown / 2).toFixed(1) : '0.0'} / 5.0</span>
        {word && (
          <span className="star-readout-word">
            {(shown / 2).toFixed(1)} · {word}
          </span>
        )}
      </p>
    </div>
  );
}

function Half({
  name,
  rating,
  checked,
  onChange,
}: {
  name: string;
  rating: number;
  checked: boolean;
  onChange: (rating10: number) => void;
}) {
  const score = (rating / 2).toFixed(1);
  return (
    <label className="star-half">
      <input
        type="radio"
        name={name}
        value={rating}
        checked={checked}
        aria-label={`${score}점 (5점 만점)`}
        onChange={() => onChange(rating)}
      />
    </label>
  );
}
