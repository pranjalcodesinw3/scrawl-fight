import { Hono } from 'hono';
import type { UiResponse } from '@devvit/web/shared';
import { context } from '@devvit/web/server';
import { createPost } from '../core/post';
import { getAllPending } from '../core/redis';
import { runNightlyBracket } from '../core/nightlyJob';

export const menu = new Hono();

menu.post('/post-create', async (c) => {
  try {
    const post = await createPost();

    return c.json<UiResponse>(
      {
        navigateTo: `https://reddit.com/r/${context.subredditName}/comments/${post.id}`,
      },
      200
    );
  } catch (error) {
    console.error(`Error creating post: ${error}`);
    return c.json<UiResponse>(
      {
        showToast: 'Failed to create post',
      },
      400
    );
  }
});

// ---------------------------------------------------------------------------
// Mod-only: moderation queue (spec §8 — human review before bracket eligibility)
// ---------------------------------------------------------------------------

menu.post('/review-drawings', async (c) => {
  const pending = await getAllPending();
  if (pending.length === 0) {
    return c.json<UiResponse>({ showToast: 'No pending drawings to review right now.' }, 200);
  }

  const options = pending
    .sort((a, b) => a.submittedAt - b.submittedAt)
    .map((p) => ({
      label: `${p.drawingId.slice(-8)} — u/${p.userId} — ${p.strokeCount} strokes`,
      value: p.drawingId,
    }));

  return c.json<UiResponse>(
    {
      showForm: {
        name: 'reviewDrawings',
        form: {
          title: 'Review pending drawings',
          description: `${pending.length} drawing(s) passed the heuristic filter and are awaiting a moderator decision.`,
          acceptLabel: 'Apply decisions',
          fields: [
            {
              type: 'select',
              name: 'approve',
              label: 'Approve (enters tonight\'s roster)',
              options,
              multiSelect: true,
            },
            {
              type: 'select',
              name: 'reject',
              label: 'Reject (removed permanently)',
              options,
              multiSelect: true,
            },
          ],
        },
      },
    },
    200
  );
});

// ---------------------------------------------------------------------------
// Mod-only: manual nightly-bracket trigger (real admin control, not a demo)
// ---------------------------------------------------------------------------

menu.post('/run-bracket-now', async (c) => {
  try {
    const result = await runNightlyBracket();
    if (result.skipped) {
      return c.json<UiResponse>({ showToast: 'Not enough approved fighters for a bracket yet.' }, 200);
    }
    return c.json<UiResponse>(
      {
        showToast: `Bracket resolved: ${result.matchesResolved} match(es), champion ${result.champion ?? 'unchanged'}.`,
      },
      200
    );
  } catch (error) {
    console.error(`Error running nightly bracket: ${error}`);
    return c.json<UiResponse>({ showToast: 'Failed to run the bracket.' }, 400);
  }
});
