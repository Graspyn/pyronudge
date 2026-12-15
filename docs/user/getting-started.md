# Getting started

## What you need

- **Node.js 22** ([nodejs.org](https://nodejs.org)).
- **Godot 4.7**, the game engine that plays and renders the effects
  ([godotengine.org](https://godotengine.org/download)). Any install works: the setup finds it in the usual places.
- About 2 GB of free disk space.
- For the AI: a Claude subscription (through MCP) or an Anthropic API key. See [Connect your Claude](connect-your-claude.md).
  You can also start without either and work from the exemplars by hand.

## Install

Download or clone the app, then in a terminal in its folder:

    npm run setup

Setup installs what the app needs, writes a `.env` settings file, finds Godot and builds the live preview player. It
ends with a table of checks. When a line says what is missing, it also says what to do; run `npm run setup` again
afterwards. `npm run doctor` runs the same checks without changing anything.

Then start the app:

    npm run dev

and open **http://127.0.0.1:5173** in your browser. Keep the terminal open while you work: it is the app's server.
To stop the app, press `Ctrl+C` in that terminal.

## The welcome screen

The first time you open the app, a short welcome takes you through five or six steps. You can go back with **Back** at any
point, and **Skip setup** (bottom left) leaves it from any step.

![The welcome screen](images/welcome.png)

1. **Welcome** checks this machine: Godot, the live preview, the database. A line in red tells you what to fix.
2. **How it works**: the five steps of making an effect (say what you want, the AI builds it, watch it, make it yours,
   keep and export), and under *Words you will see* the words the studio uses.
3. **Your AI**: choose how the AI works for you.
   - *My own Claude, through MCP*: free with a Claude subscription. The screen shows the one command to run, and a
     live status that turns to **Connected** as soon as Claude has connected.
   - *An Anthropic API key*: the AI inside the app works on its own. **Test the key** checks it right there.
   - *Decide later*: everything except the AI works without either.

   ![Choosing how the AI works](images/welcome-ai.png)

4. **Sample project** makes a project with three finished effects (a fireball, a lightning strike and a campfire),
   so you have something to open and take apart.
5. **Help improve** (only when this copy of the app can send contributions): a clear yes or no to sharing what you
   make, so the tool gets better. Nothing is collected before a yes. You can change the answer any time with the one
   switch in **Settings → Share and help improve PyroNudge**.
6. **Ready**: open the fireball with the tour, or go to your projects.

To see the welcome again later: **Settings → Getting started → Show the welcome again**.

## The tour

The tour is nineteen short cards over the studio, in four parts:

1. *Look around*: the live preview, the camera views, the status line and the panels.
2. *Make it*: the description and references, the stage, **Generate effect**, exemplars, who the AI is, and changing
   the effect in words.
3. *Shape it*: the timeline, the layers, the inspector and feedback for the AI.
4. *Keep and export*: versions, export, the Help menu and a first thing to try.

It takes about three minutes. Use **Next** or the arrow keys, **Skip this part** to jump to the next part, and **Skip
tour** or `Esc` to leave it. **Help → Take the tour** in the studio starts it again.

![The tour in the studio](images/tour.png)

## Your first effect

1. On the **Projects** page, press **New project** and give it a name.
2. In the project, press **New effect**. Give it a name and a short description, like "a small ice shard that shatters
   on impact".
3. In the studio, add reference pictures or videos on the left if you have them, then press **Generate effect**.
   Without an AI, start from an exemplar instead (**Exemplars** above the preview): a finished effect you then change.
4. Change it: type a change like "bigger, and more sparks at the end" and press **Apply**, or select a layer and change
   its numbers on the right.
5. Press `Ctrl+S` (`⌘S` on a Mac) to save a version. Every version is kept.
6. **Export** takes it into your game. See [Export](export.md).

## Where your work is

Everything lives in the app folder under `app/.data`: the database (`db`), your uploaded files (`storage`) and the
automatic database backups (`backups`). Copy that folder to back up your work.

## Updates

When a newer release is out, a note appears in the top bar ("Update 0.2.0 available"); **Settings → Getting started**
shows the version you have. To update, get the new version of the app folder (for a clone: `git pull`), then run
`npm run setup` and `npm run dev` again. The database is upgraded on start, after a backup of it is made. If you do
not want the app to look for updates, put `UPDATE_CHECK=off` in `.env`.
