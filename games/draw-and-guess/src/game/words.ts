/** Objects that can be drawn without letters or numbers. */
export const WORDS: readonly string[] = `
anchor ant apple arrow axe backpack balloon banana barrel basket bat bath battery bear bed bee bell
belt bench bicycle binoculars bird biscuit boat bone book boot bottle bow bowl box bread bridge broom
brush bucket bus butterfly button cactus cage cake calculator camel camera candle cannon canoe car
carrot castle cat caterpillar chair cheese cherry chicken chimney church clock cloud coat comb compass
computer cookie cow crab crayon crocodile crown cup curtain deer desk dice dinosaur dog doll dolphin
donkey door doughnut dragon drawer dress drill drum duck eagle ear earring egg elephant envelope eye
fan feather fence finger fire fish flag flashlight flower flute foot fork fox frog ghost giraffe
glasses globe glove glue goat grapes guitar hammer hammock hamburger hand hat headphones heart
hedgehog helicopter helmet horse hourglass house igloo iron island jacket jar jellyfish kangaroo
kettle key keyboard kite knife ladder lamp leaf lemon lighthouse lightning lion lips lizard lobster
lock lollipop magnet map mask match medal mermaid microphone microscope mirror monkey moon mosquito
motorcycle mountain mouse mug mushroom nail necklace needle nest nose notebook octopus onion orange
ostrich oven owl paintbrush pan panda parachute parrot peach peacock pear pen pencil penguin
piano pig pillow pineapple pizza plate plug pumpkin puzzle pyramid rabbit radio rainbow rake ring
robot rocket rope rose ruler sandwich saw scarecrow scarf scissors scooter scorpion screwdriver
seahorse shark sheep shell ship shirt shoe shovel shower skateboard skeleton skirt skull sled
slide snail snake snowflake snowman sock sofa spider spoon squirrel stairs stamp star starfish
strawberry submarine suitcase sun sunflower swan sword table teapot telescope television tent
thermometer tie tiger toaster toilet tomato toothbrush tornado tractor train trampoline treasure
tree trophy trousers trumpet turtle typewriter umbrella unicorn vase violin volcano wallet watch
watermelon whale wheel wheelbarrow whistle windmill window witch wolf worm yoyo zebra zip
`
  .trim()
  .split(/\s+/)
  .concat([
    'alarm clock',
    'bow tie',
    'diving board',
    'fire engine',
    'fishing rod',
    'hot air balloon',
    'ice cream',
    'light bulb',
    'palm tree',
    'paper clip',
    'shopping trolley',
    'sleeping bag',
    'teddy bear',
    'tennis racket',
    'traffic light',
    'washing machine',
  ]);

/** The same text for spellings that should count as the same answer. */
export function normalise(text: string): string {
  return text
    .toLowerCase()
    .normalize('NFD')
    .replace(/[^a-z0-9 ]/g, '')
    .trim()
    .replace(/^(a|an|the) +/, '')
    .replace(/ +/g, '');
}

export type Verdict = 'right' | 'close' | 'wrong';

export function judge(guess: string, word: string): Verdict {
  const a = normalise(guess);
  const b = normalise(word);
  if (a === b || a === `${b}s` || `${a}s` === b) return 'right';
  // In a short word one letter makes a different object, such as cat and bat.
  return b.length >= 4 && a.length >= 3 && withinOneEdit(a, b) ? 'close' : 'wrong';
}

function withinOneEdit(a: string, b: string): boolean {
  if (Math.abs(a.length - b.length) > 1) return false;
  let start = 0;
  while (start < a.length && start < b.length && a[start] === b[start]) start++;
  let endA = a.length;
  let endB = b.length;
  while (endA > start && endB > start && a[endA - 1] === b[endB - 1]) {
    endA--;
    endB--;
  }
  const swapped =
    endA - start === 2 &&
    endB - start === 2 &&
    a[start] === b[start + 1] &&
    a[start + 1] === b[start];
  return swapped || Math.max(endA, endB) - start <= 1;
}

export function pickWords(
  count: number,
  used: ReadonlySet<string>,
  random: () => number,
): string[] {
  const fresh = WORDS.filter((word) => !used.has(word));
  const pool = fresh.length >= count ? fresh : [...WORDS];
  const picked: string[] = [];
  while (picked.length < count) picked.push(...pool.splice(Math.floor(random() * pool.length), 1));
  return picked;
}

/** The word as the guessers see it: `_` for a hidden letter. `shown` holds letter positions. */
export function maskWord(word: string, shown: ReadonlySet<number>): string {
  return [...word].map((c, i) => (c === ' ' || shown.has(i) ? c : '_')).join('');
}

/** How many letters have been given away after this share of the time. */
export function hintCount(word: string, timeGone: number): number {
  const letters = word.replace(/ /g, '').length;
  return (letters >= 4 && timeGone >= 0.5 ? 1 : 0) + (letters >= 7 && timeGone >= 0.75 ? 1 : 0);
}
