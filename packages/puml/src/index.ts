export { azureServices, fullName, type AzureService } from "./azure.ts";
export { linkShapes, useShippedLibraries } from "./library-lines.ts";
export { addAttribute, chenKinds, joinedShape, setChenKind } from "./chen.ts";
export { detectType, typeInText, typeNames, typeWords, type DiagramType } from "./detect.ts";
export type { ArrowKind, Deleted, EditResult, Target } from "./result.ts";
export { findProblem, type Problem } from "./problem.ts";
export { addPart, azureInsert, includeAfter, insertsFor, insertLines, type Insert, type InsertIcon } from "./inserts.ts";
export {
  arrowLabel, arrowsBetween, arrowsFor, connectParts, moveMessage, orderParticipants, partName, renamePart, setArrowLabel,
} from "./edit.ts";
export {
  addNote, colourOf, coloursFor, deleteArrow, deletePart, isNote, setColour, takesNotes, type Colour,
} from "./shape.ts";
export { readLink, readPasted, writeLinks, type OpenedLink } from "./link.ts";
export {
  clashesIn, diffLines, followLine, joinMerged, merge,
  type Change, type Clash, type Merged,
} from "./merge.ts";
export { suggest, type Suggestion, type Suggestions } from "./suggest.ts";
export { starters } from "./starters.ts";
