export { detectType, typeNames, type DiagramType } from "./detect.ts";
export { findProblem, type Problem } from "./problem.ts";
export { insertsFor, insertLines, type Insert, type InsertIcon } from "./inserts.ts";
export {
  arrowLabel, arrowsFor, connectParts, moveMessage, orderParticipants, partName, renamePart, setArrowLabel,
  type ArrowKind, type EditResult,
} from "./edit.ts";
export { starters } from "./starters.ts";
