// 앱 전체에서 미리듣기 <audio> 는 이 프로바이더의 하나뿐이다.
// 진행 시각을 React state 로 올리면 매 프레임 트리가 다시 그려지므로, 스냅샷은 스토어에 두고 구독자만 고른다.
import { createContext, useContext, useEffect, useRef, useSyncExternalStore, type ReactNode, type RefObject } from 'react';

export type PreviewTrack = {
  id: number;
  title: string;
  titleKo: string | null;
  artistNames: string | null;
  albumTitle?: string | null;
  coverUrl: string | null;
  previewUrl: string;
  itunesTrackUrl?: string | null;
};

export type PreviewStatus = 'idle' | 'loading' | 'playing' | 'paused' | 'ended' | 'error';

export type PreviewSnapshot = {
  currentTrack: PreviewTrack | null;
  status: PreviewStatus;
  currentTime: number;
  duration: number;
  volume: number;
  muted: boolean;
  errorMessage: string | null;
};

export type PreviewActions = {
  playTrack: (track: PreviewTrack, startAt?: number) => void;
  togglePlay: () => void;
  seek: (seconds: number) => void;
  setVolume: (v: number) => void;
  toggleMute: () => void;
  close: () => void;
};

const VOLUME_KEY = 'arirang.preview.volume';
const MUTED_KEY = 'arirang.preview.muted';
const DEFAULT_DURATION = 30;
const DEFAULT_VOLUME = 0.85;
const PREVIEW_ERROR = '미리듣기를 재생하지 못했습니다.';

function clamp(n: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, n));
}

function readVolume(): number {
  try {
    const raw = localStorage.getItem(VOLUME_KEY);
    if (raw === null) return DEFAULT_VOLUME;
    const n = Number(raw);
    return Number.isFinite(n) ? clamp(n, 0, 1) : DEFAULT_VOLUME;
  } catch {
    return DEFAULT_VOLUME;
  }
}

function readMuted(): boolean {
  try {
    return localStorage.getItem(MUTED_KEY) === '1';
  } catch {
    return false;
  }
}

function writeStorage(volume: number, muted: boolean) {
  try {
    localStorage.setItem(VOLUME_KEY, String(volume));
    localStorage.setItem(MUTED_KEY, muted ? '1' : '0');
  } catch {
    // 사생활 보호 모드 등에서는 다음 방문에 볼륨을 복원하지 않는다.
  }
}

function usableDuration(audio: HTMLAudioElement, fallback: number): number {
  return Number.isFinite(audio.duration) && audio.duration > 0 ? audio.duration : fallback;
}

function isAbortError(err: unknown): boolean {
  return err instanceof DOMException && err.name === 'AbortError';
}

let snapshot: PreviewSnapshot = {
  currentTrack: null,
  status: 'idle',
  currentTime: 0,
  duration: DEFAULT_DURATION,
  volume: readVolume(),
  muted: readMuted(),
  errorMessage: null,
};

const listeners = new Set<() => void>();

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function getSnapshot(): PreviewSnapshot {
  return snapshot;
}

function commit(patch: Partial<PreviewSnapshot>) {
  snapshot = { ...snapshot, ...patch };
  listeners.forEach((listener) => listener());
}

export function toPreviewTrack(track: {
  id: number;
  title: string;
  titleKo: string | null;
  artistNames: string | null;
  albumTitle?: string | null;
  coverUrl: string | null;
  previewUrl: string;
  itunesTrackUrl?: string | null;
}): PreviewTrack {
  return {
    id: track.id,
    title: track.title,
    titleKo: track.titleKo,
    artistNames: track.artistNames,
    albumTitle: track.albumTitle ?? null,
    coverUrl: track.coverUrl,
    previewUrl: track.previewUrl,
    itunesTrackUrl: track.itunesTrackUrl ?? null,
  };
}

const INACTIVE_BUTTON = { active: false, status: 'idle', ratio: 0 } as const;

export type PreviewButtonState =
  | { active: false; status: 'idle'; ratio: 0 }
  | { active: true; status: PreviewStatus; ratio: number };

let buttonSnap: PreviewSnapshot | null = null;
const buttonValues = new Map<string, PreviewButtonState>();

function selectButton(id: number, previewUrl: string): PreviewButtonState {
  if (buttonSnap !== snapshot) {
    buttonValues.clear();
    buttonSnap = snapshot;
  }
  const key = `${id}\n${previewUrl}`;
  const hit = buttonValues.get(key);
  if (hit) return hit;
  const current = snapshot.currentTrack;
  const active = current !== null && current.id === id && current.previewUrl === previewUrl;
  if (!active) {
    buttonValues.set(key, INACTIVE_BUTTON);
    return INACTIVE_BUTTON;
  }
  const value: PreviewButtonState = {
    active: true,
    status: snapshot.status,
    ratio: snapshot.duration > 0 ? clamp(snapshot.currentTime / snapshot.duration, 0, 1) : 0,
  };
  buttonValues.set(key, value);
  return value;
}

export type PreviewTrackState = {
  active: boolean;
  status: PreviewStatus;
  currentTime: number;
  duration: number;
  volume: number;
  muted: boolean;
  errorMessage: string | null;
};

let cardHit: { id: number; url: string | null; value: PreviewTrackState } | null = null;

function sameTrackState(a: PreviewTrackState, b: PreviewTrackState): boolean {
  return (
    a.active === b.active &&
    a.status === b.status &&
    a.currentTime === b.currentTime &&
    a.duration === b.duration &&
    a.volume === b.volume &&
    a.muted === b.muted &&
    a.errorMessage === b.errorMessage
  );
}

// 재생 시각이 바뀌어도, 이 곡이 현재 곡이 아니면 같은 객체를 돌려 카드가 매 프레임 다시 그려지지 않게 한다.
function selectTrack(id: number, previewUrl: string | null): PreviewTrackState {
  const current = snapshot.currentTrack;
  const active = previewUrl !== null && current !== null && current.id === id && current.previewUrl === previewUrl;
  const next: PreviewTrackState = {
    active,
    status: active ? snapshot.status : 'idle',
    currentTime: active ? snapshot.currentTime : 0,
    duration: active ? snapshot.duration : DEFAULT_DURATION,
    volume: snapshot.volume,
    muted: snapshot.muted,
    errorMessage: active ? snapshot.errorMessage : null,
  };
  if (cardHit && cardHit.id === id && cardHit.url === previewUrl && sameTrackState(cardHit.value, next)) return cardHit.value;
  cardHit = { id, url: previewUrl, value: next };
  return next;
}

function createController(audioRef: RefObject<HTMLAudioElement | null>): { actions: PreviewActions; attach: (el: HTMLAudioElement) => () => void } {
  let req = 0;
  let raf = 0;
  let pending: number | null = null;
  let reduced = false;
  let durationFallback = DEFAULT_DURATION;
  // 소스 교체용 pause 가 상태 머신을 'paused' 로 덮어쓰지 않게 한다.
  let swapping = false;
  let playGen = 0;

  const el = () => audioRef.current;

  const stopRaf = () => {
    if (raf !== 0) cancelAnimationFrame(raf);
    raf = 0;
  };

  const tick = () => {
    const audio = el();
    if (!audio || audio.paused || audio.ended || reduced) {
      raf = 0;
      return;
    }
    if (snapshot.currentTime !== audio.currentTime) commit({ currentTime: audio.currentTime });
    raf = requestAnimationFrame(tick);
  };

  const startRaf = () => {
    if (reduced || raf !== 0) return;
    raf = requestAnimationFrame(tick);
  };

  const applySeek = (seconds: number): number => {
    const audio = el();
    const fallback = durationFallback > 0 ? durationFallback : DEFAULT_DURATION;
    const d = audio ? usableDuration(audio, fallback) : fallback;
    const t = clamp(seconds, 0, d);
    if (!audio) return t;
    if (audio.readyState >= 1) {
      try {
        audio.currentTime = t;
        pending = null;
      } catch {
        pending = t;
      }
    } else {
      pending = t;
    }
    return t;
  };

  const fail = (id: number) => {
    if (req !== id) return;
    stopRaf();
    commit({ status: 'error', errorMessage: PREVIEW_ERROR });
  };

  const watchPlay = (pendingPlay: Promise<void> | undefined, id: number) => {
    playGen = id;
    if (!pendingPlay) return;
    void pendingPlay.then(
      () => {
        if (req !== id) return;
      },
      (err: unknown) => {
        if (req !== id || isAbortError(err)) return;
        fail(id);
      },
    );
  };

  const startPlayback = () => {
    const audio = el();
    if (!audio) return;
    const id = ++req;
    // play() 가 동기 playing 을 쏘기 전에 세대를 맞춰 둔다.
    playGen = id;
    commit({ status: 'loading', errorMessage: null });
    watchPlay(audio.play(), id);
  };

  const loadAndPlay = (track: PreviewTrack, startAt: number) => {
    const audio = el();
    if (!audio) return;
    const id = ++req;
    durationFallback = DEFAULT_DURATION;
    const t = clamp(startAt, 0, DEFAULT_DURATION);
    pending = t;
    stopRaf();
    commit({
      currentTrack: track,
      status: 'loading',
      currentTime: t,
      duration: DEFAULT_DURATION,
      errorMessage: null,
    });
    swapping = true;
    audio.pause();
    audio.src = track.previewUrl;
    audio.load();
    swapping = false;
    playGen = id;
    watchPlay(audio.play(), id);
  };

  const sameTrack = (track: PreviewTrack) => {
    const current = snapshot.currentTrack;
    return current !== null && current.id === track.id && current.previewUrl === track.previewUrl;
  };

  const playTrack = (track: PreviewTrack, startAt?: number) => {
    const audio = el();
    if (!audio) return;
    const same = sameTrack(track);
    const st = snapshot.status;

    if (!same || st === 'idle' || st === 'error') {
      loadAndPlay(track, startAt ?? 0);
      return;
    }

    if (startAt !== undefined) {
      const t = applySeek(startAt);
      const patch: Partial<PreviewSnapshot> = { currentTime: t };
      if (st === 'ended') patch.status = 'paused';
      commit(patch);
      if (st === 'paused' || st === 'ended') startPlayback();
      return;
    }

    if (st === 'playing' || st === 'loading') {
      req += 1;
      stopRaf();
      swapping = true;
      audio.pause();
      swapping = false;
      commit({ status: 'paused', currentTime: Number.isFinite(audio.currentTime) ? audio.currentTime : snapshot.currentTime });
      return;
    }

    if (st === 'ended') {
      const t = applySeek(0);
      commit({ currentTime: t, status: 'paused' });
      startPlayback();
      return;
    }

    startPlayback();
  };

  const seek = (seconds: number) => {
    if (!snapshot.currentTrack || !el()) return;
    const t = applySeek(seconds);
    const patch: Partial<PreviewSnapshot> = { currentTime: t };
    if (snapshot.status === 'ended') patch.status = 'paused';
    commit(patch);
  };

  const setVolume = (v: number) => {
    const volume = clamp(v, 0, 1);
    const audio = el();
    if (audio) {
      audio.volume = volume;
      audio.muted = false;
    }
    writeStorage(volume, false);
    commit({ volume, muted: false });
  };

  const toggleMute = () => {
    const muted = !snapshot.muted;
    let volume = snapshot.volume;
    if (!muted && volume === 0) volume = DEFAULT_VOLUME;
    const audio = el();
    if (audio) {
      audio.muted = muted;
      audio.volume = volume;
    }
    writeStorage(volume, muted);
    commit({ muted, volume });
  };

  const close = () => {
    const audio = el();
    req += 1;
    pending = null;
    stopRaf();
    durationFallback = DEFAULT_DURATION;
    commit({
      currentTrack: null,
      status: 'idle',
      currentTime: 0,
      duration: DEFAULT_DURATION,
      errorMessage: null,
    });
    if (!audio) return;
    swapping = true;
    audio.pause();
    audio.removeAttribute('src');
    try {
      audio.load();
    } catch {
      // 소스를 비운 뒤의 load 는 일부 브라우저에서 예외가 난다.
    }
    swapping = false;
  };

  const togglePlay = () => {
    const track = snapshot.currentTrack;
    if (!track) return;
    playTrack(track);
  };

  const applyPending = (audio: HTMLAudioElement) => {
    const d = usableDuration(audio, durationFallback || DEFAULT_DURATION);
    durationFallback = d;
    const patch: Partial<PreviewSnapshot> = {};
    if (snapshot.duration !== d) patch.duration = d;
    if (pending !== null && audio.readyState >= 1) {
      const t = clamp(pending, 0, d);
      try {
        if (Math.abs(audio.currentTime - t) > 0.2) audio.currentTime = t;
      } catch {
        // 아직 탐색 불가. 다음 canplay 에서 다시 시도한다.
      }
      if (Math.abs(audio.currentTime - t) <= 0.35) {
        pending = null;
        patch.currentTime = audio.currentTime;
      }
    }
    if (patch.duration !== undefined || patch.currentTime !== undefined) commit(patch);
  };

  const attach = (audio: HTMLAudioElement) => {
    audio.volume = snapshot.volume;
    audio.muted = snapshot.muted;

    const onLoaded = () => applyPending(audio);
    const onTime = () => {
      if (raf !== 0) return;
      if (!snapshot.currentTrack) return;
      if (snapshot.currentTime === audio.currentTime) return;
      commit({ currentTime: audio.currentTime });
    };
    const onPlaying = () => {
      if (playGen !== req) return;
      if (!snapshot.currentTrack || audio.paused) return;
      commit({ status: 'playing', errorMessage: null, currentTime: audio.currentTime });
      startRaf();
    };
    const onPause = () => {
      if (swapping || snapshot.status === 'loading') return;
      stopRaf();
      if (!snapshot.currentTrack || audio.ended) return;
      if (snapshot.status === 'idle' || snapshot.status === 'error' || snapshot.status === 'ended') return;
      commit({ status: 'paused', currentTime: audio.currentTime });
    };
    const onEnded = () => {
      if (playGen !== req) return;
      stopRaf();
      if (!snapshot.currentTrack) return;
      const end = usableDuration(audio, durationFallback);
      durationFallback = end;
      commit({ status: 'ended', currentTime: end, duration: end });
    };
    const onWaiting = () => {
      if (snapshot.status === 'playing') commit({ status: 'loading' });
    };
    const onError = () => {
      if (playGen !== req) return;
      if (!snapshot.currentTrack || snapshot.status === 'error') return;
      if (!audio.getAttribute('src')) return;
      stopRaf();
      commit({ status: 'error', errorMessage: PREVIEW_ERROR });
    };

    audio.addEventListener('loadedmetadata', onLoaded);
    audio.addEventListener('durationchange', onLoaded);
    audio.addEventListener('loadeddata', onLoaded);
    audio.addEventListener('canplay', onLoaded);
    audio.addEventListener('timeupdate', onTime);
    audio.addEventListener('playing', onPlaying);
    audio.addEventListener('pause', onPause);
    audio.addEventListener('ended', onEnded);
    audio.addEventListener('waiting', onWaiting);
    audio.addEventListener('error', onError);

    const mq = window.matchMedia('(prefers-reduced-motion: reduce)');
    const onMq = () => {
      reduced = mq.matches;
      if (mq.matches) stopRaf();
      else if (!audio.paused && !audio.ended && snapshot.status === 'playing') startRaf();
    };
    reduced = mq.matches;
    mq.addEventListener('change', onMq);

    return () => {
      stopRaf();
      mq.removeEventListener('change', onMq);
      audio.removeEventListener('loadedmetadata', onLoaded);
      audio.removeEventListener('durationchange', onLoaded);
      audio.removeEventListener('loadeddata', onLoaded);
      audio.removeEventListener('canplay', onLoaded);
      audio.removeEventListener('timeupdate', onTime);
      audio.removeEventListener('playing', onPlaying);
      audio.removeEventListener('pause', onPause);
      audio.removeEventListener('ended', onEnded);
      audio.removeEventListener('waiting', onWaiting);
      audio.removeEventListener('error', onError);
    };
  };

  return {
    actions: { playTrack, togglePlay, seek, setVolume, toggleMute, close },
    attach,
  };
}

const ActionsContext = createContext<PreviewActions | null>(null);

function useActions(): PreviewActions {
  const actions = useContext(ActionsContext);
  if (!actions) throw new Error('미리듣기 플레이어는 PreviewPlayerProvider 안에서만 쓸 수 있습니다.');
  return actions;
}

export function usePreviewActions(): PreviewActions {
  return useActions();
}

export function PreviewPlayerProvider({ children }: { children: ReactNode }) {
  const audioRef = useRef<HTMLAudioElement>(null);
  const controller = useRef<ReturnType<typeof createController> | null>(null);
  if (controller.current === null) controller.current = createController(audioRef);

  useEffect(() => {
    const audio = audioRef.current;
    if (!audio || !controller.current) return;
    return controller.current.attach(audio);
  }, []);

  return (
    <ActionsContext.Provider value={controller.current.actions}>
      {children}
      {/* controls 속성을 두지 않는다. 조작은 커스텀 UI 만 담당한다. */}
      <audio ref={audioRef} className="preview-audio" preload="none" aria-hidden="true" />
    </ActionsContext.Provider>
  );
}

export function usePreviewPlayer(): PreviewSnapshot & PreviewActions {
  const snap = useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
  const actions = useActions();
  return { ...snap, ...actions };
}

export function usePreviewOpen(): boolean {
  const open = useSyncExternalStore(subscribe, () => getSnapshot().currentTrack !== null, () => getSnapshot().currentTrack !== null);
  useActions();
  return open;
}

export function usePreviewButtonState(id: number, previewUrl: string): PreviewButtonState {
  const state = useSyncExternalStore(
    subscribe,
    () => selectButton(id, previewUrl),
    () => selectButton(id, previewUrl),
  );
  useActions();
  return state;
}

export function usePreviewTrackState(id: number, previewUrl: string | null): PreviewTrackState & PreviewActions {
  const state = useSyncExternalStore(
    subscribe,
    () => selectTrack(id, previewUrl),
    () => selectTrack(id, previewUrl),
  );
  const actions = useActions();
  return { ...state, ...actions };
}
