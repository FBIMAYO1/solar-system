import planet from '@phosphor-icons/core/regular/planet.svg?raw';
import calendar from '@phosphor-icons/core/regular/calendar-blank.svg?raw';
import down from '@phosphor-icons/core/bold/caret-down-bold.svg?raw';
import right from '@phosphor-icons/core/bold/caret-right-bold.svg?raw';
import rewind from '@phosphor-icons/core/fill/rewind-fill.svg?raw';
import pause from '@phosphor-icons/core/fill/pause-fill.svg?raw';
import play from '@phosphor-icons/core/fill/play-fill.svg?raw';
import forward from '@phosphor-icons/core/fill/fast-forward-fill.svg?raw';
import settings from '@phosphor-icons/core/regular/sliders-horizontal.svg?raw';
import expand from '@phosphor-icons/core/regular/arrows-out.svg?raw';
import contract from '@phosphor-icons/core/regular/arrows-in.svg?raw';
import sun from '@phosphor-icons/core/regular/sun.svg?raw';
import clock from '@phosphor-icons/core/regular/clock.svg?raw';
import diameter from '@phosphor-icons/core/regular/arrows-out-line-horizontal.svg?raw';
import close from '@phosphor-icons/core/bold/x-bold.svg?raw';
import plus from '@phosphor-icons/core/regular/plus.svg?raw';
import minus from '@phosphor-icons/core/regular/minus.svg?raw';
import center from '@phosphor-icons/core/regular/crosshair.svg?raw';
import overview from '@phosphor-icons/core/regular/circles-four.svg?raw';

const icons = { planet, calendar, down, right, rewind, pause, play, forward, settings, expand, contract,
  sun, clock, diameter, close, plus, minus, center, overview };

export function setIcon(slot, name) {
  slot.dataset.icon = name;
  slot.setAttribute('aria-hidden', 'true');
  slot.innerHTML = icons[name];
}

export function mountIcons() {
  for (const slot of document.querySelectorAll('[data-icon]')) setIcon(slot, slot.dataset.icon);
}
