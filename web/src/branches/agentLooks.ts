/** Which session has which face. The browser remembers it, so a face stays the same. */

const colors = ["violet", "teal", "yellow", "pink", "sky"];

const shapes = [
  "M12 3.2a8.8 8.8 0 1 1 0 17.6a8.8 8.8 0 1 1 0-17.6z",
  "M12 3.2H18.3Q20.8 3.2 20.8 5.7V12A8.8 8.8 0 1 1 12 3.2z",
  "M12 4.2C17.6 4.2 21.4 9.4 21.4 14.6C21.4 18.3 19.4 20 16.4 20H7.6C4.6 20 2.6 18.3 2.6 14.6C2.6 9.4 6.4 4.2 12 4.2z",
  "M9.5 4.8H14.5A7.7 7.7 0 0 1 14.5 20.2H9.5A7.7 7.7 0 0 1 9.5 4.8z",
  "M8.5 3.6H15.5Q20.6 3.6 20.6 8.7V15.5Q20.6 20.6 15.5 20.6H8.5Q3.4 20.6 3.4 15.5V8.7Q3.4 3.6 8.5 3.6z",
  "M12 19.8C17.6 19.8 21.4 14.6 21.4 9.4C21.4 5.7 19.4 4 16.4 4H7.6C4.6 4 2.6 5.7 2.6 9.4C2.6 14.6 6.4 19.8 12 19.8z",
];

export const sleepingShape = shapes[0];

const storageKey = "nitling agent looks";
const looks = Array.from({ length: colors.length * shapes.length }, (_, look) => look);
const given = new Map<string, number>(readStored());

/** Gives new sessions a face that nobody on the page has, as long as there are enough. */
export function giveLooks(sessions: string[]) {
  const taken: number[] = [];
  const known = sessions.filter((key) => given.has(key));
  const newcomers = sessions.filter((key) => !given.has(key));
  for (const key of [...known, ...newcomers]) {
    const own = given.get(key);
    const look = own !== undefined && !taken.includes(own) ? own : findLook(firstLook(key), taken);
    given.set(key, look);
    taken.push(look);
  }
  if (newcomers.length > 0) store();
}

/** The color and the shape of a session. */
export function lookOf(session: string) {
  const look = given.get(session) ?? firstLook(session);
  return { color: colors[look % colors.length], shape: shapes[look % shapes.length] };
}

/** The free face that looks least like the ones that are taken. */
function findLook(first: number, taken: number[]): number {
  const alike = (look: number) =>
    taken.filter((other) => other % colors.length === look % colors.length || other % shapes.length === look % shapes.length)
      .length;
  const inOrder = [...looks.slice(first), ...looks.slice(0, first)];
  const free = inOrder.filter((look) => !taken.includes(look));
  return free.toSorted((a, b) => alike(a) - alike(b))[0] ?? first;
}

/** A face to start with, always the same one for the same session. */
function firstLook(session: string): number {
  return [...session].reduce((sum, letter) => (sum * 31 + letter.codePointAt(0)!) % 1_000_003, 0) % looks.length;
}

/** The faces from before. None when the browser has no usable list. */
function readStored(): [string, number][] {
  try {
    const stored: [string, number][] = JSON.parse(localStorage.getItem(storageKey) ?? "[]");
    return stored.filter(([, look]) => looks.includes(look));
  } catch {
    return [];
  }
}

/** Remembers the last 200 faces. Without storage they only change after a reload. */
function store() {
  try {
    localStorage.setItem(storageKey, JSON.stringify([...given].slice(-200)));
  } catch {
    return;
  }
}
