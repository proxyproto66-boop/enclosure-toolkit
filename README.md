# Enclosure Toolkit

A board library and enclosure generator for electronics projects, as a **Fusion add-in** and a **browser demo**.
Place your boards, and it builds a printable case around them: walls, standoffs, screw posts, port openings,
a screen window, cable exits, strain reliefs, controls, speaker grilles, vents, labels, text, themes and more,
all with a fit gap so things slide in. Then **Build in Fusion** turns it into real, editable bodies.

## Install in Fusion (Windows or Mac)

1. On this page, click **Code → Download ZIP** and unzip it somewhere you'll keep it (for example `Documents\Enclosure Toolkit add-in`).
2. In Fusion: **Utilities → Add-Ins** (or press **Shift+S**), open the **Add-Ins** tab, click the **+** next to "My Add-Ins",
   and pick the folder `fusion/EnclosureToolkit` inside what you unzipped.
3. Select **EnclosureToolkit**, tick **Run on Startup**, and click **Run**.
4. A **TOOLKIT** tab appears in the Design workspace. Click **Enclosure Toolkit** to open it.

To update later: **TOOLKIT → Reload toolkit**. It downloads the latest page and board library from this repo right away.
If the add-in's own code changed, it tells you; stop and run the add-in again (Utilities → Add-Ins) to use it.

Your own boards, saved layouts, settings and saved files live in `Documents/Enclosure Toolkit` and are never touched by updates.
Boards you add are also saved one file per board in `Documents/Enclosure Toolkit/My boards`, ready to add to the library here.

## The TOOLKIT tab

| Panel | Buttons |
|---|---|
| Enclosure | **Enclosure Toolkit** (the main window), **Add a board**, **Reload toolkit** |
| Mechanical | coming: gears and GT2 pulleys, printable threads, snap-fit designer, print-in-place joints, smart fasteners |
| Shape | **Style a part** (themes on any part); coming: silicone mold generator, lattices |
| AI | **Add a board with AI** (Gemini with Google Search); coming: describe a part |
| Check & Export | **Fit check**, **Export bodies as STL** (every visible body, one file each) |

**Build in Fusion** (Enclosure panel → Case tab) makes a new component with every printable part as a body,
plus simple blocks for the boards (in "Boards (reference)") so you can see them in place.
Round things are true cylinders and fillets. In a parametric design the bodies go into a Base Feature.

### Getting around (same as Fusion)

| Do this | To |
|---|---|
| Middle-drag | Pan |
| Shift + middle-drag | Orbit |
| Scroll | Zoom |
| Double-click the middle button, or F6 | Fit |
| Click the ViewCube | Look from a face, edge or corner (drag it to orbit; the house is Home) |
| Click / Shift-click | Select / add to the selection |
| Drag on empty space | Window select: left to right picks parts fully inside, right to left picks anything it touches |
| Drag the handle's arrows / arcs / squares | Slide along an axis / rotate (tilting is allowed) / move on a plane. Hold Alt to turn snapping off |
| After a drag | Type an exact distance or angle in the box beside the handle and press Enter |
| Right-click | Menu: turn, flip, lay flat, duplicate, hide, isolate, look at, delete |
| V / M / I | Hide or show / Move / Measure |

A board's port only gets a wall opening when it faces that wall square-on; tilted boards get a warning instead, and no standoffs.

## Style a part

TOOLKIT → Shape → **Style a part** puts a theme on any part: pick faces, or whole bodies, choose a theme and see it live on the part before clicking Style.

- Works on flat faces and on the outside of round (cylinder) faces; other faces are left alone. With a whole body picked, the bottom face is left plain by default (it's the one you print on).
- Settings: theme, intensity, detail size, variation (a different random layout), depth, edge margin (how far details stay from edges and holes), and raised + cut / cut only / raised only.
- The result is a new solid body: original + raised details − cut details. The original is kept, hidden.
- Themes (19): Sci-fi, Cyberpunk, Rugged, Minimal, Industrial, Mech armour, Tactical, Steampunk, Art deco, Aero / racing, Hex armour, Honeycomb, Voronoi organic, Circuit traces, Topographic, Retro 80s, Knurled grip, Carbon weave, Perforated. They live in `web/settings/themes.json`, so new ones need no code; the same themes work on enclosures (Style tab).
- In the browser demo, the **Style a part** button tries the themes on sample parts.


## Gemini (free) for adding boards

The first time you look a board up, the window asks for a Gemini API key: get one free at
[Google AI Studio](https://aistudio.google.com) (**Get API key**). It's stored on your computer in
`Documents/Enclosure Toolkit/settings.json`. The free tier sometimes won't do web searches; the toolkit
then asks again without search and tells you the numbers are estimates. "Ask Claude in a chat" is always there as a fallback.

## Folders

```
web/                     the toolkit page (same in the browser demo and in Fusion)
  library/               the board library: one JSON file per board, see library/README.md
  settings/              tuning numbers and data: enclosure, cables, controls, icons, themes, add-board prompt
  js/core/               geometry (CSG, shapes, outlines, recipes), library loading, undo/redo
  js/tools/              the generators: enclosure, add-ons (features/), wiring, decoration, auto-pack, add-board agent
  js/ui/, js/view/       panels, 3D view
fusion/EnclosureToolkit/ the Fusion add-in (Python, standard library only)
  enclosure_toolkit_lib/ local web server, geometry kernel, Gemini, updater, STL export
```

Most changes don't need code: add a board in `web/library/boards/` (and list it in `index.json`),
a connector or part size in `web/settings/*.json`, or a theme in `web/settings/themes.json`.

## How Fusion gets the geometry

The page builds every part from a small set of pieces (convex blocks, true cylinders, rounded rectangles)
combined with union / subtract / intersect, and keeps that "recipe" with each part. The add-in replays the
recipe with Fusion's temporary B-Rep tools, so what you see in the browser is what you get in Fusion.
