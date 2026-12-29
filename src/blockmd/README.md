# The note editor

The editor and the save layer of [BlockMD](https://github.com/RuiquanQiao/BlockMD), copied at commit
`32efd90` (MIT, see `LICENSE`) and fitted to a note in this app.

- `kernel/` reads and writes Markdown: blocks nobody edited keep their exact text.
  Changed: new lists are written with `-` and without blank lines between items, unless the note's
  own lists are otherwise.
- `session.js` turns the editor's state into that text. Only its import paths differ.
- `editor/` is the editor. Changed here: words and tooltips come from `text.js` (zh/en), icons from
  `icons.js`, positions from `place.js`; a link opens on a click; pasted lines become blocks; callouts
  are quotes that start with an emoji; find works only inside the note; previews are for video and
  audio only, and there are no local files. `notes.js` is new.
- `blockmd.css` is BlockMD's stylesheet on this app's colours, fonts and type scale.

`src/components/NotesEditor.tsx` is the only user. Notes written before this editor are brought to
standard Markdown on open by `src/lib/noteMarkdown.ts`.
