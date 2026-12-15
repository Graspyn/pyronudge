# Connect your Claude

The AI is what turns "a blue fireball that leaves a smoke trail" into an effect, and "make the trail shorter" into a
new version. PyroNudge has two ways to run it. Both cost this app nothing; you pick in the welcome screen and can
switch any time.

| | Your own Claude, through MCP | An Anthropic API key |
|---|---|---|
| Costs | Included in a Claude subscription | Pay per use to Anthropic |
| Where you talk to it | In Claude (Claude Code, Claude Desktop or another MCP app) | In the studio's text box |
| Good for | Long back-and-forth, using Claude for other things at the same time | Working only in the studio |

You can also use neither: start from the exemplars and change effects by hand. Everything except the AI works.

## Your own Claude, through MCP

MCP (Model Context Protocol) lets Claude use the studio's tools: make an effect, change layers, render and look at
it, make textures and sounds. You talk to Claude; the studio shows each new version as it is saved.

### Claude Code

Keep `npm run dev` running. In a second terminal, run the command the welcome screen shows. It looks like this, with
the path of your app folder:

    claude mcp add pyronudge -- npm run mcp --silent --prefix "/path/to/pyronudge"

Check it with `claude mcp list`. Then, in Claude Code, ask: *"list my PyroNudge projects"*. The MCP pill in the studio's
top bar turns green as soon as Claude connects; it also has the setup steps and a **Test connection** button.

Claude starts the MCP server itself, and it hands everything to the running app, so the app and Claude work on the same
projects at the same time.

### Claude Desktop

Open **Settings → Developer → Edit Config** and add, with the path of your app folder:

```json
{
  "mcpServers": {
    "pyronudge": {
      "command": "npm",
      "args": ["run", "mcp", "--silent", "--prefix", "/path/to/pyronudge"]
    }
  }
}
```

Restart Claude Desktop. On Windows use `npm.cmd` as the command and a path like `C:\\path\\to\\pyronudge`. If
Claude Desktop does not find `npm`, give its full path (`which npm` in a terminal shows it).

### Over HTTP

Apps that connect to a URL instead of starting a program can use the app's own MCP address. Put a long random
password in `.env`, restart `npm run dev`, and connect with it:

    MCP_HTTP_TOKEN=some-long-random-string

    claude mcp add --transport http pyronudge http://127.0.0.1:3001/mcp --header "Authorization: Bearer some-long-random-string"

### Working with it

- Open the effect in the studio and tell Claude to work on "this effect": Claude can see which effect you have open,
  which layers you selected and where the playhead is.
- Claude saves each change as a new version. You see it appear in the studio, and you can always go back.
- The MCP pill in the studio shows whether Claude is connected, and what it is doing on the open effect. Text you type
  in the studio's AI box while Claude is connected goes to Claude.

## An Anthropic API key

1. Make a key in the Claude Console (console.anthropic.com).
2. Open the `.env` file in the app folder and add the line, with your key:

       ANTHROPIC_API_KEY=sk-ant-...

3. Restart the app: `Ctrl+C` in the terminal, then `npm run dev`.
4. In the welcome screen, **Test the key** checks it. The app never shows or logs the key.

Every AI run in the studio stops at a spending limit, 1.50 US dollars by default; the studio shows what a run has
spent so far. Set another limit with `AGENT_LIMIT_USD_PER_RUN=3` in `.env`. Picture generation has its own daily
limit, `GENERATION_LIMIT_USD_PER_DAY`.

## Pictures and sounds

Generating new reference pictures, textures and sounds uses other services, each with its own key in `.env`:
`FAL_KEY` for pictures, `ELEVENLABS_API_KEY` for sounds. Without them those buttons say what is missing; everything
else works. Many textures and sounds come from the bundled library and need no key.
