import { FakeNetwork } from './game/fake-network';
import { Game } from './game/game';
import { mount } from './ui/view';

// Both players in one page, joined by a pretend network, to try the game without Game Hub.
const network = new FakeNetwork((run, ms) => setTimeout(run, ms), { delayMs: () => 30 });
for (const name of ['Rowan', 'Freya'])
  mount(document.getElementById(name.toLowerCase())!, new Game(network.join({ id: name, name })));
