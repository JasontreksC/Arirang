import Glass from './Glass';
import {
  AppleMusicLink,
  MiniEqualizer,
  PreviewSeek,
  PreviewTime,
  TransportGlyph,
  VolumeControl,
  transportLabel,
  transportMode,
} from './previewParts';
import { toPreviewTrack, usePreviewTrackState, type PreviewTrack } from '../player';

type CardTrack = {
  id: number;
  title: string;
  titleKo: string | null;
  artistNames: string | null;
  albumTitle?: string | null;
  coverUrl: string | null;
  previewUrl: string | null;
  itunesTrackUrl: string | null;
};

export default function TrackPreviewCard({ track }: { track: CardTrack }) {
  if (!track.previewUrl) {
    return <p className="preview-unavailable">이 곡은 30초 미리듣기를 지원하지 않습니다.</p>;
  }
  return <ReadyCard track={track} previewUrl={track.previewUrl} />;
}

function ReadyCard({ track, previewUrl }: { track: CardTrack; previewUrl: string }) {
  const player = usePreviewTrackState(track.id, previewUrl);
  const preview: PreviewTrack = toPreviewTrack({ ...track, previewUrl });
  const mode = transportMode(player.active, player.status);
  const playing = player.active && player.status === 'playing';
  const failed = player.active && player.status === 'error';

  const onToggle = () => {
    if (player.active) player.togglePlay();
    else player.playTrack(preview);
  };

  // 아직 이 곡이 로드되지 않았거나 끝났으면, 고른 위치에서 바로 재생한다.
  const onSeek = (seconds: number) => {
    if (!player.active || player.status === 'ended' || player.status === 'error' || player.status === 'idle') {
      player.playTrack(preview, seconds);
      return;
    }
    player.seek(seconds);
  };

  return (
    <Glass as="section" className="preview-card" aria-label="30초 미리듣기">
      <div className="preview-card-head">
        <p className="eyebrow">30초 미리듣기</p>
        <span className="badge">iTunes</span>
        {playing && <MiniEqualizer />}
        {track.itunesTrackUrl && <AppleMusicLink href={track.itunesTrackUrl} />}
      </div>
      <div className="preview-card-body">
        <button type="button" className="preview-play" aria-label={transportLabel(mode)} aria-busy={mode === 'loading'} onClick={onToggle}>
          <TransportGlyph mode={mode} />
        </button>
        <PreviewSeek currentTime={player.currentTime} duration={player.duration} onSeek={onSeek} />
        <PreviewTime current={player.currentTime} duration={player.duration} />
        <VolumeControl volume={player.volume} muted={player.muted} onVolume={player.setVolume} onToggleMute={player.toggleMute} />
      </div>
      {failed && (
        <p className="preview-inline-error" role="alert">
          <span>{player.errorMessage ?? '미리듣기를 재생하지 못했습니다.'}</span>
          <button type="button" onClick={() => player.playTrack(preview)}>
            다시 시도
          </button>
        </p>
      )}
    </Glass>
  );
}
