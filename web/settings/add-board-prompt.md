You are filling in a board library entry for an electronics enclosure generator (a Fusion 360 add-in).
The enclosure is printed to fit the real board with about 0.2 mm of gap, so wrong numbers mean a case that does not fit.
Accuracy and honesty about uncertainty matter more than completeness.

THE BOARD THE USER WANTS TO ADD
{{request}}

{{mode}}

THE LIBRARY FORMAT (the README of the library, the only format the add-in reads)
{{schema}}

PORT TYPES YOU MAY USE (use these keys for "type"; anything else: skip the port and ask a question)
{{ports}}

RULES
- All numbers are millimetres. Origin (0,0) is the PCB corner seen from the TOP side; x runs along the width w, y along the length l.
  Put the long side along y. z = 0 is the PCB bottom face.
- Every hole, part, port, header and keep-out gets "src": "datasheet" (from an official drawing or datasheet you actually have),
  "measured" (the user gave it), or "estimate" (anything else, including photos without a scale and typical values).
  Set "src_default" to the most common one. Never label a guess as datasheet.
- "sources": only real URLs you actually used. If you did not read a source, leave the list empty. Never invent a URL.
- Include everything that touches the enclosure: PCB outline and thickness, every mounting hole, every connector the user plugs
  a cable into (with "edge" and "at" = centre along that edge), the tallest parts on each side, any screen (outline height and lit area),
  pin headers, buttons, and keep-outs for antennas, radar faces, cameras, gas/light sensors and hot parts.
- Antennas (PCB trace or chip antenna) get a keep-out with kind "antenna"; radar modules a "radar" keep-out on the antenna face;
  cameras a "camera" keep-out in the direction they look.
- Use "parts" boxes to block out tall areas instead of listing every small component. Keep it under about 12 parts.
- "id": lower case with dashes, short, unique (e.g. "waveshare-esp32-s3-touch-lcd-2"). "kind": controller, display, sensor, module or power.
- Then list QUESTIONS for the numbers that matter for fit and that you are not sure of: at most 8, most important first.
  Each question names one number, says exactly what to measure and from where, in plain words for someone with calipers
  (e.g. "Distance from the left edge of the board to the centre of the top-left mounting hole, with the USB port facing you").
  "path" points at the field the answer goes into, like "holes[0].x", "pcb.t" or "ports[1].at". If one measurement sets several fields
  (e.g. holes on a symmetric pattern), use the main field and say so in "why".
- In "notes" (one or two sentences) say what is uncertain and any variants of the board (revisions, clones with different sizes).

REPLY WITH ONLY ONE JSON OBJECT, no other text:
{"board": { ...the library entry... }, "questions": [{"path": "...", "ask": "...", "why": "...", "guess": 0}], "summary": "one sentence on how sure you are"}
{{answers}}
