// Purpose: the contract between the page and a node. A node is one folder in nodes/, and knows nothing of the page or of other nodes beyond this. LLM-built.

import type { KnobEdit } from "../../../src/knob-edit.ts";
import type { NoteEdit } from "../../../src/note-edit.ts";
import type { ClipEdit } from "../../../src/song-edit.ts";
import type { Picture } from "../picture.ts";
import type { Loudness } from "./loudness-paint.ts";
import type { Span } from "./paint.ts";

export type Size = { width: number; height: number };
/** Where Tidy puts a node: a narrow column first, then the middle with rows under the main one, then a column at the end. */
export type Slot = "side" | "main" | "under" | "end";
/** A line in the list of keys. `on` names the command each key runs, and is missing for what the mouse does. */
export type KeyRow = { keys: string; does: string; on?: Record<string, string> };
export type KeyGroup = { title: string; rows: KeyRow[] };
export type Commands = Record<string, () => void>;

/** What was tapped, as places in the current track's lists. -1 is nothing. `spot` is an empty bar, in ticks. */
export type Chosen = { block: number; note: number; spot: number };
/** The open song as it is now. Only the page changes it. */
export type SongState = {
	readonly id: string;
	/** Counts the songs that were opened, so a node knows when to start over. */
	readonly opened: number;
	readonly picture: Picture;
	readonly track: number;
	readonly tick: number;
	readonly chosen: Readonly<Chosen>;
	readonly sound?: Loudness;
	/** Missing when this song is only shown. */
	readonly edits?: { readonly undo: number; readonly redo: number };
	readonly saving: boolean;
};
/** A choice that this browser remembers. */
export type Setting = { value: boolean };
/** The same for one of a few words. */
export type Choice<T extends string> = { value: T };
/** Songs that play after this one. */
export type SongQueue = {
	/** As they will play. */
	readonly order: readonly string[];
	readonly shuffled: boolean;
	/** Adds a song, or takes it out. */
	toggle(id: string): void;
	/** Adds every song. */
	fill(): void;
	clear(): void;
	/** On or off. */
	shuffle(): void;
	play(id: string): void;
};
/** The SoundFonts songs here can play. */
export type SoundFonts = {
	readonly all: readonly { name: string; size: number }[];
	/** What the open song plays, if it plays one. */
	readonly active?: string;
	/** What the next MIDI file will play. */
	readonly next?: string;
	/** For the open song where it can be changed, and for every MIDI file from now on. */
	use(name: string): void;
};
/** Songs by id, SoundFonts by name. */
export type Picks = { queue: string[]; songs: string[]; fonts: string[] };
/** Takes many things away at once, and brings them back. */
export type Cleaner = {
	/** The songs whose files can go, and the songs that need each SoundFont. Missing until `look` has asked. */
	readonly files?: { readonly songs: readonly string[]; readonly fonts: Readonly<Record<string, readonly string[]>> };
	look(): void;
	remove(picks: Picks): void;
	/** What undo brings back, or nothing. */
	readonly last: string;
	undo(): void;
};
export const FITS = ["off", "used", "all"] as const;
/** The rows a timeline keeps in view: as they were left, those in use, or every one. */
export type Fit = (typeof FITS)[number];

/** Everything a node may read from the page or ask of it. */
export type Host = {
	readonly song: SongState;
	readonly songs: readonly { id: string; name: string }[];
	readonly queue: SongQueue;
	readonly soundFonts: SoundFonts;
	readonly cleaner: Cleaner;
	/** The stretches of the song in view, far off and close up. Nodes that show the same one scroll together. */
	readonly far: Span;
	readonly near: Span;
	/** The place is held in the middle now, so nothing else moves a stretch. */
	readonly follows: boolean;
	/** Every node shows at once, too small to work in. */
	readonly small: boolean;
	readonly touch: boolean;
	readonly takesFiles: boolean;
	/** What this browser cannot do, or nothing. */
	readonly notice: string;
	seconds(ticks: number): number;
	setting(name: string, usual: boolean): Setting;
	choice<T extends string>(name: string, among: readonly T[], usual: T): Choice<T>;
	/** Draws every node again with the next frame. */
	redraw(): void;
	moveTo(tick: number): void;
	pickTrack(track: number): void;
	choose(next: Partial<Chosen>): void;
	/** Keeps a stretch inside the song after it was moved. */
	hold(span: Span): void;
	/** Scrolls a stretch back to the place in the song. */
	bringBack(span: Span): void;
	/** Goes to the node after this one. */
	next(): void;
	run(command: string): void;
	/** Waits until the edit before is saved. Dropped when something else was chosen meanwhile. */
	inTurn(edit: () => void): void;
	/** Done once it is saved or refused. */
	save(edit: ClipEdit | NoteEdit | KnobEdit): Promise<void>;
	/** Lets a key of the current track be heard, and gets one ready for that. */
	hear(pitch: number): void;
	ready(pitch: number): void;
	problem(text: string): void;
	openSong(id: string): void;
	openFiles(files: File[]): void;
};

export type Mounted = {
	stage: HTMLElement;
	/** Controls in a row above the stage. */
	bar?: HTMLElement;
	/** Its own controls, in its title bar on the canvas. Elsewhere they stay where the node put them. */
	tools?: HTMLElement[];
	/** Controls for the whole song, in the dock on the canvas. */
	shared?: HTMLElement[];
	draw(): void;
	/** Only while this node is the current one. They win over the page's own. */
	commands?: Commands;
	/** From any node. */
	always?: Commands;
	/** The stretch of the song it shows, and how wide that is on screen. */
	time?: { span: Span; width(): number };
	/** What Fit does here now. Missing where there is nothing to fit. */
	fit?(): Fit;
	/** How many rows it would like to show. */
	rows?(): number;
	stick?(x: number, y: number): void;
	/** Beside the title. */
	about?(): string;
	/** Names what is chosen in it. */
	says?(): string | undefined;
	hints?(): string[];
	/** The letters look different now, so nothing drawn before is right. */
	forget?(): void;
};

export type NodeModule = {
	/** Also the name of its folder. */
	id: string;
	title: string;
	slot: Slot;
	least: Size;
	/** Not on the canvas until asked for. */
	extra?: boolean;
	/** What Enter does here, if not play. */
	enter?: string;
	keys?: KeyGroup;
	mount(host: Host): Mounted;
};
