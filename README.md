# fishtop

**htop, but your processes are fish.** RAM is size, CPU is speed, and Chrome is a whale.

![A pixel-art aquarium in a terminal. Chrome is a whale, webpack is a shark, and cargo floats belly up after exiting.](docs/demo.gif)

```sh
npx github:afortunadofu-bot/fishtop
```

No dependencies, no config. Just want to look? `npx github:afortunadofu-bot/fishtop --demo` swims with made-up processes, so it is safe for screenshots.

[繁體中文](README.zh-TW.md)

## Reading the tank

| You see | It means |
| --- | --- |
| A bigger fish | More memory. Past 2 GB it is a whale. |
| A faster fish | More CPU |
| A shark | Something is using 80% of a core or more |
| A skeleton | A zombie process |
| A splash | A process just started |
| Belly up | A process just exited |
| The water level | How much of your RAM is in use |
| Lots of bubbles | High total CPU |

Processes with the same name swim as one fish. Press Enter on it to dive in and see all 41 Chromes.

## Keys

| Key | |
| --- | --- |
| Click, Tab, arrows | Select a fish |
| Enter / Esc | Dive into a school / come back up |
| k | Kill the selected process (asks first) |
| g | Every process on its own, or grouped by app |
| l / p / q | Labels / pause / quit |

`k` only ever targets one process, never a whole school. It refuses system processes, itself, and the shell you started it from. On Windows, which has no polite way to ask, killing is immediate and unsaved work in that process is lost.

## Options

```
--demo          made-up processes
--once          print today's catch as a table and exit
--json          same, as JSON
--fps <n>       1 to 60, default 12
--interval <s>  seconds between samples, default 2
--no-labels     start with names hidden
```

## Good to know

- An app's memory is the sum of its processes. Memory they share is counted more than once, as in most process monitors.
- The tank only holds what fits. A bigger window shows more fish.
- It costs something to watch: about 7% of one core on a Windows desktop, in a 120×35 window. Half of that is the drawing, and `--fps 6` makes it cheaper.
- Linux reads `/proc`, macOS uses `ps`, Windows uses CIM through PowerShell. Developed on Windows 11. Linux and macOS are newer, so please open an issue if a fish looks wrong.
- It needs Node 20+ and a terminal with 256 colours. True colour looks better.

## License

MIT
