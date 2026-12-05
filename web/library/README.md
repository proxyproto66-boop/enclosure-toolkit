# Board & module library

Every board or module is **one JSON file** in `boards/`. Adding a board never needs a code change:
write the file (by hand, with the "New board" form, or with the add-board agent) and list it in `index.json`.

Shared shapes (USB-C, JST, headers...) live in `ports.json`, so a board only says *where* a port is. A port type with `"inside": true` (antenna, JST wiring) plugs in inside the case, so the generator makes no wall opening for it.

## Coordinates

All numbers are millimetres.

```
 y (length, l)
 ^
 |   PCB seen from the TOP side
 |
 +------> x (width, w)
(0,0) = PCB corner, z = 0 is the BOTTOM face of the PCB, z = t is the top face.
```

## Fields

| Field | What it is |
|---|---|
| `schema` | Always `1` for now. |
| `id` | Unique, lower-case, dashes (also the file name). |
| `name`, `maker`, `kind` | `kind` is one of `controller`, `display`, `sensor`, `module`, `power`. |
| `sources` | Where the numbers came from: `[{ "label": "...", "url": "..." }]`. |
| `verified` | `true` once someone has checked it against the real board (calipers or a fit plate). |
| `pcb` | `{ w, l, t, r, color }`: width, length, thickness, corner radius. |
| `holes` | Mounting holes: `[{ x, y, d }]` (centre + diameter). Empty if the board has none. |
| `parts` | Tall things: `[{ name, shape: "box"|"cyl", x, y, w, l, h, side: "top"|"bottom", color }]`. Boxes: x,y = corner. Cylinders: x,y = centre, `d` = diameter. |
| `screen` | `{ outline: {x,y,w,l,h}, active: {x,y,w,l} }`: glass outline + height above the PCB, and the lit area. |
| `ports` | `[{ name, type, edge: "x-"|"x+"|"y-"|"y+", at, side }]`: `type` is a key in `ports.json`, `at` = centre position along that edge. |
| `headers` | `[{ name, x, y, pins, pitch, axis: "x"|"y", side, h }]`: pin rows (x,y = first pin). |
| `keepouts` | Areas that must stay clear: `[{ name, kind: "antenna"|"radar"|"camera"|"sensor"|"heat", x, y, w, l, dir: "top"|"bottom"|"both", reach }]`. |
| `clearance` | `{ top, bottom }`: tallest thing above / below the PCB (worked out from parts if missing). |
| `src` | On any field: `"datasheet"`, `"measured"` or `"estimate"` (how much to trust it). `src_default` on the board sets the default. |

Fields marked `"src": "estimate"` are guesses that should be checked with calipers before printing a tight enclosure.
