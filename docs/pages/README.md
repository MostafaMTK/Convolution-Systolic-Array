# Interactive pages

Pages the team used to understand, compare and present the designs. Each one is a plain web page.
Two of them are online, nothing to install: [explorer](https://mostafamtk.github.io/Convolution-Systolic-Array/pages/explorer/) and [base lesson](https://mostafamtk.github.io/Convolution-Systolic-Array/pages/base-lesson/).

| Page | What it shows |
|---|---|
| [`explorer/`](explorer/) ([open it](https://mostafamtk.github.io/Convolution-Systolic-Array/pages/explorer/)) | the five team designs: array view, memory view and the RTL of each block |
| [`discussion/`](discussion/) | both submitted versions, top level first, then every module with a diagram and its code, and 73 likely TA questions with answers |
| [`base-lesson/`](base-lesson/) ([open it](https://mostafamtk.github.io/Convolution-Systolic-Array/pages/base-lesson/)) | lesson on the first (base) design: feeders, RAMs and PE array with a cycle simulation, then what changes in the pipeline and base-optimized designs |
| [`feeders/`](feeders/) | feeders and SRAMs of all five team designs, with cycle models |
| [`compare/`](compare/) | feeders and RAMs of base, pipeline and base-optimized, in three columns |
| [`systolic-array-part1.html`](systolic-array-part1.html) | part 1: the 8 × 8 systolic array, configurable |

## Opening them locally

`explorer/` is a built bundle with JavaScript modules, which browsers do not load from `file://`. Serve the folder:

```bash
python3 -m http.server -d docs/pages 8000     # then open http://localhost:8000/explorer/
```

The other pages open directly from the file (`index.html`).

## Rebuilding the generated files

| Page | Command | Makes |
|---|---|---|
| discussion | `node docs/pages/discussion/build-rtl.js .` (from the repo root; add `show` to print the excerpts) | `rtl.js`, the RTL of both versions; also checks that every code excerpt in `mods.js` still exists |
| base-lesson | `node build-code.js <rtl folder>`, `node build-code2.js <folder with pipeline/ and base-optimized/>` | `code.js`, `code2.js` |
| feeders | `node build-jumps.js` | `jumps.js` |

## Numbers on the pages

The pages were written before the final run. The reference is `docs/design.md`.

- **discussion**: the base numbers are from the 12 ns run (time 0.157 ms, area 1.218 mm², power 39.83 mW, energy
  6.24 µJ, T·A·E −36.1 %). The submitted run is 11.5 ns: 0.152 ms, 1.221 mm², 41.58 mW, 6.32 µJ, −37.0 %. The
  overlapped numbers are from before the image-read fix (effective period 16.07 ns, 1.656 mm², 27.44 mW, 4,915
  flip-flops); the submitted run has 17.37 ns, 1.655 mm², 26.58 mW and 4,923 flip-flops. Its `rtl.js` is rebuilt
  from the submitted RTL, so the code it shows is the submitted code.
- **base-lesson, feeders, compare**: cycle counts and structure, from the designs as they were on 15 to 19 Dec.
