import { useEffect, useMemo, useState } from 'react';
import { extractHues, fallbackPalette, peekCover, type Palette } from './palette';

// url 이 바뀌기 전에는 해시/키워드 팔레트를 바로 쓰고, 커버 색이 준비되면 갈아끼운다.
export function usePalette(url: string | null, seed: string): Palette {
  const fallback = useMemo(() => fallbackPalette(seed), [seed]);
  const [, bump] = useState(0);

  useEffect(() => {
    if (!url) return;
    let live = true;
    extractHues(url).then((stops) => {
      if (live && stops) bump((n) => n + 1);
    });
    return () => {
      live = false;
    };
  }, [url]);

  const cached = url ? peekCover(url) : null;
  return useMemo(() => {
    if (cached) return { stops: cached, source: 'cover' as const, name: null };
    return fallback;
  }, [cached, fallback]);
}
