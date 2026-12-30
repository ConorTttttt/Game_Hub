import { Game } from './game/game';
import { connectToParty } from './party';
import { mount } from './ui/view';

const root = document.getElementById('game')!;
try {
  const { link, leave } = await connectToParty();
  mount(root, new Game(link));
  addEventListener('pagehide', () => void leave());
} catch (e) {
  console.error(e);
  root.textContent = `The game could not connect to your party. ${e instanceof Error ? e.message : ''}`;
}
