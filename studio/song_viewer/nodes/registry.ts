// Purpose: the nodes on the page, in the order keys move through them. Add a folder here and its node is on the canvas. LLM-built.

import type { NodeModule } from "../node_kit/node.ts";
import { notes } from "./notes/node.ts";
import { song } from "./song/node.ts";
import { sound } from "./sound/node.ts";
import { songs } from "./songs/node.ts";
import { spectrum } from "./spectrum/node.ts";

export const nodeModules: NodeModule[] = [songs, song, notes, sound, spectrum];
