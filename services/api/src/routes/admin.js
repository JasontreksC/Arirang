import { Router } from 'express';
import { z } from 'zod';
import { parse } from '../middleware/validate.js';
import { requireAdmin } from '../middleware/auth.js';
import { requestChartBuild } from '../services/catalogClient.js';
import { chartType } from './charts.js';

export const adminRouter = Router();

// 차트 수동 재집계(FR-13). 집계는 catalog 가 sp_build_chart_for_date 를 CALL 해서 한다
adminRouter.post('/admin/charts/rebuild', requireAdmin, async (req, res) => {
  const input = parse(z.object({
    chartType,
    date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  }), req.body);
  res.json(await requestChartBuild(input.chartType, input.date));
});
