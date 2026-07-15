/**
 * Scroll Fighter splash (inline feed card). Light DOM only, no Phaser.
 * Titles use real CSS type so they never overflow the mobile feed.
 */
import { requestExpandedMode } from "@devvit/web/client";
import type { InitApiResponse } from "../shared/api";
import { crestChipHtml, friendChallengeHtml, wireFriendChallenge } from "./lib/crestUi";
import { fallbackCrest } from "../shared/crest";

const startButton = document.getElementById("start-button") as HTMLButtonElement;

startButton.addEventListener("click", (e) => {
  requestExpandedMode(e, "game");
});

void (async () => {
  try {
    const res = await fetch("/api/init", { headers: { accept: "application/json" } });
    if (!res.ok) return;
    const data = (await res.json()) as InitApiResponse;

    if (data.champion) {
      const champEl = document.getElementById("champion-line");
      if (champEl) {
        champEl.textContent = data.championCrest
          ? `Champion: u/${data.championCrest.username}`
          : `Champion: ${data.champion.nickname}`;
      }
      const inkHost = document.getElementById("champ-ink");
      if (inkHost && Array.isArray(data.champion.vertices) && data.champion.vertices.length >= 3) {
        inkHost.hidden = false;
        inkHost.innerHTML = championSilhouetteSvg(data.champion.vertices);
      }
    }

    const rosterEl = document.getElementById("roster-line");
    if (rosterEl && typeof data.rosterSize === "number" && data.rosterSize > 0) {
      const n = data.rosterSize;
      rosterEl.innerHTML = `Tonight <span class="roster-count">${n}</span> fighter${n === 1 ? "" : "s"} entered`;
    }

    const crestSlot = document.getElementById("crest-slot");
    const friendSlot = document.getElementById("friend-slot");
    if (data.username && crestSlot) {
      const crest = data.crest ?? fallbackCrest(data.username);
      crestSlot.innerHTML = crestChipHtml(crest);
      crestSlot.hidden = false;
      if (friendSlot) {
        friendSlot.innerHTML = friendChallengeHtml("ink_rival");
        friendSlot.hidden = false;
        wireFriendChallenge(friendSlot, {
          game: "Scroll Fighter",
          challenger: data.username,
          hookFor: (target) =>
            `Draw a fighter tonight and spar me. ${crest.renownLabel} ink vs u/${target}. Winner owns the feed.`,
        });
      }
    }
  } catch (err) {
    console.error("[splash] init failed:", err);
  }
})();

function championSilhouetteSvg(vertices: [number, number][]): string {
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  for (const [x, y] of vertices) {
    minX = Math.min(minX, x);
    maxX = Math.max(maxX, x);
    minY = Math.min(minY, y);
    maxY = Math.max(maxY, y);
  }
  const bw = Math.max(1, maxX - minX);
  const bh = Math.max(1, maxY - minY);
  const pad = 8;
  const size = 96;
  const scale = (size - pad * 2) / Math.max(bw, bh);
  const ox = size / 2 - ((minX + maxX) / 2) * scale;
  const oy = size / 2 - ((minY + maxY) / 2) * scale;
  const pts = vertices
    .map(([x, y]) => `${(x * scale + ox).toFixed(1)},${(y * scale + oy).toFixed(1)}`)
    .join(" ");
  return `<svg viewBox="0 0 ${size} ${size}" width="64" height="64" aria-hidden="true">
    <polygon points="${pts}" fill="#2b2233" fill-opacity="0.88" stroke="#a8382b" stroke-width="1.5"/>
  </svg>`;
}
