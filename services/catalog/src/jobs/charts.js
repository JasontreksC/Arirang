import cron from 'node-cron';
import { config } from '../config.js';
import { pool } from '../db/pool.js';
import { createJob, finishJob, markRunning } from '../db/jobs.js';

const DAY_MS = 24 * 60 * 60 * 1000;
const KST_OFFSET_MS = 9 * 60 * 60 * 1000;

// KST 기준 날짜 문자열(YYYY-MM-DD). offsetDays=-1 이면 어제
export function kstDate(offsetDays = 0) {
  return new Date(Date.now() + KST_OFFSET_MS + offsetDays * DAY_MS).toISOString().slice(0, 10);
}

/**
 * 차트 집계는 프로시저로만 한다(AGENTS 5-5). 기준일이 속한 기간을 프로시저가 계산하고, 같은 기간은 교체된다.
 * 작업 이력은 sync_jobs(job_type=chart_build)에 남긴다.
 */
export async function buildChart(chartType, date = kstDate(0)) {
  const jobId = await createJob('chart_build', { chartType, date });
  await markRunning(jobId, 1);
  try {
    await pool.query('CALL sp_build_chart_for_date(?, ?, ?)', [chartType, date, config.chart.minVotes]);
    const [rows] = await pool.query(
      `SELECT s.chart_type, s.period_start, s.period_end,
              (SELECT COUNT(*) FROM chart_entries e WHERE e.snapshot_id = s.snapshot_id) AS entry_count
         FROM chart_snapshots s
        WHERE s.chart_type = ? AND s.period_start <= ? AND s.period_end >= ?`,
      [chartType, date, date],
    );
    await finishJob(jobId, 'succeeded');
    const s = rows[0];
    return { chartType: s.chart_type, periodStart: s.period_start, periodEnd: s.period_end, entryCount: s.entry_count };
  } catch (err) {
    await finishJob(jobId, 'failed', err.message).catch(() => {});
    throw err;
  }
}

// 정기 배치: 자정이 지나면 '어제'가 속한 기간을 확정 집계한다(주간은 월요일, 월간은 1일에 실행되도록 cron 설정)
export function scheduleChartJobs() {
  const jobs = [
    ['daily', config.chart.cronDaily],
    ['weekly', config.chart.cronWeekly],
    ['monthly', config.chart.cronMonthly],
  ];
  for (const [type, expr] of jobs) {
    if (!cron.validate(expr)) throw new Error(`CHART_CRON_${type.toUpperCase()} cron 식이 올바르지 않습니다: ${expr}`);
    cron.schedule(expr, async () => {
      try {
        const r = await buildChart(type, kstDate(-1));
        console.log(`[chart] ${type} ${r.periodStart}~${r.periodEnd} 집계 완료(${r.entryCount}곡)`);
      } catch (err) {
        console.error(`[chart] ${type} 집계 실패:`, err.message);
      }
    }, { timezone: config.chart.timezone });
  }
  console.log(`[chart] 배치 등록(${config.chart.timezone}): daily "${config.chart.cronDaily}", weekly "${config.chart.cronWeekly}", monthly "${config.chart.cronMonthly}"`);
}
