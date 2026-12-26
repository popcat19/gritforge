// Purpose: Serve Gritforge song editing over LSP stdio. LLM-built.
import { serve } from "authoring-kit/stdio";
import { createProjectProvider } from "./project-authoring.ts";
import { soundFontProblem } from "./soundfont-file.ts";

serve(createProjectProvider(soundFontProblem));
