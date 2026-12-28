# The Claude and ChatGPT connector

The server answers MCP requests at `<PUBLIC_URL>/mcp`. People connect an app to their own account, following the steps at `/connect/`. There is no way in without an account.

## Tools

| Tool | What it does | Changes anything |
|---|---|---|
| `check_diagram` | Draws code and names the line with a mistake | No |
| `get_syntax_guide` | Gives a working example of one kind of diagram | No |
| `list_diagrams` | Lists the account's diagrams, or searches their names | No |
| `get_diagram` | Reads the code and revision | No |
| `create_diagram` | Saves a new private diagram | Yes |
| `update_diagram` | Replaces parts of the code, all of it, or the name | Yes |

- Code with a mistake is never saved. The answer names the line.
- A change must name the revision it is based on. If someone changed the diagram since, nothing is saved and the app gets the newer code.
- Access is the same as on the site. A connected app cannot delete diagrams or change who they are shared with.
- Apps that support MCP Apps show the drawing in the chat, with changes in red. Clicking a shape tells the assistant which line you mean. Drawings over 120,000 characters are only linked.

## Signing in

The app sends the person to Diagram Desk to sign in, then to a page that names the app and what it can do. This is OAuth 2.1 with PKCE, run by [Better Auth](https://better-auth.com).

- Apps identify themselves with a web address that describes them (a Client ID Metadata Document). Claude, Claude Code and ChatGPT do this. Apps that need to register themselves first are not supported.
- An access token lasts an hour, but every request also checks that the permission still exists. Disconnecting works at once.
- Choosing a new password after forgetting the old one disconnects every app.
- An account can make 60 tool calls a minute.

## Trying it on your computer

The Claude and ChatGPT websites need a public HTTPS address. Claude Code can reach your own computer:

```sh
npm run dev
claude mcp add --transport http diagramdesk http://localhost:5173/mcp
```

Then type `/mcp` in Claude Code to sign in. The drawing in the chat is built when `npm run dev` starts, so restart it after changing `apps/web/src/chat-view.ts`.
