export interface Command {
  label: string;
  /** Shown beside the label, and searched too. */
  detail?: string;
  /** Other words someone may look for. */
  also?: string;
  /** Too many of a kind to list before anything is typed. */
  onlyFound?: boolean;
  run(): void;
}

const wordsOf = (text: string) => text.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean);

/**
 * Commands that have every typed word, in any order. A word may be cut short:
 * "exp pn" finds "Export PNG". Matches in the label come first.
 */
export function findCommands<T extends Omit<Command, "run">>(commands: T[], typed: string): T[] {
  const wanted = wordsOf(typed);
  if (!wanted.length) return commands.filter((command) => !command.onlyFound);
  const phrase = wanted.join(" ");
  const rank = ({ label, detail = "", also = "" }: T) => {
    const words = wordsOf(label);
    const has = (list: string[]) => wanted.every((start) => list.some((word) => word.startsWith(start)));
    if (words.join(" ").startsWith(phrase)) return 0;
    if (has(words)) return 1;
    return has([...words, ...wordsOf(detail), ...wordsOf(also)]) ? 2 : 3;
  };
  return [0, 1, 2].flatMap((level) => commands.filter((command) => rank(command) === level));
}
