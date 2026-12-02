import { Link } from 'react-router-dom';
import { displayTitle } from '../format';
import { usePreviewPlayer } from '../player';
import Cover from './Cover';
import Glass from './Glass';
import { AppleMusicLink, CloseIcon, PreviewSeek, PreviewTime, TransportGlyph, VolumeControl, transportLabel, transportMode } from './previewParts';

export default function PreviewPlayerBar() {
  const player = usePreviewPlayer();
  const track = player.currentTrack;
  if (!track) return null;

  const title = displayTitle(track);
  const mode = transportMode(true, player.status);
  const failed = player.status === 'error';
  const artist = track.artistNames ?? '아티스트 정보 없음';

  const onSeek = (seconds: number) => {
    if (player.status === 'ended' || player.status === 'error') {
      player.playTrack(track, seconds);
      return;
    }
    player.seek(seconds);
  };

  return (
    <Glass as="section" className="preview-dock" aria-label="30초 미리듣기">
      <div className="preview-dock-seek-mobile">
        <PreviewSeek className="preview-seek-slim" currentTime={player.currentTime} duration={player.duration} onSeek={onSeek} />
      </div>
      {failed && (
        <p className="preview-inline-error" role="alert">
          <span>{player.errorMessage ?? '미리듣기를 재생하지 못했습니다.'}</span>
          <button type="button" onClick={() => player.playTrack(track)}>
            다시 시도
          </button>
        </p>
      )}
      <div className="preview-dock-row">
        <Link to={`/tracks/${track.id}`} className="preview-dock-meta">
          <Cover url={track.coverUrl} alt="" size={44} />
          <span className="preview-dock-copy">
            <span className="track-link">{title.main}</span>
            <span className="artist">{artist}</span>
          </span>
        </Link>
        <span className="preview-dock-time-mobile">
          <PreviewTime current={player.currentTime} duration={player.duration} />
        </span>
        <div className="preview-dock-transport">
          <button type="button" className="preview-play" aria-label={transportLabel(mode)} aria-busy={mode === 'loading'} onClick={player.togglePlay}>
            <TransportGlyph mode={mode} />
          </button>
          <span className="badge preview-dock-badge">30초</span>
          <PreviewSeek currentTime={player.currentTime} duration={player.duration} onSeek={onSeek} />
          <span className="preview-dock-time">
            <PreviewTime current={player.currentTime} duration={player.duration} />
          </span>
        </div>
        <div className="preview-dock-tools">
          <VolumeControl volume={player.volume} muted={player.muted} onVolume={player.setVolume} onToggleMute={player.toggleMute} />
          {track.itunesTrackUrl && <AppleMusicLink href={track.itunesTrackUrl} />}
          <button type="button" className="preview-icon-btn" aria-label="미리듣기 닫기" onClick={player.close}>
            <CloseIcon />
          </button>
        </div>
      </div>
    </Glass>
  );
}
