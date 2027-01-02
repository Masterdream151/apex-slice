# ApexSlice

![ApexSlice](preview.png)

A 3D printing slicer that runs entirely in the browser. React, TypeScript, Tailwind CSS and Three.js for the interface; all slicing happens in a Web Worker, so the viewport stays responsive.

Questions, bugs or ideas: **support@apexslice.com**

## Run it

The site is at **https://apexslice.com/**. GitHub Pages serves the top folder of `main`: a small `index.html`, and in `assets/` the program cut into files. Fonts, the modelling kernel and the sample boat are fetched when they are needed, so the page starts quickly. `npm run build` also makes a single-file version with everything in it.

To change the code (Node 20.19 or newer):

```bash
cd app
npm install
npm run dev      # development server
npm run build    # type-check, then write one self-contained dist/index.html
npm run site     # build, then update the live site files at the top of the repo
npm test         # check the modelling tools, then slice the samples with many settings and check the G-code text
```

The built page is a single file and can be hosted anywhere.

## Use it

1. Press **Import 3D** or drop STL and 3MF files on the plate, several at once if you like. Or start from a simple shape or a sample. The arrow beside the button has **Drop to bed** and other file types.
2. Move, rotate, scale, mirror, clone, lay flat, arrange or paint it. Change its shape with the tools below.
3. Pick a preset on the right and change what you need.
4. Press **Slice plate**, scrub the layers (right) and moves (bottom), then **Export G-code**.

A `.gcode` file from any slicer can be dropped in as well, to preview it. **Export STL** saves everything on the plate as one STL. **Save** writes a 3MF project with filaments and settings, or only the selected shapes as STL. The plate is remembered between visits.

**3MF colors.** Parts, names, filament numbers, face paint and part colors are kept. File colors go to filament slots the plate does not use yet; when none is free, to the nearest color. Image textures and blended colors are not read. STL files have no colors and take filament T0.

**Up is up.** ApexSlice works with Z up, like CAD programs and slicers, so files come in the way they were saved and nothing is turned.

### Plates, STEP files, offline

**Several plates.** ⋯ on the plate panel, New plate. Each plate is sliced on its own; **Save project** keeps them all, and 3MF projects with several plates from Bambu Studio or OrcaSlicer open that way, too.

**STEP and IGES.** Read by [occt-import-js](https://github.com/kovacsv/occt-import-js) (LGPL 2.1, in `step/`), loaded the first time such a file is opened. Needs the website, not the saved single file.

**Offline.** After the first visit the site also opens without a connection, and can be installed from the browser or the Home Screen.

### Printers and tuning

**Size and speed of walls.** A printed line has round sides. Walls are laid in by that much, so a 20 mm cube is 20 mm wide and holes are as wide as drawn. Walls that lean out slow down in steps, down to **Overhangs** at half a line width. The first solid layer above sparse infill has its own speed, **Solid over infill**.

**Printers.** The list on the **Printer** tab has common machines from Creality, Bambu Lab, Prusa, Elegoo and Anycubic. Sizes, speed limits and retraction are the makers' figures; the start and end commands are short ones written for this program and have not been tried on every machine, so stay close for the first print. Bambu Lab printers and Prusa's newer ones need start commands only their own program knows: prepare and preview here, then save the project for Bambu Studio or PrusaSlicer.

**Tune your printer.** Under **Shapes**: a temperature tower (5 °C cooler every 10 mm), flow tiles (94 to 106 %) and a retraction test (more with every step). Print one, click it on the plate and tap the best number; it becomes the setting.

**Filaments by brand.** The Filament tab lists common ones from Bambu Lab, Elegoo, eSUN, SUNLU, Overture, Polymaker and JAYO.

**Soft seam.** Quality, Soft seam: the outer wall starts as a wedge and fades out over it. Best on round shapes.

**Layer height.** A tool on the left, or **V**. **Adaptive** lays thin layers on slopes and thick ones on upright walls; a slider goes from quality to speed, **Smoothing** spreads the changes. Or draw it: choose Finer or Thicker and rub up and down the model, or pull the curve beside it. The model shows the real layers, blue for finer and orange for thicker than normal. All objects on a plate share their layers, and every plate keeps its own.

**Settings by height.** Click an object: other layer heights, infill, walls or supports between two heights.

**Less color waste.** The prime tower gets only what each pair of colors needs: a lot from black to white, little from white to black.

**Brim ears.** Bed adhesion, Brim ears: small discs on sharp corners only. Size and sharpness can be set.

### Change the shape

| Tool | What it does |
|---|---|
| Push or pull a face | Point at a face, it lights up, drag it in or out. Or move it in any direction, tilt it, resize it. On round walls the diameter changes. Engravings and bosses ride along if you want. |
| Round or bevel edges | Pick one or more edges, set the size. Outer edges are taken off, inner corners are filled. |
| Lengthen | Set a plane anywhere, at any angle, and pull the two halves apart. The cross-section fills the gap; everything else keeps its size. |
| Cut | Cut along any plane, with alignment pins or sliding dovetails if you like. |
| Smooth | **Brush:** rub over a spot with a finger or the mouse and bumps, facets and, if you like, edges even out; rub again or hold still for more. **Whole model:** Light, Medium or Strong, or the width of the bumps that should go. Round shapes keep their size, the bottom stays flat, paint stays where it was. |
| Measure | Tap once for thickness or diameter, twice for the distance. Corners and edges catch the point. |
| Make it lighter | On heavy models: fewer triangles, with the surface moving 0.01, 0.03 or 0.1 mm at most. |
| Paint | Filaments: color surfaces. Supports: **Add** puts support under what you paint, also with automatic supports off; **Block** keeps automatic support away. Turn the model to see it from below. Seam: draw a line up the wall and the start of every layer goes there, or keep it away from a surface. |
| Text | Tap a surface and type. Tap any text to change it in its own font, also text that came with a model. 195 fonts plus your own; raised, engraved, cut through or flush. See below. |
| Hollow out | The whole model or one piece, with walls of the thickness you choose. Drain holes at the lowest spot or where you tap: number, size, round, hexagonal or square, with plugs that fit. Walls and holes can be changed later, or the part made solid again. |
| Hole, shape or logo | Screw holes M2 to M8 (countersunk, cap head, nut trap, heat-set insert), circles, rectangles, slots, hexagons, or the outline of a picture. Raised, cut in, or inlaid in another filament. |
| ⋯ on the plate panel | Join, cut one object out of another, move as one, split. |

All of these take exact numbers as well as dragging, and all can be undone.

### Search

The magnifying glass at the top, or **/** on a keyboard, finds tools, settings, printers, filaments, shapes, the pieces on the plate and how-tos. Small typing mistakes are fine.

### Text

**Edit.** Tap any text made here, in the Move or the Text tool. A bar opens beside it with everything selected, so the first key replaces the old words. Enter keeps the text, Esc puts the old one back, Shift Enter starts a new line, Backspace on an empty text deletes it. Drag the text to move it. The whole session is one undo step.

**Write over any shape.** Choose **Draw a box**, turn the model the way you want to read the words and drag a box over it. The letters wrap onto every surface in the box, over edges, curves and several pieces, and read straight from where you were looking. Parts of letters over a hole or past the edge are left out.

**Resize or turn a text.** Tap it to open it again. **Size** is a percentage of the size it had when you put it on. Drag the round handle to turn it to any angle; it settles on every 45°. In one row below: the angle as a number, the two **90°** buttons, **Flip** (top to bottom) and **Reverse** (left to right, for stamps and molds).

**Edit text that came with a model.** Tap the letters: the menu shows **Edit text** with the words and the font. Or tap them with the Text tool, or tap them twice. The bar opens with the same words, font, size, place and depth. In files from Bambu Studio, OrcaSlicer and PrusaSlicer the words and the font name are read from the file; everywhere else the letters are compared with all fonts here and with those you added. If tapping does not work, choose **Draw a box**, turn on **Remove old letters first** and drag a box around the words. Pressing Done without a change leaves the model as it was.

**Limits.** It needs a flat surface under the letters. If the font is not in the library you get the closest one and a note; add the original font file for an exact match. Fine, joined-up scripts and unusual lettering may be read with a wrong letter or not at all; then type the words and pick the font.

**Fonts.** Drop TTF, OTF or WOFF files on the page, or the ZIP from a site such as dafont.com, or press **Add font**. They are kept in your browser, under Yours. WOFF2 cannot be read. The built-in fonts are all under open licenses (OFL or Apache), so prints made with them may be sold; for fonts you add, read the license that came with them. The badge compares the font's thinnest stroke at the chosen height with your nozzle. For text that is cut through, the stencil fonts keep their centers; other fonts get small bridges.

**Saving.** Raised and flush text is a part of its own in a 3MF, with its own filament number, so any slicer can color it. In an STL, raised text is melted into the model.

### Hollow parts

Click a model, then **Hollow out**. The outside stays exactly as it was. While the tool is open you can see through hollow parts.

- **No supports inside** keeps automatic supports out, since nobody could remove them. The ceiling of the hollow is then printed as a bridge, which works up to a few centimeters; for wide flat ceilings, a low infill in a solid part is the safer choice.
- Separate hollows each get their own holes. The app says so if one has none, or if a hole you placed leads nowhere.
- After the shape or the paint of a hollow part was changed, its walls can no longer be changed; **Back** still works.

### Settings for one piece

Pick an object or a piece and open **Print settings** in the panel with its name. Infill, pattern, walls, top and bottom layers, automatic supports, ironing and fuzzy skin can differ from the plate. A piece goes before its object, an object before the plate. They are read from and written to 3MF files, as support paint is. Layer height is the same for everything on the plate.

### Send to printer

After slicing, **Send to printer** hands the file to a printer on your network: Creality (K1, K2, Ender-3 V3 and similar), Klipper with Moonraker, or OctoPrint. The address and key stay in this browser.

- It needs Chrome or Edge on a computer or Android, which ask once for access to your local network. Safari, Firefox and every browser on an iPhone or iPad block websites from doing this; there the window offers to share the file instead.
- On Creality printers you start the print on the printer's screen.
- If the printer does not let web pages read its answer, the app says that it could not confirm.
- OctoPrint needs an API key, and **Allow Cross Origin Resource Sharing** turned on in its settings.

### Printing extras

Adaptive layer heights, vase mode, ironing and fuzzy skin are in the Print tab. To pause or to change filament at a height, slice once, move the layer ruler there and press **Stop**.

| Key | Action | Key | Action |
|---|---|---|---|
| M R S F P | Move, rotate, scale, lay flat, paint | ↑ ↓ | Layer up, down (Shift: 10) |
| E B L C H T X | Push/pull, edges, lengthen, cut, hollow, hole or shape, text | Esc | Leave the tool |
| Ctrl D | Clone | ← → | Move back, forward (Shift: 10) |
| A | Arrange the plate | Space | Play the print |
| Del | Delete | Tab | Switch Prepare / Preview |
| Ctrl Z, Ctrl Y | Undo, redo | 0 1 3 7 | Fit, front, right, top view |
| [ ] | Brush size | Ctrl S | Export G-code |

## Print a calibration cube first

The presets are starting points. Before a long job, print the calibration cube, watch the first layer, and compare the start G-code (Printer tab, **All**) with the macros on your machine. The generic Klipper presets expect `START_PRINT` and `END_PRINT` macros in `printer.cfg`.

## Where things are

```
src/engine/     the slicer; no browser code, also runs in Node
  mesh.ts         1  weld vertices, repair winding
  slice.ts        2  cut triangles into closed contours
  heights.ts         how high every layer is: even, by zones, adaptive, drawn by hand
  regions.ts      3  outlines, top/bottom skins, painted areas
  walls.ts        4  perimeters by polygon offset
  medial.ts          variable-width beads for thin walls and gaps
  infill.ts       5  gyroid, grid, honeycomb, cubic, rectilinear, solid fill
  supports.ts     6  overhang detection, grid and tree supports
  adhesion.ts     7  skirt, brim, prime tower
  generate.ts     8  extrusion math, macros, retraction, cooling, G-code text
  seam.ts            seam placement
  travel.ts          travel routes that avoid crossing walls
  motion.ts          Klipper-style look-ahead time estimate
  parse.ts        9  read the finished G-code back for the preview
  pipeline.ts        runs the stages in order
  settings.ts        every setting, and the built-in presets
  solid.ts           join, cut, split and stretch solids (Manifold kernel, own worker)
  smooth.ts          evens out a mesh, whole or under a brush
  clay.ts            the mesh it works on; lays triangles out anew where they cannot bend
src/app/        state and everything that changes the plate
  topology.ts        which triangles touch, which form one flat face
  face.ts            push/pull: how corners move when a face does
  edge.ts            rounding and bevelling
  plane.ts           lengthen and cut
  detail.ts outline.ts   holes, shapes, traced pictures
  text.ts            a typing session, and Smart Replace
  textframe.ts       moving, scaling and re-seating text
  combine.ts basics.ts   join, cut out, simple solids
  orient.ts          best side to print on
  layers.ts          the layer heights one sees and draws
  session.ts         keeps the plate between visits
src/fonts/      fontRegistry.ts: the library, categories, printability badges
src/geometry/   textBuilder.ts: outlines, solids, bevels, bridges; finding and wiping old letters; readText.ts: which words and font they are
src/hooks/      useTextSelection.ts: which text is under the pointer
src/components/ InlineTextEditor.tsx, FontPicker.tsx
src/io/         STL, OBJ, 3MF readers; STL and 3MF writer
src/viewport/   Three.js scene, toolpath renderer, one file per modelling tool
src/ui/         React interface; schema.ts describes every setting once
```

**The preview is the file.** Nothing is drawn from the slicer's internal data. The worker writes the G-code, then parses those same bytes, and every line on screen is one move in the file.

## Extend it

**Presets.** Add an entry to `PRINTERS`, `FILAMENTS` or `PROCESSES` in `src/engine/settings.ts`. In the app, use the ⋯ menu next to a preset to save your own, or to export and import profiles as JSON.

**Macros.** Start, end, tool-change, per-layer, pause and change-by-hand G-code are templates. Edit them in the Printer tab or in `settings.ts`. Placeholders:

| Placeholder | Meaning |
|---|---|
| `{temp}` `{temp_first}` `{bed}` `{bed_first}` `{chamber}` | temperatures of the active filament |
| `{material}` `{tool}` `{prev_tool}` | filament type, slot number |
| `{layer}` `{layers}` `{z}` `{max_z}` | progress and height |
| `{min_x}` `{min_y}` `{max_x}` `{max_y}` | first-layer print area, for adaptive bed meshes |
| `{bed_x}` `{bed_y}` `{bed_z}` `{nozzle}` `{layer_height}` `{travel_f}` | machine and process values |

Arithmetic works: `G1 Z{max_z+10}`. A new placeholder is one line in `vars()` in `generate.ts`.

If a tool-change template contains no `M104`, `M109` or `{temp…}`, ApexSlice adds `M109` with the new filament's temperature. If a multi-filament printer's start G-code does not use `{tool}`, ApexSlice selects the first filament after it.

**Settings.** Add the field to the type and presets in `settings.ts`, then one line in `src/ui/schema.ts`. Search, reset buttons, JSON files and storage pick it up on their own.

**Modelling tools.** A tool is a class with the few methods of `Tool3D` in `src/viewport/facetool.ts` (hover, tap, drag, handles). Register it in the constructor of `stage.ts`, add its name to `Tool` in `store.ts`, and give it a button in `Prepare.tsx` and a panel in `Model.tsx`. Solid operations go through `solid()` in `src/app/model.ts`, which runs the kernel in the background and always returns closed meshes.

**Fonts.** Install its `@fontsource` package, add a line to `scripts/fonts.json` and run `npx tsx scripts/fonts.ts`, then `npx tsx scripts/sheets.ts`. That tests the font, measures its strokes and rewrites the library. `npm test` checks all of them again.

**Text in the scene.** Settings live in `SceneObject.texts` and are also on each text mesh as `userData.textConfig`. `openText()`, `changeText()` and `finishText()` in `src/app/text.ts` are all a new control needs. The viewport calls `pickText()` and `targetIn()` for taps and boxes. The host part keeps its uncut mesh in `bare`, which is why engraved text stays editable. On export, `write3MF()` gets text as an ordinary part with its own slot.

**Extrusion.** `extrusionLength()` in `generate.ts` is the only place filament length is calculated:

```
E = (segmentLength × lineWidth × layerHeight) / (π × (filamentDiameter / 2)²)
```

## Good to know

- Edits work on the triangles of the file, not on a CAD history. Very uneven or damaged meshes (scans, for example) have few flat faces to grab; Lengthen and Cut work on those too.
- Rounded edges meet at corners as a mitre, not as a ball.
- Support gaps are rounded to whole layers.
- A smoothing brush much larger than a thin wall or a small pillar melts it. Use a brush about as large as the bumps.
- The brush refines the mesh under its rim, so it also paints cleanly on large flat triangles. Brush paint imported from a 3MF is reduced to one filament per triangle.
- Settings and the plate are kept in this browser only. Save a project to move them to another device.
- Undo keeps as many steps as fit in 8 million triangles (3 million on phones and tablets).
- Tree supports under very large flat overhangs are slow to slice and to print. Use grid supports there.

## License

Copyright © 2026-2027 ApexSlice. All rights reserved. The site is free to use, also for paid work, and what you make with it is yours. The code may not be copied or reused without permission; see [LICENSE](LICENSE) or write to support@apexslice.com.

## Third-party parts

React, three.js, three-mesh-bvh, zustand, fflate, Tailwind CSS and Vite (MIT); lucide and delaunator (ISC); clipper2-ts, a port of Clipper2 (BSL-1.0); Manifold and the Roboto Slab font (Apache-2.0); the fonts Barlow, IBM Plex Mono, Fredoka, Pacifico and Allerta Stencil (OFL 1.1). The 3DBenchy model is by Creative Tools, released to the public domain under CC0.

## Several threads

Laying walls, finding top and bottom surfaces and drawing sparse infill are shared among the processor's cores (`src/engine/share.ts`, `pool.ts`). `test/share.ts` checks that the G-code is byte for byte the same as with one thread.

## Help and search pages

`app/scripts/pages.mjs` writes the help page, the pages about single jobs, `sitemap.xml` and `robots.txt`; `npm run site` runs it. Their styles and screenshots are in `app/public/pages/`. **Report a problem** (`src/app/report.ts`) fills in an email; nothing is sent by the site itself.
