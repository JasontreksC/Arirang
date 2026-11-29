// 능선 두 줄. 멜로디와 고개(아리랑)를 겹친 고유 마크다.
export default function BrandMark() {
  return (
    <svg className="brand-mark" viewBox="0 0 32 32" aria-hidden="true">
      <path
        d="M3 21c3.2-6.5 6.4-6.5 9.6 0s6.4 6.5 9.6 0 6.4-6.5 9.6 0"
        fill="none"
        stroke="currentColor"
        strokeWidth="2.2"
        strokeLinecap="round"
      />
      <path
        d="M3 14c3.2-5 6.4-5 9.6 0s6.4 5 9.6 0 6.4-5 9.6 0"
        fill="none"
        stroke="currentColor"
        strokeWidth="2.2"
        strokeLinecap="round"
        opacity="0.55"
      />
    </svg>
  );
}
