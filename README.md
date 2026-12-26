# Dhun

A music studio that runs in the browser, and as a small app for Windows and Mac. No server and no account.

Record voice, instruments and MIDI keyboards, build beats, jam with loops, load plugins and SoundFonts, mix, master, and export WAV, MP3 or stems.

## Put it on GitHub Pages

1. Create a repository, for example `dhun`.
2. Upload **the contents** of this folder so that `index.html` is at the top level. GitHub takes up to 100 files at a time in the browser, so do it in two rounds: first *Add file > Upload files* and drag in everything **except** the `sounds` folder, then again with the `sounds` folder (84 files, 105 MB). If your computer hides `.nojekyll`, create an empty file with that name on GitHub.
3. *Settings > Pages*, *Deploy from a branch*, `main`, `/ (root)`, save.
4. After a minute Dhun is at `https://YOUR-NAME.github.io/dhun/`.

Updating: delete the old files in the repository first, then upload these. Older projects open normally and keep their instruments.

To try it on your own computer, run a local web server in this folder (with Python: `python -m http.server 8000` or `python3 -m http.server 8000`) and open http://localhost:8000. Double-clicking `index.html` does not work, because browsers block audio modules on `file://`.

## Windows app

`Dhun.exe` is one file of about 112 MB, with all sounds inside, for Windows 10 and 11, 32-bit or 64-bit. Double-click it. It needs no installation, no admin rights and no internet.

- It opens Dhun in its own window using Microsoft Edge, which is part of Windows (or Chrome or Brave if Edge is missing).
- Projects, recordings and exports are saved as ordinary files in `Documents\Dhun`. Deleted projects go to `Documents\Dhun\Trash`.
- If the window crashes or freezes, the program reopens it and your work is still there.
- Windows may show "Windows protected your PC" because the file is not signed with a paid certificate. Choose *More info*, then *Run anyway*.
- A log is kept in `%LOCALAPPDATA%\Dhun\dhun.log`.

## Mac app

`Dhun.app` (in `Dhun-Mac.zip`) is built for both Apple silicon and Intel Macs, macOS 11 Big Sur or later.

1. Double-click the zip if it has not unpacked itself, and drag **Dhun** into *Applications*.
2. Install Google Chrome or Microsoft Edge if you have neither. Dhun uses it for its own window and for MIDI keyboards.
3. Open Dhun. The first time, macOS blocks it because it is not notarised by Apple. Close the message without moving Dhun to the Bin.
4. Open *System Settings > Privacy & Security*, scroll down to the message about Dhun, choose *Open Anyway*, and confirm with your password. This is needed once.
5. When you first record, allow the microphone for Chrome or Edge.

- Without Chrome, Edge, Brave, Vivaldi or Chromium, Dhun opens in your default browser. Safari has no MIDI keyboard support.
- Projects, recordings and exports are saved in the `Dhun` folder inside your *Music* folder. Deleted projects go to `Trash` inside it.
- If the window crashes or freezes, the program reopens it and your work is still there.
- While Dhun is open, the Dock shows the browser's icon, because the browser draws the window.
- A log is kept in `~/Library/Application Support/Dhun/dhun.log`.

Removing the first-time warning needs a paid Apple Developer membership, used to sign and notarise the app.

The source of both apps is in `desktop/`. `desktop/build.sh` rebuilds them with Go on Linux or a Mac.

## Recorded instruments

55 instruments recorded from real players, with 92 playing styles: concert grand, upright and electric piano, organs, guitars, basses, solo and section strings with pizzicato, spiccato and tremolo, harp, brass, woodwinds, saxophones, harmonica, mallets, sitar, shehnai, tabla, kalimba, steel drum, a live drum kit and more.

- They respond to touch: louder playing uses recordings of louder playing. Repeated notes alternate between takes. Touching notes on bowed and blown instruments join without a new attack.
- They sound the same in every browser, because Dhun brings its own decoder.
- On a website each instrument downloads when first used (0.1 to 13 MB) and then works offline. *Library > Save all sounds for offline use* fetches everything. The Windows and Mac apps include all sounds.
- Devices with little memory use one channel and fewer takes.
- Harmonium, bansuri, madal and tungna have no recorded version, because no openly licensed recordings were found. The versions under *Made by Dhun* are synthesised.

Recordings and licences: *Library > Sound credits* and `THIRD_PARTY.md`.

## Playing without an instrument

Open **Play** (press K, or *Play* on a phone). The layout follows the instrument, and you can change it.

| Layout | For | With fingers | With computer keys |
|---|---|---|---|
| Keys | pianos, organs, mallets | touch lower for louder, slide to glide | Z to M and Q to P, black keys in the rows above |
| In key | violin, flute, brass, sitar, shehnai | only notes of the song's key; wiggle for vibrato | three rows, three octaves |
| Strum | guitars | swipe across the strings or tap a chord name | A to K down, Q to I up |
| Strings | guitars, basses, violin family, sitar | slide along a string, push to bend | rows of keys are strings |
| Pads | drums, tabla, percussion | the middle of a pad is louder | 1234, QWER, ASDF, ZXCV |
| Chords | keyboards, strings | one finger, whole chord | same block of keys |

Arrow keys: left and right change octave or hand position, down holds notes, up adds vibrato. Shift plays louder. *Repeat* rolls a held pad or key in time with the song. Record works as with a MIDI keyboard, and *More > Capture* turns what you just played into a region. Computer keys go by position, so they work with every keyboard language. Cheap keyboards may drop notes when three or more keys are held.

## What it can do

| Idea | Where it comes from | In Dhun |
|---|---|---|
| Launch loops in time, record the performance | Ableton Live, Logic | Session view (Tab) |
| Step sequencer, swing, linked patterns | FL Studio, Logic | Beat maker; region menu > Duplicate as linked pattern |
| Chance per step | Ableton Live | Beat maker > Chance |
| Auto drummer with style, busy, loud, fills | Logic | Beat maker > Auto drummer |
| Chord stamp, ghost notes, note tools | FL Studio | Piano roll |
| Chord track, chord pads, suggestions | Cubase | Chords lane; Play panel, Chords |
| Song sections that can be repeated or removed | Cubase, Logic | Sections lane |
| Arpeggiator, chord trigger, scale lock, note echo | Ableton Live, Logic | Devices > MIDI FX |
| Fit audio to tempo, stretch, transpose, find tempo | Ableton Live, Logic | Right-click an audio region |
| Takes and comping | Logic, Cubase | Loop on, record; right-click the region |
| Freeze a track | all four | Track menu |
| Capture what you just played | Ableton Live, Cubase, Logic | Capture button, or G |
| Automate any knob, or record its movement | all four | Right-click a knob; the curve button in the toolbar |
| Side-chain compression, pitch correction, guitar amp | all four | Effects |
| Auto master with loudness target | Logic | Mixer > Auto master |

Not included: notation, surround sound, video, tempo changes inside a song, note-by-note audio pitch editing, note slides, and running native VST plugins.

## Keyboard, microphone, instruments

Open **Connect** (the USB icon). It checks your MIDI keyboard, shows the microphone or interface level, and has a tuner. Any knob in Dhun can follow a knob on your MIDI device: right-click it (or hold it on a touch screen) and choose *Learn MIDI control*.

## Slow computers

Eco mode turns itself on when the hardware looks weak: fewer notes at once, shorter reverbs, simpler drawing. Change it in Settings. If playback still stutters, freeze tracks from their menu and set *Audio delay* to *Safest*.

## Where projects are saved

| | Storage |
|---|---|
| Windows app | `Documents\Dhun`, automatically |
| Mac app | `Music/Dhun`, automatically |
| Chrome, Edge and similar on computers | A real **Dhun folder** once you choose a place. The browser may ask you to reconnect after a restart. |
| Firefox, Safari, phones without folder access | Browser storage, automatically. Use *File > Save a copy* for a `.dhun` file. |

Clearing site data deletes browser storage. Keep copies of work that matters.

## What you can upload

| File | What happens |
|---|---|
| `.zip` with a Web Audio Module (WAM 2) | Runs as a real plugin with its own window. |
| `.js` Dhun plugin or AudioWorklet processor | Runs as an effect or instrument. See `examples/`. |
| `.sf2`, `.sf3` | SoundFont with preset browser. SF3 needs Ogg Vorbis support in the browser; SF2 always works. |
| `.sfz` with its samples, as a zip or folder | Playable instrument. |
| WAV, MP3 and other audio | Timeline region, session clip, keyboard instrument or drum kit. |
| `.mid` | Tracks with matching instruments. |
| `.dll`, `.vst3`, `.component`, `.clap` | Opens the VST capture guide. |

VST, AU and CLAP files are native programs and no web page can run them, including the windows of the Windows and Mac apps. Dhun captures the *sound* of a VST instrument instead: it saves a MIDI file, you play that through the plugin in any desktop host and export a WAV, and Dhun turns the WAV into a playable instrument. Check that the plugin's licence allows sampling.

Plugins are programs. Load only those you trust.

## Browsers

Tested back to Chrome 90 (2021) and Firefox 97 (2022). Edge matches Chrome, and Safari should work from 14.1 (2021). MIDI keyboards need Chrome, Edge, desktop Firefox 108 or later, or the Windows app (on a Mac, the app with Chrome or Edge); Safari and all iPhone and iPad browsers have no MIDI support.

## Tested

Automated runs on Linux in current Chromium, Firefox and WebKit (the engine behind Safari), and shorter runs in Chrome 90, 93, 101 and Firefox 97: playback timing, session launching, recording and takes with a simulated microphone, simulated MIDI, every effect, automation, freeze, stretch, mastering loudness, plugins, SoundFonts, saving and export. All 92 playing styles were rendered in the three engines: same level within 1 dB, tuning and loops measured. Nobody has judged them by ear yet. A 5-minute song with 24 tracks and 16,640 notes, mostly recorded instruments, played with no late notes on a processor slowed 4 times.

The desktop apps' program logic (saving, security, crash recovery, reopening, closing) was tested in Linux builds, the Mac route with a stand-in for the Mac `open` command. **`Dhun.exe` has not been run on Windows and `Dhun.app` has not been run on a Mac yet.**

Also not tested: real phones, Safari itself, real MIDI keyboards and audio interfaces. Please check:

- [ ] `Dhun.exe` opens, plays the demo, and files appear in `Documents\Dhun`
- [ ] `Dhun.app` opens after *Open Anyway*, plays the demo, records, files appear in `Music/Dhun`, and closing the window also ends the extra browser copy in the Dock
- [ ] MIDI keyboard: Connect, play, record, sustain, unplug and replug
- [ ] Microphone or guitar: record over the metronome and check it lines up. If it is late: Settings > Recording delay > Measure
- [ ] iPhone and Android: play, record, export

## For developers

Edit the source in `js/`, then run `./build.sh` (needs Node) to rebuild `js/dhun.js`, the single file the page loads. If you add files that the page loads, list them in `sw.js`.

`js/model.js` project data and undo · `js/graph.js` audio graph for playback and export · `js/engine.js` transport, session, recording · `js/midifx.js`, `js/drummer.js`, `js/theory.js` notes · `js/instruments.js`, `js/effects.js`, `js/dsp.js` sounds · `js/real.js`, `js/sounds.js`, `sounds/` recorded instruments · `js/params.js` knob addresses for automation and MIDI learn · `js/plugins.js`, `js/importer.js` plugins and uploads · `js/folder.js` files · `js/ui/` interface.

Dhun's own code is under the MIT licence; see `THIRD_PARTY.md` for the rest. FL Studio, Ableton Live, Cubase and Logic Pro belong to their owners. Dhun is independent and contains none of their code or sounds.
