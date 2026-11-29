// 커버에서 색을 뽑고, 실패하면 제목 키워드나 해시로 대체한다.
// 곡 API 에 장르가 없어 제목·아티스트 문자열만 보고 기분을 고른다.

export type Scheme = 'light' | 'dark';

export type HueStop = { h: number; s: number };

export type PaletteSource = 'cover' | 'mood' | 'hash';

export type Palette = {
  stops: [HueStop, HueStop, HueStop];
  source: PaletteSource;
  /** 큐레이션 팔레트 이름. 커버에서 뽑으면 null */
  name: string | null;
};

type Curated = { name: string; hues: [number, number, number] };

// 어두운 밤 위에 올리는 채도 있는 조명. 밝은 파스텔은 라이트 모드에서 washes() 가 만든다.
const CURATED: readonly Curated[] = [
  { name: '단청', hues: [348, 222, 24] },
  { name: '노을', hues: [16, 265, 200] },
  { name: '한강', hues: [208, 338, 36] },
  { name: '무대', hues: [328, 255, 168] },
  { name: '달빛', hues: [262, 330, 210] },
  { name: '등불', hues: [32, 350, 215] },
  { name: '숲', hues: [152, 330, 265] },
  { name: '파도', hues: [196, 250, 18] },
];

// 짧은 음절(록, 팝)은 오탐이 많아 빼 두었다.
const MOODS: readonly { pattern: RegExp; index: number }[] = [
  { pattern: /힙합|hip-?hop|\brap\b/, index: 4 },
  { pattern: /발라드|ballad/, index: 2 },
  { pattern: /재즈|jazz/, index: 5 },
  { pattern: /메탈|metal|\brock\b|록큰롤/, index: 1 },
  { pattern: /트로트|trot/, index: 0 },
  { pattern: /알앤비|r&b|\brnb\b|소울|\bsoul\b/, index: 3 },
  { pattern: /인디|indie|포크|\bfolk\b/, index: 6 },
  { pattern: /클래식|classical/, index: 7 },
  { pattern: /케이팝|k-?pop|댄스|\bdance\b/, index: 3 },
];

const hueCache = new Map<string, [HueStop, HueStop, HueStop]>();
const inflight = new Map<string, Promise<[HueStop, HueStop, HueStop] | null>>();

export function hashString(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function clamp(n: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, n));
}

export function hslToHex(h: number, s: number, l: number): string {
  const hue = ((h % 360) + 360) % 360;
  const a = s * Math.min(l, 1 - l);
  const f = (n: number) => {
    const k = (n + hue / 30) % 12;
    return l - a * Math.max(Math.min(k - 3, 9 - k, 1), -1);
  };
  const hex = [f(0), f(8), f(4)].map((v) => Math.round(clamp(v, 0, 1) * 255).toString(16).padStart(2, '0'));
  return `#${hex.join('')}`;
}

function rgbToHsl(r: number, g: number, b: number): HueStop & { l: number } {
  const rn = r / 255;
  const gn = g / 255;
  const bn = b / 255;
  const max = Math.max(rn, gn, bn);
  const min = Math.min(rn, gn, bn);
  const l = (max + min) / 2;
  if (max === min) return { h: 0, s: 0, l };
  const d = max - min;
  const sat = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  let h = 0;
  if (max === rn) h = (gn - bn) / d + (gn < bn ? 6 : 0);
  else if (max === gn) h = (bn - rn) / d + 2;
  else h = (rn - gn) / d + 4;
  return { h: h * 60, s: sat, l };
}

function hueDist(a: number, b: number): number {
  const d = Math.abs(a - b) % 360;
  return d > 180 ? 360 - d : d;
}

/** 배경 오브에 쓸 세 색. 다크는 어두운 조명, 라이트는 같은 색상의 파스텔. */
export function washes(stops: readonly HueStop[], scheme: Scheme): [string, string, string] {
  const lights = scheme === 'dark' ? [0.34, 0.42, 0.28] : [0.78, 0.86, 0.72];
  return [0, 1, 2].map((i) => {
    const stop = stops[i] ?? stops[0];
    const s = scheme === 'dark' ? clamp(stop.s, 0.46, 0.74) : clamp(stop.s * 0.8, 0.28, 0.5);
    return hslToHex(stop.h, s, lights[i]);
  }) as [string, string, string];
}

function stopsFromHues(hues: readonly number[]): [HueStop, HueStop, HueStop] {
  return [
    { h: hues[0], s: 0.62 },
    { h: hues[1], s: 0.56 },
    { h: hues[2], s: 0.5 },
  ];
}

export function fallbackPalette(seed: string): Palette {
  const text = seed.toLowerCase();
  const mood = MOODS.find((m) => m.pattern.test(text));
  const curated = CURATED[mood ? mood.index : hashString(seed) % CURATED.length];
  return { stops: stopsFromHues(curated.hues), source: mood ? 'mood' : 'hash', name: curated.name };
}

export function paletteKey(palette: Palette | null): string {
  if (!palette) return '';
  return palette.stops.map((s) => `${Math.round(s.h)}:${Math.round(s.s * 100)}`).join('|');
}

export function peekCover(url: string): [HueStop, HueStop, HueStop] | null {
  return hueCache.get(url) ?? null;
}

function padStops(picked: HueStop[]): [HueStop, HueStop, HueStop] | null {
  if (picked.length === 0) return null;
  const base = picked[0];
  const shifts = [0, 36, 208];
  while (picked.length < 3) {
    const shift = shifts[picked.length] ?? picked.length * 40;
    picked.push({ h: (base.h + shift) % 360, s: clamp(base.s * 0.9, 0.4, 0.8) });
  }
  return [picked[0], picked[1], picked[2]];
}

/** 24px 썸네일 픽셀에서 서로 떨어진 색상 3개를 고른다. 무채색 커버는 null. */
export function samplePixels(data: Uint8ClampedArray): [HueStop, HueStop, HueStop] | null {
  const buckets = Array.from({ length: 18 }, () => ({ w: 0, s: 0, h: 0 }));
  for (let i = 0; i < data.length; i += 4) {
    const alpha = data[i + 3] ?? 0;
    if (alpha < 200) continue;
    const { h, s, l } = rgbToHsl(data[i] ?? 0, data[i + 1] ?? 0, data[i + 2] ?? 0);
    if (s < 0.15 || l < 0.07 || l > 0.93) continue;
    const idx = Math.min(17, Math.floor(h / 20));
    const bucket = buckets[idx];
    const w = s * (1 - Math.abs(l - 0.42));
    bucket.w += w;
    bucket.s += s * w;
    bucket.h += h * w;
  }
  const ranked = buckets
    .filter((b) => b.w > 0.2)
    .map((b) => ({ h: b.h / b.w, s: Math.min(1, b.s / b.w), w: b.w }))
    .sort((a, b) => b.w - a.w);
  const picked: HueStop[] = [];
  for (const b of ranked) {
    if (picked.every((p) => hueDist(p.h, b.h) >= 26)) picked.push({ h: b.h, s: b.s });
    if (picked.length === 3) break;
  }
  return padStops(picked);
}

function isHttpUrl(url: string): boolean {
  try {
    const u = new URL(url);
    return u.protocol === 'https:' || u.protocol === 'http:';
  } catch {
    return false;
  }
}

function loadImage(url: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    const timer = window.setTimeout(() => {
      img.onload = null;
      img.onerror = null;
      img.src = '';
      reject(new Error('timeout'));
    }, 8000);
    img.crossOrigin = 'anonymous';
    img.referrerPolicy = 'no-referrer';
    img.onload = () => {
      window.clearTimeout(timer);
      resolve(img);
    };
    img.onerror = () => {
      window.clearTimeout(timer);
      reject(new Error('cover'));
    };
    img.src = url;
  });
}

async function readCover(url: string): Promise<[HueStop, HueStop, HueStop] | null> {
  if (typeof document === 'undefined' || !isHttpUrl(url)) return null;
  try {
    const img = await loadImage(url);
    if (img.naturalWidth === 0 || img.naturalHeight === 0) return null;
    const size = 24;
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) return null;
    ctx.drawImage(img, 0, 0, size, size);
    // 원격 이미지가 CORS 를 안 주면 getImageData 가 SecurityError 를 던진다
    return samplePixels(ctx.getImageData(0, 0, size, size).data);
  } catch {
    return null;
  }
}

export function extractHues(url: string): Promise<[HueStop, HueStop, HueStop] | null> {
  const cached = hueCache.get(url);
  if (cached) return Promise.resolve(cached);
  const pending = inflight.get(url);
  if (pending) return pending;
  const job = readCover(url)
    .then((stops) => {
      if (stops) hueCache.set(url, stops);
      return stops;
    })
    .finally(() => {
      inflight.delete(url);
    });
  inflight.set(url, job);
  return job;
}
