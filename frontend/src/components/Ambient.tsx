import { createContext, useCallback, useContext, useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { fallbackPalette, paletteKey, washes, type Palette, type Scheme } from '../lib/palette';

function readScheme(): Scheme {
  return window.matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark';
}

function useScheme(): Scheme {
  const [scheme, setScheme] = useState<Scheme>(readScheme);
  useEffect(() => {
    const mq = window.matchMedia('(prefers-color-scheme: light)');
    const apply = () => setScheme(mq.matches ? 'light' : 'dark');
    apply();
    mq.addEventListener('change', apply);
    return () => mq.removeEventListener('change', apply);
  }, []);
  return scheme;
}

const WashContext = createContext<(palette: Palette | null) => void>(() => {});

// 페이지가 커버/시드 팔레트를 배경에 올린다. 언마운트 때 지우지 않아 화면 전환이 끊기지 않는다.
export function usePageWash(palette: Palette | null) {
  const setWash = useContext(WashContext);
  const ref = useRef(palette);
  ref.current = palette;
  const key = paletteKey(palette);
  useEffect(() => {
    setWash(ref.current);
  }, [key, setWash]);
}

export default function AmbientProvider({ children }: { children: ReactNode }) {
  const scheme = useScheme();
  const [override, setOverride] = useState<Palette | null>(null);
  const setWash = useCallback((palette: Palette | null) => {
    setOverride(palette);
  }, []);
  const palette = override ?? fallbackPalette('arirang');
  const [a, b, c] = washes(palette.stops, scheme);
  const style = { '--wash-a': a, '--wash-b': b, '--wash-c': c } as CSSProperties;
  const tag = palette.name ? `${palette.source}:${palette.name}` : palette.source;

  return (
    <WashContext.Provider value={setWash}>
      <div className="app-shell" style={style} data-atmosphere={tag}>
        <div className="ambient" aria-hidden="true">
          <div className="orb-drift drift-a">
            <span className="orb" style={{ backgroundColor: a }} />
          </div>
          <div className="orb-drift drift-b">
            <span className="orb" style={{ backgroundColor: b }} />
          </div>
          <div className="orb-drift drift-c">
            <span className="orb" style={{ backgroundColor: c }} />
          </div>
          <div className="ambient-vignette" />
          <div className="ambient-grain" />
        </div>
        {children}
      </div>
    </WashContext.Provider>
  );
}
