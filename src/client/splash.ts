/**
 * SCRAWL BRAWL — splash card (inline view, spec §12). Deliberately light:
 * no Phaser here, only the shared ink-glyph SVG renderer. A quick, non-
 * blocking fetch shows the defending champion and roster size if available.
 */
import { requestExpandedMode } from '@devvit/web/client';
import { setInkText, renderInkSVG } from './lib/splashFont';
import type { InitApiResponse } from '../shared/api';
import { crestChipHtml, friendChallengeHtml, wireFriendChallenge } from './lib/crestUi';
import { fallbackCrest } from '../shared/crest';

const startButton = document.getElementById('start-button') as HTMLButtonElement;

setInkText(document.getElementById('title-ink')!, 'SCRAWL BRAWL', { size: 12 });

const taglineEl = document.getElementById('tagline-ink')!;
taglineEl.appendChild(renderInkSVG('DRAW A FIGHTER.', { size: 6 }));
taglineEl.appendChild(renderInkSVG('IT BRAWLS TONIGHT.', { size: 6 }));

startButton.appendChild(renderInkSVG('TAP TO BRAWL', { size: 7, color: '#f3e9d2' }));

startButton.addEventListener('click', (e) => {
  requestExpandedMode(e, 'game');
});

void (async () => {
  try {
    const res = await fetch('/api/init', { headers: { accept: 'application/json' } });
    if (!res.ok) return;
    const data = (await res.json()) as InitApiResponse;
    if (data.champion) {
      const champTitle = data.championCrest
        ? `CHAMPION: u/${data.championCrest.username} (${data.championCrest.renownLabel})`
        : `CHAMPION: ${data.champion.nickname}`;
      setInkText(document.getElementById('champion-line')!, champTitle, {
        size: 4,
        color: '#a8382b',
      });
      // Ink silhouette on feed card (critics: text-only champion is weak)
      const inkHost = document.getElementById('champ-ink');
      if (inkHost && Array.isArray(data.champion.vertices) && data.champion.vertices.length >= 3) {
        inkHost.hidden = false;
        inkHost.innerHTML = championSilhouetteSvg(data.champion.vertices);
      }
    }
    // "N fighters entered tonight" with pulsed number when rosterSize present.
    const rosterEl = document.getElementById('roster-line');
    if (rosterEl && typeof data.rosterSize === 'number' && data.rosterSize > 0) {
      rosterEl.classList.add('pulse');
      rosterEl.replaceChildren();
      const prefix = renderInkSVG('TONIGHT', { size: 4, color: '#3a352b' });
      const countWrap = document.createElement('span');
      countWrap.className = 'roster-count';
      countWrap.appendChild(renderInkSVG(String(data.rosterSize), { size: 5, color: '#a8382b' }));
      const suffix = renderInkSVG(
        data.rosterSize === 1 ? 'FIGHTER ENTERED' : 'FIGHTERS ENTERED',
        { size: 4, color: '#3a352b' }
      );
      rosterEl.appendChild(prefix);
      rosterEl.appendChild(countWrap);
      rosterEl.appendChild(suffix);
    }

    const crestSlot = document.getElementById('crest-slot');
    const friendSlot = document.getElementById('friend-slot');
    if (data.username && crestSlot) {
      const crest = data.crest ?? fallbackCrest(data.username);
      crestSlot.innerHTML = crestChipHtml(crest);
      crestSlot.hidden = false;
      if (friendSlot) {
        friendSlot.innerHTML = friendChallengeHtml('ink_rival');
        friendSlot.hidden = false;
        wireFriendChallenge(friendSlot, {
          game: 'SCRAWL BRAWL',
          challenger: data.username,
          hookFor: (target) =>
            `Draw a fighter tonight and spar me. ${crest.renownLabel} ink vs u/${target}. Winner owns the feed.`,
        });
      }
    }
  } catch {
    // splash stays usable with no champion/roster line if this fails
  }
})();

/** Compact champion ink outline for the feed card. */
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
    .join(' ');
  return `<svg viewBox="0 0 ${size} ${size}" width="72" height="72" aria-hidden="true">
    <polygon points="${pts}" fill="#2b2233" fill-opacity="0.88" stroke="#a8382b" stroke-width="1.5"/>
  </svg>`;
}
