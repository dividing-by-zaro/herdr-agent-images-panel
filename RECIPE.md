# Agent images panel

A side panel of every image in the focused agent's conversation, newest first: the
screenshots and images its tools produced, and the ones you pasted. Pictures from the
current turn sit above a thin "Earlier" divider. Click one to see it over the whole
window, as large as it fits, with the app still showing behind.

![Agent images panel](preview.png)

## What you see

The panel docks on the right (`mod.json`: `"place": "right"`, `"size": 340`).

- **Header**: a Lucide `image` icon (15px, `muted`), "Images" (13px semibold), the agent's
  name in `muted` 12px ("Claude Code", "Codex", "pi", plus " on <machine>" for another
  machine). Below 460px wide the header has two rows: title, then the tabs centered under
  it. Wider, the tabs sit on the right of one 48px row. 1px `border` under the header.
- **Tabs**: a segmented control on `raised` (2px padding, 7px corners), only as wide as its
  two segments: **Agent** (Lucide `bot`, 13px) and **Me** (Lucide `user`), each 24px tall
  with its count in `dim`. The chosen one sits on `surface` with a small shadow. Agent is
  the default.
- **Grid**, 18px padding, cards 14px apart, at least 200px wide (one column in the panel):
  - the picture at 0.625 of the card's width, contained on `canvas`, 8px corners, 1px
    `border` (`accent` on hover);
  - top left on the picture, a pill: icon (`bot` or `user`, 13px) and the time, 11px,
    "just now", "12m ago", "17:20" today, else "Nov 2, 17:20". Solid `#1f2228`, 1px
    `#ffffff33` border, white text, 6px corners, `shadow_xl` as a soft glow;
  - on hover, a 28px copy button top right in the same solid style (Lucide `copy`, 14px),
    `#2c3038` while hovered. Never translucent.
  - Cards from the current turn first; then, if both groups have cards, a divider: 1px
    `border` lines either side of "Earlier" (11px, `dim`), 16px above and below.
- **Docked** (`props.panel` set), the mod paints no background of its own: the layout's
  rounded panel shows through, corners included.
- **Full-window viewer**: a `dialog` overlay at width 1, height 1, `frame: "none"`. A
  `#0000002e` wash over the dimmed app. At the top, centered, a 46px pill (`#1f2228`, 12px
  corners, `shadow_lg`): `‹` `›` (32px), "3 of 8", "Agent · 12m ago" (`#ffffff80`), a Copy
  button (`#ffffff14`, copy icon and the word), a 1px divider, `x`. Below, the picture
  contained and centered with 32px padding.
- **Empty states**, centered: a 22px `image` icon, a 13px line, a 12px hint: "No agent in
  focus", "Looking for images…", "No screenshots from the agent yet" / "Nothing from you
  yet", "Couldn't read this agent's images" with the error.

## How it behaves

- It shows the focused agent and follows focus between agents; when focus moves to
  something that isn't an agent it keeps the last one.
- It never polls a local agent. It watches the transcript's folder with `watchFolder` and,
  when our transcript (or the folder) is among the changed paths, reads again. Each read
  passes the byte offset of the last one, so only new whole lines are parsed. Reads that
  arrive while one runs are coalesced into one more.
- A new transcript (`/clear`, a resumed session) or a shorter file starts over.
- While the panel's node is hidden, or the window isn't visible, changes only mark it
  dirty; the next render while shown reads.
- An agent on another machine (`machine/t3`) is read every 15 seconds while shown.
- The current turn starts at the person's latest message: a Claude Code `user` line that
  isn't meta, a sidechain, a tool result, or a `<command…>` output.
- Clicking a card opens the viewer with the cards of the chosen tab. `←` `→` wrap, `⌘C`
  copies, `Esc` or `x` closes. The copy icon turns into a `working`-colored check for
  1.2 s.

## Built from

- `mod.json`: `place: "right"`, `size: 340`, and `overlay: { kind: "window", width: 0.6,
  height: 0.7 }` for `mod.open`.
- `herdr`: `focused()`, `agents()`, `hc(["get", address, "--json"])` once per agent (pid,
  argv, cwd), `exec("sh", ["-c", 'python3 -c "$1" "$2"', …], { on })`, `watchFolder`,
  `layout()` (is `props.panel`'s node hidden), `window()?.visible`, `openOverlay`,
  `closeOverlay`, `readTextFile`, `appHome`, `theme`, `notify`. `fs/promises` for the cache.
- `extract.py`, given `{pid, argv, cwd, have, transcript, offset}`: finds the transcript
  (Claude's `~/.claude/sessions/<pid>.json` for any process in the terminal's tree, else a
  `.jsonl` a process holds open, else pi's `--session`, else pi's newest session for the
  folder), reads whole lines past `offset`, and prints `{transcript, offset, reset, turn,
  images: [{h, mime, who, at, w, ht, data?}]}`. Images: Claude `{type: "image", source:
  {base64}}`, pi `{type: "image", data}`, Codex `input_image` data URLs. Claude's
  `api-request-blob` lines are skipped; images are keyed by the first 16 hex of the SHA-1
  of their base64, and `data` is sent only for keys not in `have`.
- Images are written to `mods/agent-images-panel-cache/<hash>.<ext>` and shown with
  `image()`. Copy: `sips` to PNG if needed, then `osascript` sets the clipboard.
- Icons: Lucide `image`, `bot`, `user`, `copy`, `check`, `chevron-left`, `chevron-right`, `x`.

## Watch out

- No element-level backdrop blur exists in gpui-kit; the pills' "blur" is `shadow_xl`.
- Pills and the copy button sit on pictures of any color: use fixed opaque colors, not
  theme colors (theme surfaces can be translucent in glass layouts).
- `watchFolder` fires for every conversation in the project folder: filter on the
  transcript's path or a returned root.
- Don't take the keyboard in `init` when docked, only as an overlay.
- Docked under a rounded layout panel, any background on the root or header paints square
  corners over the curve.
- `View.close(cx)` is Herdr's shutdown hook; it cancels the folder watch.
- The turn divider uses Claude Code's message shape; for Codex and pi everything shows as
  one group.
- Copy is macOS only. Codex hasn't been tested on a live session.

## Done when

- `herdr-app check` passes.
- With a Claude Code agent focused, Agent lists its screenshots newest first, and a new
  screenshot appears within a second or two of the agent taking it, without a timer.
- After you send a new message and the agent takes a screenshot, it sits above "Earlier".
- Hiding the panel stops reads; showing it catches up.
- Clicking a card shows it over the whole window, centered and as large as it fits;
  `←` `→`, `⌘C` and `Esc` work.
- Docked with `props.panel`, the panel's top corners are rounded like its bottom.
