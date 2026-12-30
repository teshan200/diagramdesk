import { StreamLanguage, type StreamParser } from "@codemirror/language";

const keywords =
  /^(?:abstract|activate|actor|agent|alt|artifact|as|autonumber|boundary|box|break|class|cloud|collections|component|control|create|critical|database|deactivate|destroy|detach|direction|else|elseif|end|endif|endwhile|entity|enum|fork|frame|group|hide|if|interface|is|left|legend|loop|namespace|node|note|object|of|opt|over|package|par|participant|partition|queue|ref|relationship|repeat|return|right|show|skinparam|split|start|state|stop|storage|then|title|to|together|usecase|while)\b/i;

const libraryWords = /^(?:(?:Person|System|Container|Component|Node|Deployment_Node|\w*Boundary)(?:Db|Queue)?(?:_\w+)?|(?:Bi)?Rel\w*|Lay_\w+|(?:SHOW|HIDE|LAYOUT)_\w+|Azure?[A-Z]\w*)(?=\()/;

const parser: StreamParser<{ comment: boolean }> = {
  name: "plantuml",
  startState: () => ({ comment: false }),
  token(stream, state) {
    if (state.comment) {
      if (stream.skipTo("'/")) {
        stream.match("'/");
        state.comment = false;
      } else stream.skipToEnd();
      return "comment";
    }
    if (stream.sol() && stream.match(/^\s*'.*/)) return "comment";
    if (stream.eatSpace()) return null;
    if (stream.match("/'")) {
      state.comment = true;
      return "comment";
    }
    if (stream.match(/^@(?:start|end)\w+/)) return "meta";
    if (stream.match(/^!\w+/)) return "meta";
    if (stream.match(/^"(?:[^"\\]|\\.)*"?/)) return "string";
    if (stream.match(/^[<|*o}{]*[-.=]+(?:\[[^\]]*\])?[-.=]*[>|*o{}]*(?=\s|$|\w|\[|"|\()/)) return "operator";
    if (stream.match(/^#\w+/)) return "atom";
    if (stream.match(keywords) || stream.match(libraryWords)) return "keyword";
    if (stream.match(/^:\s.*/)) return "string";
    if (stream.match(/^[\p{L}\p{N}_]+/u)) return "variableName";
    stream.next();
    return null;
  },
  languageData: { commentTokens: { line: "'", block: { open: "/'", close: "'/" } } },
};

export const plantuml = StreamLanguage.define(parser);
