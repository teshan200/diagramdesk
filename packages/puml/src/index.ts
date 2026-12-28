export { azureServices, fullName, type AzureService } from "./azure.ts";
export { linkLibraries, useShippedLibraries } from "./library-lines.ts";
export { detectType, typeInText, typeNames, type DiagramType } from "./detect.ts";
export { findProblem, type Problem } from "./problem.ts";
export { addPart, azureInsert, includeAfter, insertsFor, insertLines, type Insert, type InsertIcon } from "./inserts.ts";
export {
  arrowLabel, arrowsFor, connectParts, moveMessage, orderParticipants, partName, renamePart, setArrowLabel,
  type ArrowKind, type EditResult,
} from "./edit.ts";
export {
  addNote, colourOf, coloursFor, deleteArrow, deletePart, isNote, setColour,
  type Colour, type Deleted, type Target,
} from "./shape.ts";
export { readLink, readPasted, writeLinks, type OpenedLink } from "./link.ts";
export {
  clashesIn, diffLines, followLine, joinMerged, merge,
  type Change, type Clash, type Merged,
} from "./merge.ts";
export { suggest, type Suggestion, type Suggestions } from "./suggest.ts";
export { starters } from "./starters.ts";
