/**
 * Writes the help page, the pages about single jobs, sitemap.xml and robots.txt into public/. Run: node scripts/pages.mjs
 * (`npm run site` does it too.) Screenshots are in public/pages/. Keep button names here in step with the app.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
const SITE = 'https://apexslice.com';
const logo = '<svg width="26" height="24" viewBox="0 0 26 24" aria-hidden="true"><g stroke-width="3.4" stroke-linecap="round"><path d="M12 3h2M9 9h8" stroke="#22e6ff"/><path d="M6 15h14" stroke="#ff9f2e"/><path d="M3 21h20" stroke="#39ff88"/></g></svg>';
const pic = (n, alt, lazy = true) => `<img src="/pages/${n}.webp" width="1200" height="740" alt="${alt}"${lazy ? ' loading="lazy"' : ''}>`;
const steps = (...l) => `<ol>${l.map((s) => `<li>${s}</li>`).join('')}</ol>`;
const ask = (...l) => `<h2>Questions</h2>${l.map(([q, a]) => `<h3>${q}</h3><p>${a}</p>`).join('')}`;
const PRIVATE = ['Are my files uploaded?', 'No. The model opens and is changed on your own device. There is no account, and nothing to install.'];
const FREE = ['Is it really free?', 'Yes, all of it. There is no paid version, no export limit and no watermark.'];

const PAGES = [
  {
    slug: 'hollow-out-stl', name: 'Hollow out an STL', line: 'Even walls, drain holes and plugs', title: 'Hollow Out an STL Online, Free | ApexSlice', h1: 'Hollow out an STL in your browser',
    about: 'Hollow out an STL or 3MF online for free. Set the wall thickness, add drain holes with plugs and see through the result. No account, and your file stays on your device.',
    lead: 'Turn a solid model into a shell with walls of exactly the thickness you want. Add drain holes, make plugs that fit them, and look through the part to check.',
    img: pic('hollow', 'A 3D printed boat model shown see-through after it was hollowed out with 1.6 mm walls', false),
    body: `<h2>How to do it</h2>${steps('Open ApexSlice and press <b>Import 3D</b>. STL, 3MF, STEP and OBJ files work.', 'Click the model, then <b>Hollow out</b> in the menu on the left.', 'Set the <b>Wall thickness</b>. If the file has several pieces, choose <b>Whole model</b> or <b>One piece</b>.', 'Turn on <b>Drain holes</b> if something has to run out: at the lowest spot, or where you tap. Pick the number, size and shape.', 'Press <b>Hollow it out</b>, then <b>Export STL</b>, or slice it right there.')}
<h2>What wall thickness to use</h2><p>For filament printing, use a multiple of your line width. With a 0.4 mm nozzle, 1.2 mm gives three lines and 2 mm is sturdy for most things. Very thin walls need a model without tiny details, because anything thinner than two walls stays solid.</p>
<h2>Do you need drain holes?</h2><p>For resin, yes: uncured resin has to get out, and two holes let air in. For filament, no. There, hollowing is useful for lamps, containers and light props. To only save plastic, lower the infill instead. That also holds up the roof of the part.</p>
${ask(['Does the outside change?', 'No. Only the inside is taken out.'], ['Can I change the walls later?', 'Yes. Open <b>Hollow out</b> again, change the number and press <b>Update</b>, or make the part solid again.'], ['Will there be supports inside?', 'Not unless you want them. <b>No supports inside</b> is on from the start, since nobody could take them out of a closed shell. Wide flat ceilings then print as bridges, which works for a few centimeters.'], PRIVATE)}`,
  },
  {
    slug: 'add-text-to-stl', name: 'Add text to an STL', line: 'Raised, engraved or flush, on flat and curved surfaces', title: 'Add Text to an STL Online, Free | ApexSlice', h1: 'Add text to an STL',
    about: 'Put a name or a label on any STL or 3MF online for free. Raised, engraved, cut through or flush in another color, with 195 fonts, on flat and curved surfaces.',
    lead: 'Tap a surface and type. The letters can stand out, go in, cut through, or sit flush in a second color, and you can change the words at any time.',
    img: pic('text', 'The word APEX being typed onto the front of a box, with font, size and depth settings beside it', false),
    body: `<h2>How to do it</h2>${steps('Open ApexSlice and press <b>Import 3D</b>, or start from a simple shape under <b>Shapes</b>.', 'Pick the <b>Text</b> tool, the T on the left.', 'Tap the surface and type. Choose the font, <b>Height</b> and <b>Depth</b> in the bar. Drag the round handle to turn the text.', 'Choose <b>Raised</b>, <b>Engraved</b>, <b>Cut through</b> or <b>Flush</b>.', 'Press <b>Done</b>. Drag the text to move it, or tap it again to change it.')}
<h2>On curved or uneven shapes</h2><p>Choose <b>Draw a box</b>, turn the model to the side you want to read from and drag a box over it. The letters follow every surface inside the box, around curves and over edges, and read straight from where you were looking.</p>
<h2>Change text that is already on a model</h2><p>Click the letters on a downloaded model. If ApexSlice can read them, the menu shows <b>Edit text</b> with the words and the closest font. Type the new words and the old letters are replaced. It needs a fairly flat surface under them, and very fancy lettering may not be recognized.</p>
<h2>Letters that print well</h2><p>A note under the text says if the strokes are too thin for your nozzle. With a 0.4 mm nozzle, bold fonts from about 6 mm in height are safe. Thin scripts need to be larger. For text that is cut right through, use a font from the Stencil group, or the middle of an O falls out.</p>
${ask(['Can I use my own font?', 'Yes. Drop a TTF, OTF or WOFF file on the page, or the ZIP from a font site.'], ['Can I make mirrored text for a stamp?', 'Yes. Press <b>Reverse</b> in the bar. <b>Flip</b> turns it over from top to bottom.'], ['Can the text have another color?', 'Yes. Raised and flush text is a part of its own, so it can use another filament. Save as 3MF to keep the colors. An STL holds only the shape.'], PRIVATE, FREE)}`,
  },
  {
    slug: 'edit-stl', name: 'Edit an STL', line: 'Push and pull faces, round edges, resize holes', title: 'Edit STL Files Online, Free | ApexSlice', h1: 'Edit an STL without CAD',
    about: 'Change an STL or 3MF online for free: push and pull faces, make parts longer, resize holes, round edges, add screw holes. No CAD skills, no account, nothing to install.',
    lead: 'Most STL files cannot be changed easily, because only the triangles are left. ApexSlice finds the faces again, so you can grab one and pull.',
    img: pic('pull', 'The top face of a box lit up in blue while it is pulled 11 mm higher', false),
    body: `<h2>What you can change</h2>
<h3>Push or pull a face</h3><p>Pick the tool, point at a face until it lights up, and drag. Or type the exact number. On a round hole the diameter changes.</p>
<h3>Make it longer</h3><p><b>Lengthen</b> sets a plane through the part and pulls the two halves apart. The middle grows; the ends, holes and letters keep their size. Scaling would stretch all of them.</p>
<h3>Round or bevel edges</h3><p>Tap the edges, set the size, done. Outer edges are taken off and inner corners are filled.</p>
<h3>Holes, shapes and logos</h3><p>Screw holes from M2 to M8, countersunk or with a nut trap, slots, hexagons, or the outline of a picture. Cut in, raised, or flush in another filament.</p>
<h3>Smooth rough spots</h3><p>Rub over bumps or flat spots with a finger or the mouse, or even out the whole model. The shape and the size stay.</p>
<h3>Measure first</h3><p>The <b>Measure</b> tool shows thickness and diameter with one tap, and the distance between two places with a second.</p>
<h2>How to start</h2>${steps('Open ApexSlice and press <b>Import 3D</b>.', 'Pick a tool on the left. Its settings open beside it.', 'Drag, or type exact numbers. <b>Back</b> undoes any step.', 'Press <b>Export STL</b>, or slice it and print.')}
<h2>What does not work well</h2><p>3D scans and organic shapes such as figurines have hardly any flat faces to grab. Lengthen, Cut, Text and Hollow out still work on those. Files with large holes in the surface may need a repair first, and ApexSlice tells you when that is the case.</p>
${ask(['Can I edit a 3MF, too?', 'Yes. Its pieces, names, colors and paint are kept, and you can change one piece at a time.'], ['Can I open STEP files?', 'Yes. They are turned into a mesh when they open. See <a href="/step-to-stl/">STEP to STL</a>.'], PRIVATE, FREE)}`,
  },
  {
    slug: 'cut-stl', name: 'Cut an STL in parts', line: 'For small beds, with pins or dovetails', title: 'Cut an STL into Parts Online, Free | ApexSlice', h1: 'Cut a model that is too big for your printer',
    about: 'Cut an STL or 3MF into parts online for free. Put the cut anywhere, at any angle, and join the halves with alignment pins or sliding dovetails.',
    lead: 'Put a cut anywhere, at any angle, and let the two halves fit together again with pins or dovetails.',
    img: pic('cut', 'A box with a blue cutting plane through the middle and the dovetail option chosen', false),
    body: `<h2>How to do it</h2>${steps('Open ApexSlice, press <b>Import 3D</b> and click the model.', 'Pick <b>Cut</b>, the scissors on the left.', 'Choose the direction, then drag the arrow or type the position. <b>Tilt the plane</b> for a slanted cut.', 'Under <b>Join the halves with</b>, choose <b>Nothing</b>, <b>Pins</b> or <b>Dovetail</b>.', 'Press <b>Cut</b>. Both halves land on the plate next to each other. Cut again for more parts.')}
${pic('dovetail', 'The two halves of the box after the cut, one with a dovetail tongue and the other with the matching groove')}
<h2>Pins or dovetail?</h2><p><b>Pins</b> are loose round pegs for holes in both halves. They line the parts up, and glue holds them. Use them when the cut should not show from the outside.</p><p><b>Dovetails</b> slide together and hold in every direction but one, often without glue. Their outline can be seen at the edge of the cut.</p>
<h2>How much play</h2><p><b>Play</b> is the gap between the parts. 0.2 mm suits most filament printers. If the first try is too tight, use 0.3. Every printer is a little different, so print a small test before a long one.</p>
${ask(['Do the halves keep their colors?', 'Yes. Paint and filaments stay as they were.'], ['How do I print the parts one after the other?', 'Put them on separate plates: in the plate panel, open the three dots and choose <b>Move to a new plate</b>.'], PRIVATE)}`,
  },
  {
    slug: 'step-to-stl', name: 'STEP to STL', line: 'Open CAD files and save them for printing', title: 'STEP to STL Converter Online, Free | ApexSlice', h1: 'Turn a STEP file into an STL',
    about: 'Convert STEP or STP files to STL or 3MF online for free. The file is read on your own device, colors and separate bodies are kept in 3MF. IGES works, too.',
    lead: 'Open a STEP, STP or IGES file from any CAD program and save it as STL or 3MF. Or slice it straight away and skip the extra file.',
    img: pic('measure', 'A tube in ApexSlice with the Measure tool showing a diameter of 30 mm and a wall of 4 mm', false),
    body: `<h2>How to do it</h2>${steps('Open ApexSlice and press <b>Import 3D</b>. For IGES, use the arrow beside it and <b>Open another file type</b>.', 'Pick the file. The first one takes longer, because the reader has to load.', 'Check the size with <b>Measure</b> if you like.', 'Press <b>Export STL</b>. For a 3MF with colors and separate bodies, use <b>Save</b>, then <b>Save project (3MF)</b>.')}
<h2>How exact is it?</h2><p>A STEP file describes perfect curves and an STL only has flat triangles, so round surfaces become many small faces. ApexSlice keeps them within 0.03 mm of the curve. A print layer is about 0.2 mm, so you will not see the difference.</p>
<h2>STL or 3MF?</h2><p>An STL holds one shape without units or colors. A 3MF keeps the separate bodies, their names, colors and the right size. If your slicer opens 3MF, and nearly all do, it is the better choice.</p>
${ask(['Does it work the other way, STL to STEP?', 'No. The exact curves are gone once a model is an STL, and no converter can bring them back. You can still <a href="/edit-stl/">change the STL directly</a>.'], ['My assembly opens as one object. Can I split it?', 'Every body stays a piece of its own. Click one to edit, hide or delete only that one.'], ['Are my files uploaded?', 'No. The file is read on your own device, which matters for unpublished parts. There is no account.'], FREE)}`,
  },
  {
    slug: 'online-slicer', name: 'Online slicer', line: 'From a model to G-code in the browser', title: 'Free Online 3D Printing Slicer | ApexSlice', h1: 'A 3D printing slicer that runs in your browser',
    about: 'Slice STL, 3MF and STEP files online for free. Supports, seams, multi-color, calibration tests and G-code for Klipper and Marlin printers. Nothing to install, no account.',
    lead: 'Open a model, slice it and save the G-code. Nothing to install and no account, on a computer, tablet or phone.',
    img: pic('slice', 'A sliced boat in the layer preview, with print time, filament use and a slider through the layers', false),
    body: `<h2>How to do it</h2>${steps('Open ApexSlice. In <b>Settings</b>, under <b>Printer</b>, pick your machine.', 'Press <b>Import 3D</b> and choose your model.', 'Pick a quality under <b>Print</b> and your filament under <b>Filament</b>.', 'Press <b>Slice plate</b> and look through the layers.', 'Press <b>Export G-code</b> and take the file to your printer. In Chrome or Edge on a computer, <b>Send to printer</b> does that over your network.')}
<h2>What it can do</h2><ul><li>Tree and grid supports, automatic or painted where you want them</li><li>Seams you can paint, or soften until they nearly disappear</li><li>Multi-color prints with a prime tower that purges only what two colors need</li><li>Gyroid, grid, honeycomb, cubic and rectilinear infill, with variable-width walls</li><li>Other settings for one piece, or between two heights</li><li>Layer heights that follow the shape, or that you draw yourself</li><li>Brim ears, ironing, fuzzy skin, vase mode</li><li>A temperature tower, flow tiles and a retraction test to tune your printer</li></ul>
<h2>Which printers</h2><p>There are presets for common Creality, Prusa, Elegoo and Anycubic machines, and general ones for other Klipper and Marlin printers. Sizes and limits come from the makers, but not every preset has been tried on a real machine. Stay close for your first print.</p><p>Bambu Lab printers and the newer Prusas need start commands that only their own programs have. You can prepare and preview here, then save the project and open it in Bambu Studio or PrusaSlicer.</p>
<h2>Where the work happens</h2><p>On your device. That keeps your models private. It also means that a big model slices faster on a computer than on a phone. After the first visit the page opens without internet, too.</p>
${ask(FREE, ['Can I keep using my usual slicer as well?', 'Yes. Save the project as 3MF, and OrcaSlicer, Bambu Studio or PrusaSlicer can open it. ApexSlice opens 3MF files from those as well.'], ['Who makes it?', 'One person who was tired of paywalls in 3D programs. Write to <a href="mailto:support@apexslice.com">support@apexslice.com</a>.'])}`,
  },
];

const HOW = [
  ['find', 'Find anything', '<p>Press the magnifying glass at the top and type what you want to do, such as “hole”, “infill” or the name of your printer. Tap a result and it opens.</p>'],
  ['start', 'Import, slice, print', `${steps('Press <b>Import 3D</b> and pick an STL, 3MF or STEP file. You can also drop it on the plate.', 'Open <b>Settings</b> and pick your <b>Printer</b>, <b>Filament</b> and quality.', 'Press <b>Slice plate</b>. Drag the ruler on the right to look through the layers.', 'Press <b>Export G-code</b>, or <b>G-code</b> on a phone.')}<p>Your plate is still there when you come back in the same browser. To keep it elsewhere, use <b>Save project (3MF)</b>.</p>${pic('slice', 'The layer preview after slicing')}`],
  ['move', 'Move, turn and resize', '<p>Click a model, then pick <b>Move</b>, <b>Rotate</b> or <b>Scale</b> on the left. Drag the handles or type numbers. <b>Lay flat</b> puts a face you pick on the bed, and <b>Find the best side</b> chooses one for you.</p><p>In a file with several pieces, click one piece to change only that one. <b>Back</b> and <b>Forward</b> at the top undo and redo.</p>'],
  ['shape', 'Change the shape', `<p><b>Push or pull a face</b>, <b>Round or bevel edges</b> and <b>Lengthen</b> change the model itself. <a href="/edit-stl/">More about editing</a>.</p>${pic('pull', 'A face being pulled up')}`],
  ['text', 'Put text on it', '<p>Pick the <b>Text</b> tool, tap a surface and type. For curved shapes use <b>Draw a box</b>. <a href="/add-text-to-stl/">More about text</a>.</p>'],
  ['smooth', 'Smooth it', '<p>Pick <b>Smooth</b>. With the <b>Brush</b>, rub over a spot with a finger or the mouse; rub again or hold still for more. A larger brush takes off larger bumps, and <b>Keep sharp edges</b> leaves edges alone. <b>Whole model</b> does all of it at once: Light takes off fine ripples, Strong also rounds the flat spots of a low-poly model.</p>'],
  ['hollow', 'Hollow it out', '<p>Click the model, then <b>Hollow out</b>. Set the walls, add drain holes if you need them, and press <b>Hollow it out</b>. <a href="/hollow-out-stl/">More about hollowing</a>.</p>'],
  ['cut', 'Cut it in parts', '<p>Pick <b>Cut</b>, place the plane and choose pins or a dovetail to join the halves. <a href="/cut-stl/">More about cutting</a>.</p>'],
  ['supports', 'Add supports', `<p>Turn on <b>Generate supports</b> in the <b>Print</b> settings, and they go wherever the model leans too far. To choose the spots yourself, pick <b>Paint</b>, then <b>Supports</b>. <b>Add</b> puts support under what you paint, <b>Block</b> keeps it away. Turn the model to see it from below; yellow surfaces lean far enough to need some.</p>${pic('supports', 'Green support paint under an overhang')}`],
  ['color', 'Print in several colors', '<p>Each filament slot has a color under <b>Filament</b>. Click a piece and tap T0 to T3 to give it one. To color part of a surface, pick <b>Paint</b>, then <b>Filaments</b>. <b>Fill</b> colors up to the next edge, and <b>Brush</b> paints freely.</p>'],
  ['seam', 'Hide the seam', '<p>Every layer starts somewhere and leaves a small mark. Pick <b>Paint</b>, then <b>Seam</b>, and draw a line up the wall where nobody looks. On round models, also try <b>Soft seam</b> in the <b>Print</b> settings.</p>'],
  ['lift', 'When corners lift off the bed', '<p>In the <b>Print</b> settings, under <b>Bed adhesion</b>, choose <b>Brim ears</b>. They hold down the corners and come off easily. For small or tall parts, use a full <b>Brim</b>.</p>'],
  ['tune', 'Tune your printer', '<p>Under <b>Shapes</b> there are a temperature tower, flow tiles and a retraction test. Slice and print one. Then click it on the plate and tap the number that looks best, and it becomes your setting. Start with the temperature tower.</p>'],
  ['layers', 'Make layers thinner where it matters', '<p>Pick <b>Layer height</b>, then <b>Adaptive</b>. Slopes and curves get thin layers that hide the steps, and upright walls get thick ones that print fast. Move the slider towards <b>Quality</b> or <b>Speed</b>. To decide yourself, choose <b>Finer</b> or <b>Thicker</b> and rub up and down the model, or pull the curve on the right. Blue is finer than normal, orange thicker. Everything on the plate shares its layers.</p>'],
  ['zones', 'Other settings for a piece or a height', '<p>Click a model. <b>Print settings</b> changes infill, walls and more for just that model or piece. <b>Settings by height</b> does it between two heights, such as solid infill for the bottom 5 mm.</p>'],
  ['plates', 'Work with several plates', '<p>In the plate panel, open the three dots and choose <b>New plate</b>, or move what you picked to another one. Each plate is sliced on its own, and <b>Save project</b> keeps them all.</p>'],
  ['send', 'Send it to the printer', '<p>After slicing, press <b>Send to printer</b>. It works in Chrome or Edge on a computer or an Android phone in the same network, with newer Creality printers, Klipper and OctoPrint. The browser asks once if it may look for devices; press Allow. iPhones do not let websites do this, so there you get the file to share instead.</p>'],
  ['phone', 'Use it like an app', '<p>On an iPhone, open the site in Safari, tap Share, then <b>Add to Home Screen</b>. In Chrome or Edge, the browser menu can install it. It then opens without internet, too.</p>'],
  ['slow', 'If a model is slow', '<p>Click it and use <b>Make it lighter</b>. That takes out triangles that hardly matter. Very large models work better on a computer than on a phone.</p>'],
  ['trouble', 'If something goes wrong', '<p>Press <b>Back</b> first. If that does not help, <a href="/#report">report the problem</a>. The form fills in your browser and settings for you, and you can read everything before it is sent. You can also write to <a href="mailto:support@apexslice.com">support@apexslice.com</a>.</p>'],
];

/** Newest first: version, day, headline, points. Add one for every version that people would notice. */
const NEWS = [
  ['1.16', '2027-01-02', 'Smooth models, and layers that follow the shape', ['A <b>Smooth</b> tool. Rub a spot with a finger or the mouse to even it out, or smooth the whole model at once. It keeps its shape and size.', 'A <b>Layer height</b> tool. <b>Adaptive</b> makes layers thin on slopes and thick on upright walls, with a slider from quality to speed, and the model shows every layer.', 'Draw layer heights yourself: rub up and down the model, or pull the curve beside it.', 'Adaptive layers now weigh the whole surface at a height, so detailed models no longer get thin layers from top to bottom.', 'Two fingers that land on a model move the view, also while the Paint or Smooth tool is open.']],
  ['1.15', '2027-01-02', 'More exact prints', ['Parts come out the size you drew them. Walls used to sit 0.02 mm too far out.', 'Solid layers close up better around round holes and curved walls, and narrow gaps are shared evenly by the lines beside them.', 'The first solid layer on top of infill prints slower, so tops come out smoother.', 'Walls slow down step by step the further they lean out, not all at once.']],
  ['1.14', '2027-01-02', 'Search, and text you turn with a finger', ['A magnifying glass at the top finds every tool, setting, printer, filament and how-to. On a keyboard, press <b>/</b>.', 'An open text has a round handle. Drag it to turn the text to any angle.', 'New <b>Flip</b> and <b>Reverse</b> buttons for text, next to the 90° buttons. Reversed text is right for stamps and molds.', 'This page.']],
  ['1.13', '2027-01-02', 'Help and problem reports', ['A <a href="/help/">help page</a> with short how-tos.', '<b>Report a problem</b> fills in an email with the details that help to find the cause.']],
  ['1.12', '2027-01-02', 'Faster', ['The page starts after about a tenth of the download it needed before.', 'Slicing uses several processor cores.']],
  ['1.11', '2027-01-02', 'Plates, STEP files, measuring and more', ['Several plates in one project.', 'Open STEP and IGES files from CAD programs.', 'A <b>Measure</b> tool for thickness, diameter and distance.', 'Cut a model and join it again with sliding dovetails.', '<b>Make it lighter</b> for heavy models.', 'Other settings between two heights.', '<b>Soft seam</b>, and less waste when colors change.', 'Filaments by brand, and use without internet.']],
  ['1.10', '2027-01-02', 'More printers and calibration tests', ['Presets for common Creality, Bambu Lab, Prusa, Elegoo and Anycubic printers.', 'A temperature tower, flow tiles and a retraction test.', 'Brim ears that hold down corners.', 'Paint where the seam goes.']],
  ['1.9', '2027-01-01', 'Hollow out', ['Turn a model or one piece into a shell, with drain holes and plugs that fit.']],
  ['1.8', '2027-01-01', 'Send, paint supports, settings per piece', ['Send a print to Creality, Klipper and OctoPrint printers on your network.', 'Paint where supports go, and where they must not.', 'Other infill and walls for one piece.']],
];

const plain = (s) => s.replace(/&/g, '&amp;').replace(/"/g, '&quot;');
const more = (not) => `<h2>More you can do</h2><ul class="more">${PAGES.filter((p) => p.slug !== not).map((p) => `<li><a href="/${p.slug}/">${p.name}</a><span>${p.line}</span></li>`).join('')}</ul>`;
const page = ({ slug, title, about, img, html }) => `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${title}</title>
<meta name="description" content="${plain(about)}">
<link rel="canonical" href="${SITE}/${slug}/">
<link rel="icon" type="image/png" href="/favicon.png">
<link rel="apple-touch-icon" href="/apple-touch-icon.png">
<meta name="theme-color" content="#141416">
<meta property="og:type" content="article">
<meta property="og:site_name" content="ApexSlice">
<meta property="og:title" content="${plain(title.replace(' | ApexSlice', ''))}">
<meta property="og:description" content="${plain(about)}">
<meta property="og:url" content="${SITE}/${slug}/">
<meta property="og:image" content="${SITE}/preview.png?v=2">
<meta name="twitter:card" content="summary_large_image">
<link rel="preload" href="/pages/barlow-latin-600-normal.woff2" as="font" type="font/woff2" crossorigin>
<link rel="stylesheet" href="/pages/page.css">
</head>
<body>
<header class="bar"><div><a class="brand" href="/">${logo}ApexSlice</a><a class="quiet" href="/help/">Help</a><a class="go" href="/">Open the app</a></div></header>
<main>
${html}
</main>
<footer><div><a href="/">ApexSlice</a><a href="/help/">Help</a><a href="/whats-new/">What's new</a><a href="/#report">Report a problem</a><a href="mailto:support@apexslice.com">support@apexslice.com</a></div><p>© 2026-2027 ApexSlice. Free to use, also for paid work. What you make with it is yours. <a href="/licenses.txt">Parts made by others</a></p></footer>
</body>
</html>
`;
const put = (slug, html) => { mkdirSync(`public/${slug}`, { recursive: true }); writeFileSync(`public/${slug}/index.html`, html); };
for (const p of PAGES) put(p.slug, page({ ...p, html: `<h1>${p.h1}</h1>\n<p class="lead text">${p.lead}</p>\n<a class="go" href="/">Open ApexSlice, free</a>\n${p.img}\n<div class="text">\n${p.body}\n</div>\n${more(p.slug)}` }));
put('help', page({
  slug: 'help', title: 'How to Use ApexSlice: Short How-Tos', about: 'Short how-tos for ApexSlice: import and slice a model, edit an STL, add text, hollow out, cut, paint supports and colors, tune your printer and send a print.',
  html: `<h1>How to use ApexSlice</h1>\n<p class="lead text">Short answers, one job at a time.</p>\n<ul class="toc">${HOW.map(([id, t]) => `<li><a href="#${id}">${t}</a></li>`).join('')}</ul>\n${HOW.map(([id, t, b]) => { const k = b.indexOf('<img'); return `<section id="${id}"><div class="text"><h2>${t}</h2>${k < 0 ? b : b.slice(0, k)}</div>${k < 0 ? '' : b.slice(k)}</section>`; }).join('\n')}\n${more('')}`,
}));
const date = (d) => new Date(`${d}T12:00:00Z`).toLocaleDateString('en-US', { year: 'numeric', month: 'long', day: 'numeric', timeZone: 'UTC' });
put('whats-new', page({
  slug: 'whats-new', title: "What's New in ApexSlice", about: 'The latest changes to ApexSlice, the free 3D printing slicer and STL editor in your browser, version by version.',
  html: `<h1>What's new</h1>\n<p class="lead text">ApexSlice updates by itself. Here is what changed.</p>\n<div class="text">${NEWS.map(([v, d, t, l]) => `<section id="v${v}"><h2>${t}</h2><p class="note">Version ${v}, <time datetime="${d}">${date(d)}</time></p><ul>${l.map((x) => `<li>${x}</li>`).join('')}</ul></section>`).join('\n')}</div>`,
}));
const day = new Date().toISOString().slice(0, 10);
writeFileSync('public/sitemap.xml', `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${['', 'help/', 'whats-new/', ...PAGES.map((p) => `${p.slug}/`)].map((u) => `<url><loc>${SITE}/${u}</loc><lastmod>${day}</lastmod></url>`).join('\n')}\n</urlset>\n`);
writeFileSync('public/robots.txt', `User-agent: *\nAllow: /\n\nSitemap: ${SITE}/sitemap.xml\n`);
export const LINKS = PAGES.map((p) => [p.slug, p.name]);
console.log(`${PAGES.length + 2} pages written`);
