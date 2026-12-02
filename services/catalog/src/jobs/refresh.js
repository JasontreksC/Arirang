import cron from 'node-cron';
import { config } from '../config.js';
import { startRefresh } from './artistSync.js';

// 차트 배치(기본 00:10 일간, 00:20 주간, 00:30 월간)와 겹치지 않게 기본은 01:00.
// 갱신이 23시간을 넘기지 않으면 다음 날 차트와도 겹치지 않는다. 타임존은 CHART_TIMEZONE 을 재사용한다.
export function scheduleCatalogRefresh() {
  const expr = config.refresh.cron;
  if (!cron.validate(expr)) {
    throw new Error(`CATALOG_REFRESH_CRON 식이 올바르지 않습니다: ${expr}`);
  }
  cron.schedule(expr, () => {
    startRefresh('cron')
      .then((result) => {
        if (result.skipped) console.log(`[refresh] 정기 실행 건너뜀 #${result.jobId}`);
      })
      .catch((err) => console.error('[refresh] 예약 실행 실패:', err.message));
  }, { timezone: config.chart.timezone });
  console.log(`[catalog] 갱신 배치 등록(${config.chart.timezone}): "${expr}"`);
}
