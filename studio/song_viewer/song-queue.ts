// Purpose: the songs to play after this one, in the order they were added or mixed. LLM-built.

/** `mixed` is the order while shuffle is on. `at` is the song of the queue that was opened last. */
export type Queue = { songs: readonly string[]; mixed?: readonly string[]; at?: string };

export const orderOf = ({ songs, mixed }: Queue) => mixed ?? songs;

function shuffled(ids: readonly string[], random: () => number): string[] {
	const out = [...ids];
	for (let i = out.length - 1; i > 0; i--) {
		const j = Math.floor(random() * (i + 1));
		[out[i], out[j]] = [out[j]!, out[i]!];
	}
	return out;
}

/** The song that is open starts the order, so all others are still to come. */
export function mix(queue: Queue, random = Math.random): Queue {
	const { songs, at } = queue, first = at !== undefined && songs.includes(at) ? [at] : [];
	return { ...queue, mixed: [...first, ...shuffled(songs.filter((id) => id !== first[0]), random)] };
}
export const unmix = ({ songs, at }: Queue): Queue => ({ songs, at });

/** `open` is the song on the page. When it is the first one added, the queue goes on from it. */
export function add(queue: Queue, id: string, open: string): Queue {
	if (queue.songs.includes(id)) return queue;
	return { songs: [...queue.songs, id], mixed: queue.mixed && [...queue.mixed, id], at: queue.at ?? (!queue.songs.length && id === open ? id : undefined) };
}

/** Without the song at the place, the queue goes on with the one that came after it. */
export function remove(queue: Queue, id: string): Queue {
	const order = orderOf(queue), without = (ids: readonly string[]) => ids.filter((other) => other !== id);
	return { songs: without(queue.songs), mixed: queue.mixed && without(queue.mixed), at: queue.at === id ? order[order.indexOf(id) - 1] : queue.at };
}

/** The queue moved on by one song, or nothing at its end. Each round of a shuffled queue has a new order. */
export function step(queue: Queue, loop: boolean, random = Math.random): Queue | undefined {
	const order = orderOf(queue), next = order[queue.at === undefined ? 0 : order.indexOf(queue.at) + 1];
	if (next !== undefined) return { ...queue, at: next };
	if (!loop || !order.length) return;
	if (!queue.mixed || order.length < 2) return { ...queue, at: order[0] };
	// The last song is not heard twice in a row.
	const last = order.at(-1)!, mixed = shuffled(order.slice(0, -1), random);
	mixed.splice(1 + Math.floor(random() * mixed.length), 0, last);
	return { ...queue, mixed, at: mixed[0] };
}

/** What was stored, without songs that are gone. */
export function readQueue(stored: string | null, known: ReadonlySet<string>): Queue {
	try {
		const { songs, mixed, at } = JSON.parse(stored ?? "") as Partial<Queue>;
		const left = (ids: readonly string[]) => [...new Set(ids)].filter((id) => known.has(id));
		const kept = left(songs ?? []), order = mixed && left(mixed);
		const whole = order?.length === kept.length && order.every((id) => kept.includes(id));
		return { songs: kept, mixed: whole ? order : undefined, at: at !== undefined && kept.includes(at) ? at : undefined };
	} catch {
		return { songs: [] };
	}
}
