import { useState, type CSSProperties } from 'react';

type Props = {
  url: string | null;
  alt: string;
  size?: number;
  /** 첫 화면에 보이는 커버는 지연 로딩하지 않는다 */
  eager?: boolean;
};

// 외부 커버 URL 이 없거나 깨지면 자리표시자를 보여 준다
export default function Cover({ url, alt, size = 56, eager = false }: Props) {
  const [failedUrl, setFailedUrl] = useState<string | null>(null);
  const style = { '--cover-size': `${size}px` } as CSSProperties;
  const missing = !url || failedUrl === url;

  return (
    <span className="cover-frame" style={style}>
      {missing ? (
        <span className="cover cover-placeholder" role="img" aria-label={`${alt} 커버 없음`}>
          <span aria-hidden="true">♪</span>
        </span>
      ) : (
        <img
          className="cover"
          src={url}
          alt={alt}
          width={size}
          height={size}
          loading={eager ? 'eager' : 'lazy'}
          fetchPriority={eager ? 'high' : 'auto'}
          decoding="async"
          referrerPolicy="no-referrer"
          onError={() => setFailedUrl(url)}
        />
      )}
    </span>
  );
}
