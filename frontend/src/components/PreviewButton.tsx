import { displayTitle } from '../format';
import { toPreviewTrack, usePreviewActions, usePreviewButtonState } from '../player';
import { PauseIcon, PlayIcon, ReplayIcon } from './previewParts';

type Previewable = {
  id: number;
  title: string;
  titleKo: string | null;
  artistNames: string | null;
  albumTitle?: string | null;
  coverUrl: string | null;
  previewUrl: string | null;
  itunesTrackUrl?: string | null;
};

const RING_R = 15.5;
const RING_C = 2 * Math.PI * RING_R;

// 목록용 40px 원형 버튼. previewUrl 이 없는 곡은 그리지 않는다.
export default function PreviewButton({ track }: { track: Previewable }) {
  const previewUrl = track.previewUrl;
  const state = usePreviewButtonState(track.id, previewUrl ?? '');
  const { playTrack } = usePreviewActions();
  if (!previewUrl) return null;

  const title = displayTitle(track).main;
  const isPlaying = state.active && (state.status === 'playing' || state.status === 'loading');
  const ratio = state.active ? state.ratio : 0;
  const label = isPlaying ? `${title} 미리듣기 일시정지` : `${title} 30초 미리듣기 재생`;
  const className = ['preview-btn', state.active ? 'is-current' : '', isPlaying ? 'is-playing' : ''].filter(Boolean).join(' ');

  return (
    <button
      type="button"
      className={className}
      aria-label={label}
      aria-pressed={isPlaying}
      onClick={(e) => {
        e.preventDefault();
        e.stopPropagation();
        playTrack(
          toPreviewTrack({
            ...track,
            previewUrl,
          }),
        );
      }}
    >
      {state.active && (
        <svg className="preview-ring" viewBox="0 0 40 40" aria-hidden="true">
          <circle className="preview-ring-track" cx="20" cy="20" r={RING_R} />
          {ratio > 0.004 && (
            <circle
              className="preview-ring-value"
              cx="20"
              cy="20"
              r={RING_R}
              strokeDasharray={RING_C}
              strokeDashoffset={RING_C * (1 - ratio)}
            />
          )}
        </svg>
      )}
      {state.active && state.status === 'loading' ? (
        <span className="preview-spinner" aria-hidden="true" />
      ) : state.active && state.status === 'playing' ? (
        <PauseIcon />
      ) : state.active && state.status === 'ended' ? (
        <ReplayIcon />
      ) : (
        <PlayIcon />
      )}
    </button>
  );
}
