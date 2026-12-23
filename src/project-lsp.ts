// Purpose: Serve Gritforge song editing over LSP stdio. LLM-built.
import { serve } from "authoring-kit/stdio";
import { projectProvider } from "./project-authoring.ts";

serve(projectProvider);
