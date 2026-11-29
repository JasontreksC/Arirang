import { errorDetails, errorMessage } from '../api';

// 서버 ApiError 의 message 와 validation details 를 그대로 보여 준다
export default function ErrorBox({ error }: { error: unknown }) {
  if (error === null || error === undefined) return null;
  const details = errorDetails(error);
  return (
    <div className="error-box" role="alert">
      <p>{errorMessage(error)}</p>
      {details.length > 0 && (
        <ul>
          {details.map((d, i) => (
            <li key={i}>{d}</li>
          ))}
        </ul>
      )}
    </div>
  );
}
