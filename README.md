# PopCorn

> Experimental alpha — the syntax and runtime may change.

Current release: **PopCorn 1**

PopCorn is a small, pipeline-oriented programming language. Values move from
left to right through `>>`, and each statement ends with `.`.

```popcorn
[1, 2, 3] >> Map:
    @ * 2.
>> doubled.

doubled >> Display.
```

The current interpreter is implemented in Python. PopCorn is a language
experiment, not a production runtime or security sandbox.

## Install

PopCorn requires Python 3.10 or newer.

```bash
python -m pip install .
popcorn --version
```

For development:

```bash
python -m pip install -e ".[dev]"
python -m pytest
```

## Run

```bash
popcorn program.pop
```

Start the REPL by running `popcorn` without a file. Use `:quit` to exit.

Coming from Python or JavaScript? When you write `x = 5`, `if`, `def`, `&&`,
`print(...)` or `True`, the error is followed by a `ヒント:` line that shows
the PopCorn way (`5 >> x.`), and unknown names get a "did you mean" suggestion.
`"hi" >> print.` prints a warning, because it names the value `print` instead
of displaying it. The VS Code extension shows the same hints as diagnostics.

From a source checkout, `python popcorn.py program.pop` is also supported.

## Test

A test is a function whose name starts with `Test`. Check results with
`Expect`, `Assert` and `ExpectError`, then run `popcorn test`:

```popcorn
(a, b) >> pop AddTwo:
    a + b.

pop TestAddTwo:
    (1, 2) >> AddTwo >> Expect(3).
    0 >> ExpectError(10 / @, "RuntimeError").
```

```bash
popcorn test                   # every *_test.pop under the current folder
popcorn test examples          # a folder
popcorn test calc_test.pop     # one file
```

Failures are reported in Japanese with the expected and actual values and a
hint. In the Playground, the Run button runs the tests after the program.
See chapter 17 of the specification.

## Playground

The browser Playground runs the same Python lexer, parser, evaluator, and
built-ins as the command-line interpreter through Pyodide. Its examples and
function reference are loaded from the current
`popcorn_specification.md`, rather than maintained as a separate language copy.
The **ロボット君** tab provides eight interactive Japanese lessons. Exercises
are evaluated by the real interpreter, with conversational feedback, hints,
answers, error guidance, and progress saved in the browser.

The example gallery uses consistent Japanese category names and includes
FizzBuzz, a fortune teller, number guessing, rock-paper-scissors, a dice game,
a quiz, a countdown, and smaller pipeline exercises.

The site has two pages:

- `/` is the introduction site (`index.html` and `lp/`). Every demo on it uses
  output checked against the real interpreter. The examples and the optional
  background music credit live in `lp/data.js`. The images in `lp/img/` are
  small pixel-art versions, drawn large with `image-rendering: pixelated`, and
  the page has no shadows and no 3D for now. Every visit starts
  by asking whether to play sound (only the volume is remembered). The symbol
  background of the last blue band is `lp/field.js`. The nostalgic homepage
  look on top (moving desktop, window bars, news ticker, stickers, 88x31
  badges, cursor sparkles) is `lp/homepage.css` and `lp/homepage.js`; it only
  decorates and stops when the visitor prefers reduced motion.
  Sound files are in `lp/audio/`: the theme song `theme.mp3` (Itya's own
  work, trimmed at a bar line; it plays from `loopStart` seconds on repeat with
  a gapless Web Audio loop) and a sprite of 12 single pops (0.25 s each) cut
  from "Pop-Corn: Corn bursting" on BigSoundBank (CC0). No credit line is shown
  on the page: the fonts' terms (see `lp/fonts/README.md`) do not require one.
- `/en/` is the English introduction site. `en/index.html` is built from
  `index.html` by `python tools/build_en_page.py`; run it after editing the
  Japanese page. Its words for the demos live in `lp/data.en.js`.
- `/playground/` is the Playground (`playground/index.html`).
- `/puzzle/` is the scan puzzle for the open campus booth. Visitors line up
  printed cards (a yellow value card, blue tool cards such as `>> Sort`, and
  the pink `>> Display.` card), scan them left to right with the camera, and
  the program runs on the real interpreter through the Playground worker. The
  answer is checked against the goal's output, so any order of cards that
  prints it counts. `/puzzle/cards.html` prints the cards (A4, nine per page,
  each with a QR code holding only `POPCORN-PUZZLE:` and the card's id). Cards
  and goals live in `puzzle/puzzle-data.json`, and `tests/test_puzzle.py` runs
  every goal's answer through the interpreter. The camera needs HTTPS or
  `localhost`; without a camera, the on-screen cards work too. `puzzle/vendor/`
  holds jsQR and qrcode-generator unchanged (see its README).
- `/read/` is the phone reader for the same blocks. It reads one block at a
  time from the frame in the middle of the screen (the rest is dimmed), plays
  a sound, vibrates where the phone supports it and runs a light around the
  frame for each block, then runs the program once both ends are read. On the
  printed pieces the QR code is on the back sticker (`puzzle/stickers/back/`),
  so visitors flip each piece to scan it, starting from either end: value
  first reads left to right, the end block first reads right to left. It uses
  `puzzle/puzzle-data.json` and the Playground worker.

Start it locally from the repository root:

```bash
python -m http.server 8000
```

Then open `http://localhost:8000/` for the introduction site and
`http://localhost:8000/playground/` for the Playground. Opening the HTML files
directly is not supported because browsers block the source requests used by
the runtime.

For the AI tutor, deploy the Playground with Vercel and set `GEMINI_API_KEY` in
the Vercel project environment variables. The browser calls `/api/gemini`; the
API key stays on the server.

Local AI tutor testing is also available with the bundled Playground server:

```bash
GEMINI_API_KEY=your-key python popcorn_playground_server.py
```

On Windows PowerShell:

```powershell
$env:GEMINI_API_KEY = "your-key"
python popcorn_playground_server.py
```

Then open `http://127.0.0.1:8765/playground/`. The browser calls `/api/gemini`; the API key
stays on the server. If `/api/gemini` is not available, the Playground can still
ask for a personal browser key and save it locally.

For Vercel, import this GitHub repository, keep the default static deployment
settings, and add this environment variable:

```text
GEMINI_API_KEY=your-key
```

`api/gemini.js` is the Vercel Function used by ロボット君 to generate practice
problems and advice.

GitHub Pages is rebuilt automatically after relevant files are pushed to
`main` or `master`. The deployment packages every current `popcorn_lang`
Python module, so newly added interpreter modules are included without editing
the Playground loader.

## Language status

The language is documented in
[popcorn_specification.md](popcorn_specification.md).

The repository also contains the optional Japanese VS Code extension in
`vscode-popcorn`.

## Safety

PopCorn code can access the file system and network through built-ins such as
`ReadFile`, `WriteFile`, `Fetch`, `PostFetch`, and `HttpRequest`. Only run programs you trust. See
[SECURITY.md](SECURITY.md).

## License

MIT
