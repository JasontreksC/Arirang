import { createJob, finishJob, markRunning, setProgress } from '../db/jobs.js';

// catalog 내부 작업 큐: 가져오기 작업을 한 번에 하나씩 실행한다(외부 API 호출이 몰리지 않게).
// 작업 상태는 sync_jobs 에 남겨 api·관리자가 진행 상황을 볼 수 있게 한다.
let chain = Promise.resolve();

/**
 * @param {string} jobType sync_jobs.job_type
 * @param {object} params  sync_jobs.params(JSON)
 * @param {(ctx: {jobId:number, progress:(done:number,total:number)=>Promise<void>, start:(total:number)=>Promise<void>}) => Promise<string|null>} run
 *        성공 시 경고 메시지(일부 항목 실패 등)를 돌려줄 수 있다
 */
export async function enqueue(jobType, params, requestedBy, run) {
  const jobId = await createJob(jobType, params, requestedBy);
  chain = chain.then(async () => {
    const ctx = {
      jobId,
      start: (total) => markRunning(jobId, total),
      progress: (done, total) => setProgress(jobId, done, total),
    };
    try {
      const warning = await run(ctx);
      await finishJob(jobId, 'succeeded', warning ?? null);
      console.log(`[job ${jobId}] ${jobType} 완료${warning ? ` (${warning})` : ''}`);
    } catch (err) {
      console.error(`[job ${jobId}] ${jobType} 실패:`, err.message);
      await finishJob(jobId, 'failed', err.message).catch(() => {});
    }
  });
  return jobId;
}
