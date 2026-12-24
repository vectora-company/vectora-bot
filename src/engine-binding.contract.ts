/**
 * Typecheck-only contract assertion: the real @vectora-ai/engine binding (from
 * the sibling Engine checkout, see tsconfig paths) must stay assignable to
 * the structural slice the Bot uses. Excluded from the build.
 */
import { chatContractVersion, chatStream } from "@vectora-ai/engine";
import type { EngineBinding } from "./engine-loader.js";

const binding: EngineBinding = { chatContractVersion, chatStream };
void binding;

import * as native from "@vectora-ai/engine";
import type { HostEngine } from "./engine-loader.js";
const hostBinding: HostEngine = native;
void hostBinding;
