# Agent images panel

A [Herdr](https://herdr.dev) mod: a side panel with every screenshot and image in the
focused agent's conversation, newest first. Works with Claude Code, Codex and pi, on
this computer or another machine Herdr reaches.

<img src="preview.png" alt="Agent images panel" width="340">

- **Agent** and **Me** tabs: what the agent's tools produced (screenshots, images it read)
  and what you pasted in.
- Pictures from the turn that's running (or just finished) come first; a thin **Earlier**
  divider sets them apart from older turns.
- Each picture has a small pill with who took it and when. Hover for a copy button, then
  paste the image into any agent with `⌘V`.
- Click a picture to open it over the whole window, as large as it fits: `←` `→` step
  through, `⌘C` copies, `Esc` closes.
- It follows whichever agent you focus.

## Install

```sh
git clone https://github.com/dividing-by-zaro/herdr-agent-images-panel
cp -R herdr-agent-images-panel/mods/agent-images-panel ~/.config/herdr-app/mods/
herdr-app check ~/.config/herdr-app/mods/agent-images-panel
```

The first time Herdr sees the folder it docks the panel on the right of your layout.
It also opens as a floating window with `mod.open {"name": "agent-images-panel"}`.

### Docking it in place of the Files panel

Herdr's own layouts are read-only, so clone yours first
(`herdr-app do layout.clone '{"name":"main","as":"my-layout"}'`), then point the
`files` block of the clone at this mod:

```json
{ "id": "files", "type": "block",
  "content": { "mod": "agent-images-panel", "props": { "panel": "panel" } } }
```

`props.panel` names the layout node that shows and hides the panel. With it, the mod
reads transcripts only while that node is shown and leaves its corners to the layout's
rounded panel.

## What it reaches for

Before installing, know that it:

- runs `hc get` for the focused terminal, then `python3` with
  [extract.py](mods/agent-images-panel/extract.py) on the agent's machine. The script
  finds the agent's transcript under `~/.claude`, `~/.codex` or `~/.pi` (with `ps` and
  `lsof`, or `/proc`) and reads the images in it;
- saves those images under `~/.config/herdr-app/mods/agent-images-panel-cache/`;
- copies with `osascript` and `sips` (macOS only).

It makes no network requests. It needs `python3` wherever the agents run.

## How it stays cheap

It doesn't poll. It watches the folder that holds the agent's transcript (`watchFolder`)
and, when the transcript changes, reads only the lines added since its last read. It
does nothing while its panel is hidden and catches up when it shows. Agents on another
machine, where Herdr can't watch files, are read every 15 seconds while the panel shows,
still only the new lines.

## Credits

Built on [agent-images](https://github.com/DeevsDeevs/deevs-herdr-kit) by DeevsDeevs
(MIT), adapted to dock as a side panel and to update from file events. Icons are from
[Lucide](https://lucide.dev) (ISC, `LICENSE-Lucide.txt` beside them).
