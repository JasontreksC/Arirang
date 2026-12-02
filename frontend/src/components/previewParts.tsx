import { useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';
import { formatPreviewTime } from '../format';
import type { PreviewStatus } from '../player';

export type TransportMode = 'play' | 'pause' | 'loading' | 'replay';

function clamp(n: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, n));
}

export function transportMode(active: boolean, status: PreviewStatus): TransportMode {
  if (!active || status === 'idle' || status === 'paused' || status === 'error') return 'play';
  if (status === 'loading') return 'loading';
  if (status === 'playing') return 'pause';
  return 'replay';
}

export function transportLabel(mode: TransportMode): string {
  if (mode === 'pause' || mode === 'loading') return '미리듣기 일시정지';
  if (mode === 'replay') return '처음부터 다시 재생';
  return '30초 미리듣기 재생';
}

export function PlayIcon() {
  return (
    <svg className="preview-icon preview-icon-play" viewBox="0 0 24 24" aria-hidden="true">
      <path fill="currentColor" d="M8.2 5.6c-.7-.4-1.6.1-1.6.9v11c0 .8.9 1.3 1.6.9l9.2-5.5c.7-.4.7-1.4 0-1.8L8.2 5.6Z" />
    </svg>
  );
}

export function PauseIcon() {
  return (
    <svg className="preview-icon" viewBox="0 0 24 24" aria-hidden="true">
      <path fill="currentColor" d="M7 5.5h3.2v13H7zm6.8 0H17v13h-3.2z" />
    </svg>
  );
}

export function ReplayIcon() {
  return (
    <svg className="preview-icon" viewBox="0 0 24 24" aria-hidden="true">
      <path fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" d="M7.2 8H4.6V5.4" />
      <path fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" d="M5.2 8.4a7 7 0 1 1 .6 7.8" />
    </svg>
  );
}

export function CloseIcon() {
  return (
    <svg className="preview-icon" viewBox="0 0 24 24" aria-hidden="true">
      <path d="M7 7l10 10M17 7 7 17" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
    </svg>
  );
}

function VolumeIcon({ level }: { level: 'mute' | 'low' | 'high' }) {
  return (
    <svg className="preview-icon" viewBox="0 0 24 24" aria-hidden="true">
      <path fill="currentColor" d="M4 9.6h3.1L11 6.2v11.6l-3.9-3.4H4V9.6Z" />
      {level === 'mute' ? (
        <path d="M15 9.4 20 14.4M20 9.4 15 14.4" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
      ) : (
        <path d="M15 9.3a3.3 3.3 0 0 1 0 5.4" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
      )}
      {level === 'high' && (
        <path d="M17.3 7a6.2 6.2 0 0 1 0 10" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
      )}
    </svg>
  );
}

export function TransportGlyph({ mode }: { mode: TransportMode }) {
  if (mode === 'loading') return <span className="preview-spinner" aria-hidden="true" />;
  if (mode === 'pause') return <PauseIcon />;
  if (mode === 'replay') return <ReplayIcon />;
  return <PlayIcon />;
}

export function MiniEqualizer() {
  return (
    <span className="preview-eq is-on" aria-hidden="true">
      <span />
      <span />
      <span />
    </span>
  );
}

export function PreviewTime({ current, duration }: { current: number; duration: number }) {
  return (
    <span className="preview-time">
      {formatPreviewTime(current)}
      <span className="preview-time-sep"> / </span>
      {formatPreviewTime(duration)}
    </span>
  );
}

export function AppleMusicLink({ href }: { href: string }) {
  return (
    <a className="preview-external" href={href} target="_blank" rel="noopener noreferrer">
      Apple Music <span aria-hidden="true">↗</span>
      <span className="sr-only"> (새 창)</span>
    </a>
  );
}

type SeekProps = {
  currentTime: number;
  duration: number;
  onSeek: (seconds: number) => void;
  className?: string;
  label?: string;
};

export function PreviewSeek({ currentTime, duration, onSeek, className, label = '30초 미리듣기 재생 위치' }: SeekProps) {
  const ref = useRef<HTMLDivElement>(null);
  const dragging = useRef(false);
  const [dragTime, setDragTime] = useState<number | null>(null);
  const dur = Number.isFinite(duration) && duration > 0 ? duration : 30;
  const shown = dragTime ?? (Number.isFinite(currentTime) && currentTime > 0 ? currentTime : 0);
  const ratio = clamp(shown / dur, 0, 1);
  const max = Math.max(0, Math.round(dur));
  const now = clamp(Math.round(shown), 0, max);

  const secondsFrom = (clientX: number) => {
    const node = ref.current;
    if (!node) return 0;
    const rect = node.getBoundingClientRect();
    if (rect.width <= 0) return 0;
    return clamp((clientX - rect.left) / rect.width, 0, 1) * dur;
  };

  const onPointerDown = (e: PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();
    e.currentTarget.focus();
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // 포인터 캡처를 거절해도 이동 이벤트는 요소 안에서 이어진다.
    }
    dragging.current = true;
    const t = secondsFrom(e.clientX);
    setDragTime(t);
    onSeek(t);
  };

  const onPointerMove = (e: PointerEvent<HTMLDivElement>) => {
    if (!dragging.current) return;
    const t = secondsFrom(e.clientX);
    setDragTime(t);
    onSeek(t);
  };

  const endDrag = () => {
    if (!dragging.current) return;
    dragging.current = false;
    setDragTime(null);
  };

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    let next: number | null = null;
    if (e.key === 'ArrowLeft' || e.key === 'ArrowDown') next = shown - 3;
    else if (e.key === 'ArrowRight' || e.key === 'ArrowUp') next = shown + 3;
    else if (e.key === 'Home') next = 0;
    else if (e.key === 'End') next = dur;
    else return;
    e.preventDefault();
    onSeek(clamp(next, 0, dur));
  };

  const classes = ['preview-seek', dragTime !== null ? 'is-dragging' : '', className ?? ''].filter(Boolean).join(' ');

  return (
    <div
      ref={ref}
      className={classes}
      role="slider"
      tabIndex={0}
      aria-label={label}
      aria-orientation="horizontal"
      aria-valuemin={0}
      aria-valuemax={max}
      aria-valuenow={now}
      aria-valuetext={`${formatPreviewTime(shown)} / ${formatPreviewTime(dur)}`}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={endDrag}
      onPointerCancel={endDrag}
      onLostPointerCapture={endDrag}
      onKeyDown={onKeyDown}
    >
      <span className="preview-seek-track">
        <span className="preview-seek-fill" style={{ width: `${ratio * 100}%` }} />
      </span>
      <span className="preview-seek-thumb" style={{ left: `${ratio * 100}%` }} />
    </div>
  );
}

type VolumeProps = {
  volume: number;
  muted: boolean;
  onVolume: (value: number) => void;
  onToggleMute: () => void;
};

export function VolumeControl({ volume, muted, onVolume, onToggleMute }: VolumeProps) {
  const ref = useRef<HTMLDivElement>(null);
  const dragging = useRef(false);
  const [dragRatio, setDragRatio] = useState<number | null>(null);
  const shown = dragRatio ?? (muted ? 0 : volume);
  const level = shown === 0 ? 'mute' : shown < 0.45 ? 'low' : 'high';
  const silent = muted || volume === 0;

  const ratioFrom = (clientX: number) => {
    const node = ref.current;
    if (!node) return 0;
    const rect = node.getBoundingClientRect();
    if (rect.width <= 0) return 0;
    return clamp((clientX - rect.left) / rect.width, 0, 1);
  };

  const onPointerDown = (e: PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    e.preventDefault();
    e.currentTarget.focus();
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // 캡처 없이도 슬라이더 영역 안의 드래그는 동작한다.
    }
    dragging.current = true;
    const ratio = ratioFrom(e.clientX);
    setDragRatio(ratio);
    onVolume(ratio);
  };

  const onPointerMove = (e: PointerEvent<HTMLDivElement>) => {
    if (!dragging.current) return;
    const ratio = ratioFrom(e.clientX);
    setDragRatio(ratio);
    onVolume(ratio);
  };

  const endDrag = () => {
    if (!dragging.current) return;
    dragging.current = false;
    setDragRatio(null);
  };

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    const current = muted ? 0 : volume;
    let next: number | null = null;
    if (e.key === 'ArrowLeft' || e.key === 'ArrowDown') next = current - 0.05;
    else if (e.key === 'ArrowRight' || e.key === 'ArrowUp') next = current + 0.05;
    else if (e.key === 'Home') next = 0;
    else if (e.key === 'End') next = 1;
    else return;
    e.preventDefault();
    onVolume(clamp(next, 0, 1));
  };

  return (
    <div className="preview-volume">
      <button
        type="button"
        className="preview-icon-btn"
        aria-label={silent ? '음소거 해제' : '음소거'}
        aria-pressed={silent}
        onClick={onToggleMute}
      >
        <VolumeIcon level={silent ? 'mute' : level} />
      </button>
      <div
        ref={ref}
        className={dragRatio !== null ? 'preview-volume-slider preview-seek is-dragging' : 'preview-volume-slider preview-seek'}
        role="slider"
        tabIndex={0}
        aria-label="음량"
        aria-orientation="horizontal"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={Math.round(shown * 100)}
        aria-valuetext={`${Math.round(shown * 100)}%`}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={endDrag}
        onPointerCancel={endDrag}
        onLostPointerCapture={endDrag}
        onKeyDown={onKeyDown}
      >
        <span className="preview-seek-track">
          <span className="preview-seek-fill" style={{ width: `${shown * 100}%` }} />
        </span>
        <span className="preview-seek-thumb" style={{ left: `${shown * 100}%` }} />
      </div>
    </div>
  );
}
