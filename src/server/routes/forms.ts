import { Hono } from 'hono';
import type { UiResponse } from '@devvit/web/shared';
import { addToRoster, deleteFighter, removePending } from '../core/redis';

export const forms = new Hono();

type ReviewDrawingsValues = {
  approve?: string[];
  reject?: string[];
};

// ---------------------------------------------------------------------------
// Moderation queue decision (spec §8) — approve moves a drawing into
// tonight's roster, reject deletes it permanently. Anything left unselected
// simply stays in the pending queue for a future review pass.
// ---------------------------------------------------------------------------

forms.post('/review-drawings-submit', async (c) => {
  const values = await c.req.json<ReviewDrawingsValues>();
  const approve = values.approve ?? [];
  const reject = values.reject ?? [];

  await Promise.all([
    ...approve.map(async (id) => {
      await addToRoster(id);
      await removePending(id);
    }),
    ...reject.map(async (id) => {
      await deleteFighter(id);
      await removePending(id);
    }),
  ]);

  return c.json<UiResponse>(
    {
      showToast: `Approved ${approve.length}, rejected ${reject.length}.`,
    },
    200
  );
});
