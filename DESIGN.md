---
version: alpha
name: agent-pack comix
description: An underground comic starring pixel sprites. Comix for structure, pixels for the cast, brutalism for the controls.
colors:
  primary: "#ff6fae"
  on-primary: "#000000"
  ink: "#000000"
  ink-soft: "#4a4a4a"
  paper: "#ffffff"
  stock: "#bfe8d4"
  published: "#2f4fea"
  draft: "#ffd21f"
  danger: "#d3201a"
  on-danger: "#ffffff"
  costume-orange: "#ff8a3d"
  costume-violet: "#a08cff"
  costume-teal: "#19b7a5"
  costume-lime: "#b4db2c"
typography:
  masthead:
    fontFamily: Dela Gothic One
    fontSize: 60px
    fontWeight: 400
    lineHeight: 1
  heading:
    fontFamily: Dela Gothic One
    fontSize: 36px
    fontWeight: 400
    lineHeight: 1.08
  label-title:
    fontFamily: Dela Gothic One
    fontSize: 18px
    fontWeight: 400
    lineHeight: 1.08
  balloon-splash:
    fontFamily: Shantell Sans
    fontSize: 36px
    fontWeight: 700
    lineHeight: 1.12
  balloon:
    fontFamily: Shantell Sans
    fontSize: 18px
    fontWeight: 600
    lineHeight: 1.3
  body:
    fontFamily: Shantell Sans
    fontSize: 16px
    fontWeight: 500
    lineHeight: 1.45
  small:
    fontFamily: Shantell Sans
    fontSize: 14px
    fontWeight: 600
    lineHeight: 1.45
  identifier:
    fontFamily: Departure Mono
    fontSize: 16.5px
    fontWeight: 400
    lineHeight: 1.3
  version:
    fontFamily: Departure Mono
    fontSize: 33px
    fontWeight: 400
    lineHeight: 1
rounded:
  none: 0px
spacing:
  px: 3px
  xs: 6px
  sm: 12px
  md: 18px
  lg: 24px
  xl: 36px
  xxl: 60px
components:
  button:
    backgroundColor: "{colors.paper}"
    textColor: "{colors.ink}"
    rounded: "{rounded.none}"
    padding: 0 15px
    height: 42px
  button-primary:
    backgroundColor: "{colors.primary}"
    textColor: "{colors.on-primary}"
    rounded: "{rounded.none}"
    padding: 0 15px
    height: 42px
  button-hover:
    backgroundColor: "{colors.ink}"
    textColor: "{colors.paper}"
  button-danger:
    backgroundColor: "{colors.danger}"
    textColor: "{colors.on-danger}"
  balloon:
    backgroundColor: "{colors.paper}"
    textColor: "{colors.ink}"
    typography: "{typography.balloon}"
  publish-bar:
    backgroundColor: "{colors.draft}"
    textColor: "{colors.ink}"
    padding: 12px 36px
---

# agent-pack design

See it: [docs/design/specimen.html](docs/design/specimen.html). It shows the roster and
agent screens in this style, plus every part on its own. When this file and the specimen
disagree, this file wins; fix the specimen.

## Overview

agent-pack manages a cast of agents. Each one answers a single question and carries a
loadout. So the app is drawn as an underground comic, and the agents are its characters.

Three styles meet here, and each has one job:

| Style | Draws | Never draws |
| --- | --- | --- |
| **Comix** | Structure: panels, balloons, captions, mastheads | Buttons and inputs |
| **Pixel art** | The cast: agents and the items they carry | Decoration, scenery, generic UI icons |
| **Brutalism** | Controls: square boxes, thick lines, plain words | Anything you can't press or type in |

If you can't say which job an element is doing, cut it.

**The one loud thing on any screen is the cast.** Sprites on flat colour, talking.
Everything around them is black lines on white paper or mint stock. It should feel
hand-made and a little rude, but you should never have to hunt for a button.

## Colors

Flat ink only: no gradients that blend, no transparency, no tints of a colour.

**Base.** `ink` is true black, for lines and lettering. `paper` is white, for anything you
read from or type into. `stock` is the mint page behind it all, like a comic printed on
cheap coloured paper. `ink-soft` is for hints and placeholders, and is the only grey.

**Meaning.** These four always mean the same thing and appear for no other reason.

- `primary` pink: the main action. One per view.
- `published` cobalt: this is live.
- `draft` yellow: this has changes nobody else can see yet.
- `danger` red: this failed, or will destroy something.

**Costumes.** Orange, violet, teal and lime tell agents apart. They fill panel stages and
sprite bodies, and mean nothing else. Never use one for a status, link or button. A
sprite's body and its stage are always different costumes.

Text on every colour is ink, except on cobalt and red, where it is paper. All of these
pairs pass WCAG AA (4.5:1). Links are ink and underlined, never coloured.

There is no dark mode. It's a printed page.

## Typography

- **Dela Gothic One** is for titles: page mastheads, section headings, agent names. Always
  sentence case. Never below 18px, and never for a full sentence in the app itself.
- **Shantell Sans** is the letterer's hand, for everything you read: balloons, body,
  buttons, fields. Balloons use 600 or 700, body uses 500. Never go below 14px or lighter
  than 500; the strokes get too thin.
- **Departure Mono** is for names machines use: ids, model refs, versions, counts. Its
  pixels only land cleanly at multiples of its 11px grid, so use **16.5px or 33px** and
  nothing else.

Text that runs past a few lines of code, such as an agent's instructions, uses JetBrains
Mono at 14px. A pixel face is tiring to read at length.

All three display faces are under the SIL Open Font License and available from Fontsource:
`@fontsource/dela-gothic-one`, `@fontsource-variable/shantell-sans`, `@fontsource/departure-mono`.

## Layout

**The design pixel is 3px.** Borders, gaps, corner steps, shadows and sprite scales are all
multiples of it. That shared unit is what makes the comix and pixel halves look like one
drawing.

**Lists of agents are comic pages.** Panels sit in rows with a 12px gutter. Every row fills
the full width, and the first panel in each run of five is wider, so the page has a rhythm
instead of a grid of identical cards. Use a wrapping flex row: `flex: 1 1 264px`, and `390px` for
`:nth-child(5n + 1)`.

**Lists of everything else are plain.** Skills, docs, tools and models are ruled rows
inside one box. Only agents get panels.

**Mastheads** put the version in a corner box, left of the title, like the issue number on
a cover. Below 480px the box moves above the title.

Align left. Keep running text under 65 characters a line. Below 860px everything becomes
one column and the side nav becomes a scrolling bar.

## Elevation & Depth

The page is flat. **Only things you can press cast a shadow**: a solid black one, 3px right
and 3px down, never blurred. Pressing a button moves it by 3px into its own shadow.

Panels, boxes and balloons never get a shadow, however tempting. If it has one, people
will click it.

## Shapes

- Corners are square. `border-radius` is always 0.
- Borders are 3px solid ink. There are no thin or grey dividers.
- The balloon is the one exception: its corners step in pixels, drawn with a nine-slice
  `border-image`. Nothing else gets stepped corners, so a stepped corner always means
  someone is talking.
- A dashed border means an empty place: a free slot, a spot for another agent, a disabled
  button.

**Dither** is a checkerboard of 3px squares, and it means *not finished printing*. It marks
drafts and nothing else. It is never a background texture.

## Components

**Agent panel.** From top to bottom: a balloon with the mission, a stage with the sprite on
the left and its items on the right, then a white caption with the name, status and first
model. The sprite stands on the caption's top line; it never floats.

**Character screen.** The top of an agent's page, laid out like a game's character view. The
sprite stands in the middle at 288px on a bar holding its role, talking in a balloon. Its
tools are gear slots down both sides, with its first model on the left and its stats on the
right. Skills follow directly below, with descriptions. Everything else about the agent
comes after that. Stats are plain facts; don't invent a power score.

**Gear slot.** An 84px square with a 48px item: a plug for an MCP server, a terminal for a
command, a hammer for a built-in tool. The name sits underneath. Tools alternate left and
right. There are at least three slots a side and always an empty one, which opens the
picker. Slots shrink to 66px on phones but stay beside the character.

**Balloon.** Holds an agent's own words: its mission. The tail points at the sprite. The
app itself never speaks in a balloon, so errors, hints and empty states go in boxes.

**Items.** One 36px square cell per thing equipped: bolt for a skill, page for a doc,
hammer for a tool. Show each one instead of a count, up to six, then "+4". Give each cell a
text name for screen readers.

**Model ladder.** Real stairs, cheapest model on the lowest step. Height shows order only.
With one model, more than three, or a narrow screen, use a numbered list.

**Status.** An 18px square and a word, always both. Empty is *Never published*, yellow
dither is *Draft*, solid cobalt is *Published*.

**Publish bar.** Yellow, stuck to the top of the page while there are unpublished changes.
Its lower edge breaks into dither. This holds the view's pink button.

**Buttons.** 42px tall, square, labelled with a plain verb and its object: "Equip a tool".
Hover inverts to black. Focus adds a 3px ink ring with a 3px gap.

**Picker.** Opens over the page like an inset panel, with a 12px stock gutter around it
instead of a shadow or a dimmed background. The highlighted row inverts to ink.

**Diff.** Added lines sit on yellow, because they aren't published yet. Removed lines are
red and struck through. Every line keeps its + or -.

**Errors.** A paper box with a red border and ink text that says what happened and what to
do next.

**UI icons.** Prefer words. Where space forces an icon, such as remove or reorder, use
Lucide with a 3px stroke and square caps. Pixel icons are reserved for items.

### Drawing sprites

- Agents are 16 by 16. Items are 8 by 8. Both are stored as text grids, one letter per
  pixel, in `packages/cast/src/cast.json`. The web and Mac apps both draw from it, so a new
  sprite is drawn once. The colours are there too; a test keeps `styles.css` in step.
- Draw the left half and mirror it. Outline the whole silhouette in 1px of ink.
- Use ink, paper, a body costume and one accent. No shading and no in-between colours.
- Make the head carry the job: a hard hat builds, a big lens reviews, goggles research. It
  should be recognisable as a solid black shape at 48px.
- Scale by whole multiples of 3: 48, 96, 144, 192 or 288px. Set `shape-rendering: crispEdges`
  on SVG and `image-rendering: pixelated` on images.
- Agents people create get one of the spare heads and a set of costumes, picked from the
  agent's id so it stays the same everywhere. Add a spare head to `SPARE` to widen the cast.

### On the Mac

The Mac app (`apps/mac`) is native in how it behaves and comic in how it looks. macOS keeps the
window buttons, menus, shortcuts and link handling. Everything inside the window is drawn by these
rules, so no system glass, sidebars, rounded controls or blue focus glow.

- The menu bar icon is one sprite's outline in a single colour, which the system tints.
- The strip under it is the roster's cast in joined panels, up to five to a row. A caption is
  yellow while that agent has unpublished changes and ink when it's chosen.
- The character there is 144px with 66px slots. It has the same parts as the window, smaller.
- A window opens with nothing focused, so a stray key can't rewrite an agent.
- The sidebar lists each roster with its cast under it, then every kind of record. The chosen
  row is ink.
- The page answers at the bottom right, in a paper box that goes away by itself. Errors stay at
  the top until they're dismissed.

### Motion

Nothing moves until you do something. Movement happens in jumps, using `steps()`, never
easing. Pointing at a panel makes its sprite hop by two design pixels. Publishing fills the
dither to solid in four steps. With reduced motion on, both changes are instant.

## Do's and Don'ts

- Do let one agent be big. The agent page is a splash panel, not a form with an avatar.
- Do write plainly. The drawing is the joke; the words are the instructions.
- Do keep forms, diffs and tables sober: ink on paper, 3px lines, no sprites.
- Don't add "POW!" bursts, speed lines, fake paper creases or scanlines.
- Don't tilt anything. Straight panels make the sprites funnier.
- Don't use a sprite as a loading spinner, bullet or background pattern.
- Don't use all caps, even though comics do. It's hard to read at 14px.
- Don't rely on colour alone. Every status and costume comes with a word or a name.
