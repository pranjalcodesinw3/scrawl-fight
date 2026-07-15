import { reddit } from '@devvit/web/server';
import { setMainPostId } from './redis';

export const createPost = async () => {
  const post = await reddit.submitCustomPost({
    title: 'Scroll Fighter: draw a fighter, brawl tonight',
  });
  // The nightly bracket auto-comment (core/nightlyJob.ts) needs a post to
  // comment on; the most recently created post is treated as the game's
  // one persistent arena post.
  await setMainPostId(post.id);
  return post;
};
