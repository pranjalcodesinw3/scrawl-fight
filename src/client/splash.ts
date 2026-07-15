/**
 * SCRAWL BRAWL — splash card (inline view, spec §12). Deliberately light:
 * no Phaser here, only the shared ink-glyph SVG renderer. A quick, non-
 * blocking fetch shows the defending champion and roster size if available.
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
  } catch {
    // splash stays usable with no champion/roster line if this fails
  }
})();
