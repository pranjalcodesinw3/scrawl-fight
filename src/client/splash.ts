/**
 * SCRAWL BRAWL — splash card (inline view, spec §12). Deliberately light:
 * no Phaser here, only the shared ink-glyph SVG renderer. A quick, non-
 * blocking fetch shows the defending champion if one exists.
 */
import { requestExpandedMode } from '@devvit/web/client';
import { setInkText, renderInkSVG } from './lib/splashFont';
import type { InitApiResponse } from '../shared/api';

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
      setInkText(document.getElementById('champion-line')!, `CHAMPION: ${data.champion.nickname}`, {
        size: 4,
        color: '#a8382b',
      });
    }
  } catch {
    // splash stays usable with no champion line if this fails
  }
})();
