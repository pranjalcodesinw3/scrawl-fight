import { context, reddit } from "@devvit/web/server";
import { setMainPostId } from "./redis";

export const createPost = async () => {
  const subredditName = context.subredditName;
  if (!subredditName) throw new Error("createPost: missing context.subredditName");
  const post = await reddit.submitCustomPost({
    title: "Scroll Fighter: draw a fighter, brawl tonight",
    entry: "default",
    subredditName,
    textFallback: {
      text: "Scroll Fighter: draw a 1-bit fighter. Spar the champ. Grudge a friend.",
    },
  });
  await setMainPostId(post.id);
  return post;
};
