// The images in the focused agent's conversation (Claude Code, Codex, pi), here or on
// another machine: look at them, copy one, paste it into any agent with Cmd+V.
//
// Works as a floating window (mod.open) or docked in a layout block. Docked, give it
// props { "panel": "<layout node id>" } so it only reads transcripts while that node shows.
// With props { "button": "<layout node id>" } it is instead an Images button that shows
// and hides that node, for a block after the tab strip in a tab bar's row.

import { View, div, image, svg } from "gpui-kit";
import { v_flex, h_flex } from "gpui-base";
import { exec, hc, focused, agents, theme, props, closeOverlay, readTextFile, appHome, notify, layout, window, watchFolder, openOverlay, run, shared } from "herdr";

const NARROW = 460;
function findNode(node, id) {
  if (!node || typeof node !== "object") return null;
  if (node.id === id) return node;
  for (const c of node.children ?? []) {
    const hit = findNode(c, id);
    if (hit) return hit;
  }
  return null;
}
import { writeFile, mkdir, readdir } from "fs/promises";

// Under mods/ but not a mod (no main.js). Names are content hashes, so a path never changes.
const CACHE = "mods/agent-images-panel-cache";
const EXT = { "image/png": "png", "image/jpeg": "jpg", "image/gif": "gif", "image/webp": "webp" };
const APPS = { "claude-code": "Claude Code", codex: "Codex", pi: "pi" };
const WHO = { you: "Me", tool: "Agent" };
// The copy button sits on any picture, light or dark: always solid, never see-through.
const BTN = { bg: "#1f2228", hover: "#2c3038", border: "#ffffff33", fg: "#ffffff" };
const GAP = 14;
const CARD_MIN = 200;
const abs = (rel) => `${appHome()}/${rel}`;

// Open / Reveal in Finder / Copy path for an image's saved copy (herdr-glass-file-menu, when
// it's installed). The panel keeps its own copy of each image, so that's the file shown.
const fileMenu = (im) => (_e, cx) => {
  cx.stop_propagation();
  openOverlay({ mod: "herdr-glass-file-menu", kind: "popup", width: 210, height: 103, props: { path: abs(im.rel), on: null } });
};
const icon = (name) => svg(`mods/agent-images-panel/${name}.svg`);

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const pad = (n) => String(n).padStart(2, "0");
function when(at) {
  const d = at ? new Date(at) : null;
  if (!d || isNaN(d)) return "";
  const mins = Math.floor((Date.now() - d) / 60000);
  if (mins < 1) return "just now";
  if (mins < 60) return `${mins}m ago`;
  const time = `${pad(d.getHours())}:${pad(d.getMinutes())}`;
  return d.toDateString() === new Date().toDateString() ? time : `${MONTHS[d.getMonth()]} ${d.getDate()}, ${time}`;
}

// A press on a control is not a window drag.
function control(el, onClick) {
  return el
    .cursor_pointer()
    .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
    .on_click((_e, cx) => {
      cx.stop_propagation();
      onClick(cx);
    });
}

function iconButton(t, id, name, onClick, tip) {
  return control(
    h_flex()
      .id(id)
      .size(28)
      .flex_none()
      .items_center()
      .justify_center()
      .rounded(6)
      .text_color(t.muted)
      .hover((s) => s.bg(t.hover).text_color(t.foreground))
      .tooltip(tip)
      .child(icon(name).size(15)),
    onClick,
  );
}

export default class AgentImages extends View {
  init(_props, cx) {
    // Button mode reads nothing: it only shows and hides the panel's node.
    if (props()?.button) {
      this.buttonMode = true;
      return;
    }
    const v = props()?.viewer;
    if (v) {
      this.viewerMode = true;
      this.items = v.items;
      this.open = this.items[v.index] ?? this.items[0];
      this.copied = null;
      this.h = cx.focus_handle();
      this.h.focus();
      return;
    }
    this.target = null;
    this.items = [];
    this.cached = null;
    this.filter = "tool";
    this.open = null;
    this.hover = null;
    this.copied = null;
    this.width = 0;
    this.height = 0;
    this.h = cx.focus_handle();
    // Docked, don't take the keyboard from the terminal on start.
    if (props()?.overlay) this.h.focus();
    this.watchGen = 0;
    this.follow(cx);
    // Herdr can only watch folders on this computer: an agent on another machine, or a
    // watch that failed, is read now and then instead (only the new lines, while shown).
    cx.timer.every(15000, (cx) => {
      if (this.target && (this.remote() || this.watchFailed)) this.load(cx);
    });
  }

  remote() {
    return Boolean(this.target?.includes("/"));
  }

  // Shown on screen: the window is presented, and the docked panel isn't hidden.
  shown() {
    if (window()?.visible === false) return false;
    const id = props()?.panel;
    if (!id) return true;
    const node = findNode(layout(), id);
    return !node || !node.hidden;
  }

  // The window is about the agent you're looking at: it follows focus between agents
  // and keeps the last one while something else (this window, a shell) has it.
  follow(cx) {
    // A chat pane (herdr-glass-chat) has no terminal of its own: its agent is the one it shows.
    const at = focused();
    const f = at?.terminal ?? (at?.pane ? shared(`chat.head:${at.pane}`)?.term : null);
    if (!f || f === this.target || !agents().some((a) => a.address === f)) return;
    this.stopWatch();
    this.target = f;
    this.src = null;
    this.transcript = null;
    this.offset = 0;
    this.turnStart = null;
    this.items = [];
    this.error = null;
    this.loaded = false;
    this.open = null;
    this.hover = null;
    this.load(cx);
  }

  stopWatch() {
    this.watchGen++;
    this.watch?.cancel();
    this.watch = null;
    this.watchDir = null;
    this.watchFailed = false;
  }

  // The agent writes its conversation as it goes; a change in that folder is the event.
  // Each change reads only the lines added since the last read.
  startWatch(dir, cx) {
    this.stopWatch();
    const gen = this.watchGen;
    this.watchDir = dir;
    cx.spawn(async (cx) => {
      while (gen === this.watchGen) {
        let paths;
        try {
          this.watch = watchFolder(dir);
          paths = await this.watch;
        } catch {
          if (gen === this.watchGen) this.watchFailed = true;
          return;
        }
        if (gen !== this.watchGen) return;
        // Other conversations in the same project folder change too: only ours counts
        // (a returned root means "anything may have changed").
        if (paths.some((p) => p === this.transcript || p === dir || dir.startsWith(`${p}/`))) this.load(cx);
      }
    });
  }

  load(cx) {
    const target = this.target;
    if (!target) return;
    // Hidden: read when it shows again. Busy: one more read once this one ends.
    if (!this.shown()) return void (this.dirty = true);
    if (this.busy) return void (this.again = true);
    this.busy = true;
    this.dirty = false;
    cx.spawn(async (cx) => {
      let fresh = null;
      let reset = false;
      let error = null;
      try {
        if (!this.cached) {
          await mkdir(abs(CACHE), { recursive: true });
          this.cached = new Set((await readdir(abs(CACHE))).map((n) => n.split(".")[0]));
        }
        if (!this.src) {
          const t = JSON.parse((await hc(["get", target, "--json"])).stdout);
          this.src = { pid: t.pid, argv: t.foreground?.argv ?? t.argv ?? [], cwd: t.foreground?.cwd ?? t.cwd };
        }
        const req = JSON.stringify({ ...this.src, have: [...this.cached], transcript: this.transcript, offset: this.offset });
        const on = this.remote() ? target.split("/")[0] : null;
        this.script ??= await readTextFile(abs("mods/agent-images-panel/extract.py"));
        // Through sh: a remote core's own PATH may not reach python3.
        const r = await exec("sh", ["-c", 'python3 -c "$1" "$2"', "sh", this.script, req], { on });
        if (r.code !== 0) throw new Error(r.stderr.trim() || `exit ${r.code}`);
        const out = JSON.parse(r.stdout);
        for (const im of out.images) {
          im.rel = `${CACHE}/${im.h}.${EXT[im.mime] ?? "png"}`;
          if (im.data) {
            await writeFile(abs(im.rel), Buffer.from(im.data, "base64"));
            this.cached.add(im.h);
            delete im.data;
          }
        }
        if (target === this.target) {
          reset = out.reset;
          this.transcript = out.transcript;
          this.offset = out.offset;
          if (out.reset) this.turnStart = null;
          if (out.turn) this.turnStart = out.turn;
          if (!out.transcript) error = "Couldn't find this agent's conversation.";
          else if (!on) {
            const dir = out.transcript.slice(0, out.transcript.lastIndexOf("/"));
            if (dir !== this.watchDir || this.watchFailed) this.startWatch(dir, cx);
          }
        }
        fresh = out.images.reverse();
      } catch (e) {
        error = String(e?.message ?? e).replace(/^Error: /, "");
      }
      this.busy = false;
      // Focus moved to another agent meanwhile: this answer is stale.
      if (target !== this.target) return this.load(cx);
      if (fresh) {
        const old = reset ? [] : this.items;
        const known = new Set(old.map((im) => im.h));
        this.items = [...fresh.filter((im) => !known.has(im.h)), ...old];
      }
      this.error = error;
      this.loaded = true;
      if (this.open) this.open = this.items.find((im) => im.h === this.open.h) ?? null;
      if (this.again) {
        this.again = false;
        this.load(cx);
      }
      cx.notify();
    });
  }

  async close(_cx) {
    this.stopWatch();
  }

  copyImage(im, cx) {
    cx.spawn(async (cx) => {
      let path = abs(im.rel);
      if (!path.endsWith(".png")) {
        const png = abs(`${CACHE}/${im.h}.png`);
        await exec("sips", ["-s", "format", "png", path, "--out", png]);
        path = png;
      }
      const r = await exec("osascript", ["-e", `set the clipboard to (read (POSIX file "${path}") as «class PNGf»)`]);
      if (r.code !== 0) {
        notify({ title: "Couldn't copy the image", body: r.stderr.trim(), level: "error" });
        return;
      }
      this.copied = im.h;
      cx.notify();
      cx.timer.after(1200, (cx) => {
        if (this.copied === im.h) this.copied = null;
        cx.notify();
      });
    });
  }

  // Copy's icon turns into a check for a moment; the button keeps its size and words.
  copyIcon(t, im) {
    const done = this.copied === im.h;
    return icon(done ? "check" : "copy").size(14).when(done, (el) => el.text_color(t.working));
  }

  step(shown, by, cx) {
    const i = shown.findIndex((im) => im.h === this.open?.h);
    if (i < 0) return;
    this.open = shown[(i + by + shown.length) % shown.length];
    cx.notify();
  }

  dismiss() {
    const overlay = props()?.overlay;
    if (overlay) closeOverlay(overlay);
  }

  header(t) {
    const agent = agents().find((a) => a.address === this.target);
    const machine = this.target?.includes("/") ? this.target.split("/")[0] : null;
    const who = agent ? `${APPS[agent.app] ?? agent.app ?? "Agent"}${machine ? ` on ${machine}` : ""}` : "";
    const count = (f) => this.items.filter((im) => f === "all" || im.who === f).length;
    const narrow = this.width > 0 && this.width < NARROW;
    const segment = (f, label, glyph) => {
      const on = this.filter === f;
      return control(
        h_flex()
          .id(`ai-f-${f}`)
          .h(24)
          .px(10)
          .gap(6)
          .items_center()
          .rounded(5)
          .text_size(12)
          .when(on, (el) => el.bg(t.surface).shadow_sm())
          .text_color(on ? t.foreground : t.muted)
          .hover((s) => s.text_color(t.foreground))
          .child(icon(glyph).size(13))
          .child(label)
          .child(div().text_color(t.dim).child(String(count(f)))),
        (cx) => {
          this.filter = f;
          this.open = null;
          this.hover = null;
          cx.notify();
        },
      );
    };
    const title = h_flex()
      .h(narrow ? 36 : 48)
      .flex_none()
      .gap(10)
      .items_center()
      .child(icon("image").size(15).text_color(t.muted))
      .child(div().flex_none().font_semibold().text_size(13).child("Images"))
      .child(h_flex().flex_1().min_w(0).gap(6).text_size(12)
        .child(div().flex_none().text_color(t.muted).child(who))
        .when(Boolean(agent?.title) && !narrow, (el) => el
          .child(div().flex_none().text_color(t.dim).child("·"))
          .child(div().min_w(0).text_color(t.dim).truncate().child(agent.title))));
    const filters = h_flex().flex_none().p(2).gap(2).rounded(7).bg(t.raised)
      .child(segment("tool", "Agent", "bot"))
      .child(segment("you", "Me", "user"));
    const close = (el) => el.when(Boolean(props()?.overlay), (el) => el.child(iconButton(t, "ai-close", "x", () => this.dismiss(), "Close  Esc")));
    if (narrow) {
      return v_flex()
        .flex_none()
        .pl(14)
        .pr(10)
        .pb(10)
        .when(!props()?.panel, (el) => el.bg(t.chrome))
        .border_b(1)
        .border_color(t.border)
        .child(close(title))
        .child(h_flex().justify_center().child(filters));
    }
    return close(h_flex()
      .h(48)
      .pl(16)
      .pr(10)
      .gap(10)
      .flex_none()
      .items_center()
      .when(!props()?.panel, (el) => el.bg(t.chrome))
      .border_b(1)
      .border_color(t.border)
      .child(title.flex_1().min_w(0))
      .child(filters));
  }

  grid(t, shown) {
    const inner = Math.max(0, this.width - 2 * 18);
    const cols = Math.max(1, Math.floor((inner + GAP) / (CARD_MIN + GAP)));
    const w = Math.floor((inner - GAP * (cols - 1)) / cols);
    const thumbH = Math.round(w * 0.625);
    // The pop-up takes the half away from the hovered card, so it never covers the pointer.
    // One column (a docked panel): the card is already as big as the pop-up would be.
    const hover = cols > 1 && this.hover && shown.includes(this.hover.im) ? this.hover : null;

    const card = (im, i) => {
      const hovered = this.hover?.im === im;
      return control(
        v_flex()
          .id(`ai-${im.h}`)
          .w(w)
          .gap(7)
          .on_hover((inside, cx) => {
            if (inside) this.hover = { im, right: i % cols < cols / 2 };
            else if (this.hover?.im === im) this.hover = null;
            cx.notify();
          })
          .child(
            div()
              .relative()
              .h(thumbH)
              .rounded(8)
              .overflow_hidden()
              .border(1)
              .border_color(hovered ? t.accent : t.border)
              .bg(t.canvas)
              .on_mouse_down("right", fileMenu(im))
              .child(image(im.rel).size_full())
              // Who and when sit on the picture, in the same solid pills as the copy button.
              .child(h_flex().absolute().top(6).left(6).h(24).px(7).gap(6).items_center().rounded(6)
                .bg(BTN.bg).border(1).border_color(BTN.border).text_color(BTN.fg).text_size(11).shadow_xl()
                .tooltip(WHO[im.who] ?? im.who)
                .child(icon(im.who === "you" ? "user" : "bot").size(13))
                .when(Boolean(when(im.at)), (el) => el.child(when(im.at))))
              .when(hovered || this.copied === im.h, (el) => el.child(
                control(
                  h_flex()
                    .id(`ai-qc-${im.h}`)
                    .absolute()
                    .top(6)
                    .right(6)
                    .size(28)
                    .items_center()
                    .justify_center()
                    .rounded(6)
                    .bg(BTN.bg)
                    .border(1)
                    .border_color(BTN.border)
                    .shadow_xl()
                    .text_color(BTN.fg)
                    .hover((s) => s.bg(BTN.hover))
                    .tooltip("Copy image")
                    .child(this.copyIcon(t, im)),
                  (cx) => this.copyImage(im, cx),
                ))),
          ),
        (cx) => {
          this.hover = null;
          this.openViewer(shown, im);
          cx.notify();
        },
      );
    };

    return div()
      .flex_1()
      .min_h(0)
      .relative()
      .child(
        v_flex()
          .id("ai-grid")
          .size_full()
          .overflow_y_scroll()
          .p(18)
          .child(this.groups(t, shown, card)))
      .when(Boolean(hover), (el) => el.child(this.popup(t, hover, inner)));
  }

  // Pictures from the turn running now (or the one that just finished) come first; a thin
  // divider sets them apart from earlier turns.
  groups(t, shown, card) {
    const start = this.turnStart ? Date.parse(this.turnStart) : NaN;
    const recent = isNaN(start) ? shown : shown.filter((im) => Date.parse(im.at) >= start);
    const earlier = isNaN(start) ? [] : shown.filter((im) => !(Date.parse(im.at) >= start));
    const wrap = (list, offset) => h_flex().flex_wrap().gap(GAP).children(list.map((im, i) => card(im, i + offset)));
    if (!recent.length || !earlier.length) return wrap(shown, 0);
    return v_flex()
      .child(wrap(recent, 0))
      .child(h_flex().my(16).gap(10).items_center()
        .child(div().flex_1().h(1).bg(t.border))
        .child(div().text_size(11).text_color(t.dim).child("Earlier"))
        .child(div().flex_1().h(1).bg(t.border)))
      .child(wrap(earlier, recent.length));
  }

  // Sized to the picture, at most its own size (×2 for tiny ones), so nothing floats in a box.
  popup(t, hover, inner) {
    const PAD = 8;
    const { w, ht } = hover.im;
    const maxW = Math.floor(inner / 2) - GAP - 2 * PAD;
    const maxH = Math.max(120, this.height - 48 - 2 * 18 - 2 * PAD);
    const s = w && ht ? Math.min(maxW / w, maxH / ht, 2) : 1;
    const box = (n, fallback) => (n ? Math.round(n * s) + 2 * PAD : fallback);
    return div()
      .absolute()
      .top(18)
      .w(box(w, maxW + 2 * PAD))
      .h(box(ht, maxH + 2 * PAD))
      .when(hover.right, (d) => d.right(18))
      .when(!hover.right, (d) => d.left(18))
      .p(PAD)
      .rounded(10)
      .border(1)
      .border_color(t.border)
      .bg(t.popover)
      .shadow_lg()
      .child(image(hover.im.rel).size_full().rounded(4));
  }

  // Clicking a picture opens it over the whole window, as large as it fits.
  openViewer(shown, im) {
    openOverlay({
      mod: "agent-images-panel",
      kind: "dialog",
      width: 1,
      height: 1,
      frame: "none",
      props: {
        viewer: {
          items: shown.map(({ h, rel, who, at, w, ht }) => ({ h, rel, who, at, w, ht })),
          index: Math.max(0, shown.indexOf(im)),
        },
      },
    });
  }

  fullscreen(t) {
    const im = this.open;
    const all = this.items;
    const i = all.findIndex((x) => x.h === im.h);
    const btn = (id, name, onClick, tip) => control(
      h_flex().id(id).size(32).flex_none().items_center().justify_center().rounded(7)
        .text_color("#ffffffcc")
        .hover((s) => s.bg("#ffffff1f").text_color("#ffffff"))
        .tooltip(tip)
        .child(icon(name).size(16)),
      onClick);
    return v_flex()
      .id("ai-full")
      .size_full()
      .bg("#0000002e")
      .text_color("#ffffff")
      .track_focus(this.h)
      .on_key_down((e, cx) => {
        const k = e.keystroke;
        if (k === "escape") {
          cx.stop_propagation();
          this.dismiss();
        } else if (k === "left" || k === "right") {
          cx.stop_propagation();
          this.step(all, k === "left" ? -1 : 1, cx);
        } else if (k === "cmd-c" || k === "ctrl-c") {
          cx.stop_propagation();
          this.copyImage(im, cx);
        }
      })
      .child(h_flex().flex_none().justify_center().pt(14).pb(12).child(h_flex().h(46).px(8).gap(4).items_center()
        .rounded(12).bg(BTN.bg).border(1).border_color(BTN.border).shadow_lg()
        .when(all.length > 1, (el) => el
          .child(btn("ai-prev", "chevron-left", (cx) => this.step(all, -1, cx), "Previous  ←"))
          .child(btn("ai-next", "chevron-right", (cx) => this.step(all, 1, cx), "Next  →"))
          .child(div().ml(6).text_size(13).text_color("#ffffffb3").child(`${i + 1} of ${all.length}`)))
        .child(div().ml(10).mr(6).text_size(13).text_color("#ffffff80").child(`${WHO[im.who] ?? im.who} · ${when(im.at)}`))
        .child(control(
          h_flex().id("ai-copy").h(32).px(12).gap(7).items_center().rounded(7).text_size(13)
            .bg("#ffffff14").text_color(BTN.fg)
            .hover((s) => s.bg("#ffffff29"))
            .tooltip("Copy image  ⌘C")
            .child(this.copyIcon(t, im))
            .child("Copy"),
          (cx) => this.copyImage(im, cx)))
        .child(div().w(1).h(18).mx(4).bg("#ffffff26"))
        .child(btn("ai-close", "x", () => this.dismiss(), "Close  Esc"))))
      .child(h_flex().id("ai-big").flex_1().min_h(0).px(32).pb(32).items_center().justify_center()
        .on_mouse_down("right", fileMenu(im))
        .child(image(im.rel).size_full().rounded(10)));
  }

  // The Images button, styled like the tab bar's Files and Changes buttons: lit while the
  // panel shows. It carries the bar's right edge, so it ends 8px from the card's border.
  toggle(t) {
    const id = props().button;
    const node = findNode(layout(), id);
    const on = Boolean(node && !node.hidden);
    return h_flex().size_full().pr(8).items_center().justify_end().bg(t.chrome)
      .child(control(
        h_flex().id("ai-toggle").h(26).px(8).gap(5).flex_none().items_center().rounded(8)
          .text_size(12).bg(on ? t.selected : t.chrome).text_color(on ? t.foreground : t.muted)
          .hover((s) => s.bg(t.hover))
          .child(icon("image").size(14))
          .child("Images"),
        () => run("layout.toggle", { id }),
      ));
  }

  render(cx) {
    if (this.buttonMode) return this.toggle(theme());
    if (this.viewerMode) return this.fullscreen(theme());
    this.follow(cx);
    // Changes arrived while hidden: read them now that it shows.
    if (this.dirty && this.shown()) this.load(cx);
    const t = theme();
    const shown = this.items.filter((im) => im.who === this.filter);

    const empty = (title, hint) =>
      v_flex().flex_1().gap(8).items_center().justify_center()
        .child(icon("image").size(22).text_color(t.dim))
        .child(div().text_size(13).text_color(t.muted).child(title))
        .when(Boolean(hint), (el) => el.child(div().max_w(420).text_size(12).text_color(t.dim).child(hint)));
    let body;
    if (!this.target) body = empty("No agent in focus", "Click an agent's terminal; this window follows it.");
    else if (this.error && !this.items.length) body = empty("Couldn't read this agent's images", this.error);
    else if (!this.loaded) body = empty("Looking for images…");
    else if (!shown.length) body = empty(
      this.filter === "you" ? "Nothing from you yet" : "No screenshots from the agent yet",
      this.filter === "you" ? "Images you paste into the agent with ⌘V show up here."
        : "Screenshots and images its tools produce show up here, newest first.");
    else body = this.grid(t, shown);

    return v_flex()
      .id("ai-root")
      .size_full()
      // Docked, the layout's rounded panel is the background: nothing square over its corners.
      .when(!props()?.panel, (el) => el.bg(t.surface))
      .text_color(t.foreground)
      .track_focus(this.h)
      .on_size_change((size, cx) => {
        if (Math.abs(size.width - this.width) > 1 || Math.abs(size.height - this.height) > 1) {
          this.width = size.width;
          this.height = size.height;
          cx.notify();
        }
      })
      .on_key_down((e, cx) => {
        const k = e.keystroke;
        if (k === "escape" && props()?.overlay) {
          cx.stop_propagation();
          this.dismiss();
        }
      })
      .child(this.header(t))
      .child(body);
  }
}
