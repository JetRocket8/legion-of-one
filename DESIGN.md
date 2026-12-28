# Legion of One: Design

The visual and interaction spec for the web view in `legion/web/`. Read it before changing anything there.

**The idea.** A night museum. In a dark, felt-green room stands a lit diorama: a sand table where
small soldiers do the work of an AI squad. Smoked glass floats over the case, brass picks out what
matters, and moments worth keeping turn into frosted cards that remember which soldier they are about.

**Two modes.** The board is *Experience*: the scene leads, the interface recedes. Drawers, the
dossier and the sheets are *Operate*: precise, scannable, quiet.

## 1. Principles

1. **Every motion comes from a real event.** Figures move because the mission did something. Idle
   soldiers stand still; nothing animates to look busy. Ambient motion (water, flags, a radar) is
   the room breathing, not the squad.
2. **One card is about one soldier.** A moment card, the soldier it names, the ring under that
   soldier and the tether between them always agree.
3. **Let the layout explain.** No eyebrows, helper captions or decorative labels. A word appears only
   where a number or an icon would otherwise be ambiguous, in sentence case.
4. **English chrome.** Other languages appear only inside mission content (the task, model output).
5. **Original only.** Procedural geometry, authored SVG, our own shaders. No borrowed characters,
   logos, screenshots, game assets or brand look. No religious, occult or political symbols: no
   pentagrams, hexagrams, crosses, radial "sun ray" flags. Marks are rings, ticks and chevrons.
6. **Honest numbers.** A value that was not measured shows as "–", never as a guess.

## 2. Colour

Tokens live in `tokens.css` (roles, shared) and at the top of `hud.css` (the room). No literal colour
appears outside those blocks, except inside the 3D materials in `table3d.js` (§5).

| Token | Value | Use |
|---|---|---|
| `--env` / `--env-lift` / `--env-deep` | `#27302a` / `#3a443b` / `#141916` | The room: a radial felt-green vignette |
| `--glass-fill` | `rgba(16,20,18,.46)` | Smoked glass under a 24 px blur |
| `--glass-edge` / `--glass-edge-hi` | white 11% / 24% | Glass rim and top highlight |
| `--fg` / `--fg-2` / `--fg-3` | `#f3f1ea`, 66%, 42% | Text on glass |
| `--brass` / `--brass-hi` / `--brass-deep` | `#e7bb63` / `#fff0c4` / `#9c7128` | The one accent: primary action, progress, focus, the tether |
| `--sheet-hi` / `--sheet-lo` | white 95% / `#f1efe9` 88% | Frosted sheets: cards and the dossier |
| `--sheet-ink` / `--sheet-muted` | `#1d211f` / `#5b605c` | Text on sheets |
| `--sheet-heat` | `#b0412d` | Bad news on a sheet ("Sent back", "Failed") |
| `--live` | `#e2735a` | The live dot |
| `--good` / `--bad` | `#8fc27e` / `#e98a73` | Criteria met / not met |

**Roles.** Used on helmet bands, armbands, card edges, timeline ticks and the radar. No violet or
lavender anywhere.

| Role | Token | Value |
|---|---|---|
| Strategist | `--role-strategist` | `#e8a55a` |
| Auditor | `--role-auditor` | `#c64545` |
| Scout | `--role-scout` | `#4fa89a` |
| Analyst | `--role-analyst` | `#8a9a3c` |
| Writer | `--role-writer` | `#4a6fa5` |
| Engineer | `--role-engineer` | `#d9803a` |
| Any other role | `--role-other` | `#7b8794` |

## 3. Type

Two self-hosted variable faces (SIL OFL, licences in `legion/web/fonts/licenses/`). Nothing else.

| Role | Face | Where |
|---|---|---|
| Display | **Newsreader** | Wordmark, drawer titles, card words, dossier name and numbers |
| Body and UI | **Hanken Grotesk** | Everything else, including model ids |

Display text is weight 400, never bold. Numbers in data use tabular figures. CJK falls back to the
system faces listed in the tokens.

## 4. The room and the HUD

```
┌──────────────────────────────────────────────────────────────┐
│ Legion of One │ task …                          [Fit 1× 4× 16×]│
│ ┌──┐                                                  ┌──────┐ │
│ │L │  ┌────────drawer───────┐                         │cards │ │
│ │≡ │  │                     │        the board        │ ...  │ │
│ │▱ │  └─────────────────────┘                         └──────┘ │
│ │+ │                                                           │
│ └──┘ ┌─[▶][↺] 03:52 ● now line ............ 7 calls  2/3 ─┐ │
│      │  ·  ·• ·   •    ·   •         ·        •              │ │
│      └────────────────────────────────────────────────────────┘ │
└──────────────────────────────────────────────────────────────┘
```

- **Tilt-shift.** A blur band on the top and bottom of the screen turns the board into a miniature;
  the HUD sits on the blurred bands.
- **Rail** (left, glass pill). *L* opens Missions (demos, live missions, recorded logs). Then
  Timeline, Plan, Result, Squad. The Result lens gets a
  brass dot when a live mission finishes while another drawer is open.
- **Drawer.** One at a time, beside the rail, glass, scrolls on its own.
- **Timeline bar** (bottom). Play/pause, restart, the current line, then call and criteria counts and the
  mission clock in real mission time. The line leads; the numbers stay quieter. The track shows a tick per event in the actor's role
  colour; key moments are dots. Hover for the line, click or drag to seek, arrow keys step between
  moments. In a live mission the track fills and breathes and seeking is off.
- **Speed** (top right). *Fit* plays any mission in about a minute; 1×, 4×, 16× run the replay
  clock. Replays shorten silences longer than 20 s, so the board never stands idle for minutes; the
  clock still shows true time.
- **Card ribbon** (right). A key moment (question, knock-out, delivery, audit verdict, finish)
  rises out of its soldier as a frosted card, shows itself for two seconds, then joins a gently
  swaying ribbon. Ten cards at most. Hover spreads the ribbon.
- **The card–soldier link.** Hovering, focusing or pinning a card draws a dotted brass tether from
  the card to its soldier, puts a light ring under the soldier and a glass name tag above it.
  Clicking a card pins it and moves the camera to that soldier. Clicking a soldier pins its latest
  card; clicking it again opens its dossier.
- **Dossier.** A frosted sheet on the right with the soldier's portrait, role, model and provider,
  a six-axis radar (speed, reliability, research, reasoning, writing, thrift) measured from this
  mission's events, a power number, live counts and what the soldier is doing now. Unmeasured axes
  are faint; under three samples the shape is dashed.
- **Question card.** In a live mission started with "the squad may ask me", the strategist's
  question appears as a glass card at the top with the options, a free answer when allowed, and the
  countdown to the default.
- **Sheets.** New mission (opened from the Missions drawer, not shown inside another app) and Access token are modal glass dialogs. Without a server the New
  mission sheet says how to run one instead.
- **Phones.** The rail becomes a top bar, the drawer fills the space between bars, the ribbon
  becomes a short stack above the timeline, and the board rotates to portrait.
- **Tall, thin panels.** The ground stretches to the free height, up to a limit: terrain, water, roads and
  the frame's rails draw out, while figures, trees, vehicles and buildings keep their shape and only move
  apart. Around each post distances stay true, so soldiers still stand at their desks. Never stretch the
  picture itself.
- **Turning.** Crossing from wide to tall is one timed quarter turn, with the whole board kept in view on
  every frame. A resize never shows an empty canvas.
- **Turning by hand.** Drag turns the board all the way round and tilts it, like a model on a stand; it
  coasts a little when let go. Right drag or Shift moves it, the wheel zooms. A small button, or a double
  click beside the figures, brings the front back. Seen into the sun, the water's glint is held down.
- **Slim bars.** The rail and the timeline take as little room as they can; the board gets the rest. In narrow
  panels both bars have the same width. The current line is small, shows up to three lines and opens in
  full under the pointer.

## 5. The board: three theatres

One board, three kinds of ground, so the squad's work reads at a glance.

- **The massif** (back left). A noise-built mountain range with ridged rock, scree and a snow line,
  rising inside the board, never a wall at its edge. Mountain posts sit on ledges cut into its
  flanks and are reached by switchback trails. Scouts and engineers work here.
- **The plain** (middle). Meadow, forest clumps and packed-earth roads. HQ (strategist), the depot
  with its field report board, writers and any other role.
- **The sea** (front and right). A shader sea with swell, glints, fresnel tint and shore foam. A
  river runs from the mountains through a plank bridge to an estuary where its water and colour
  merge into the sea. Analysts serve aboard a warship (radar spins while they work); a patrol boat
  circles it; the harbour holds the delivery post, a crane and a transport that sails out when the
  mission is delivered. A lighthouse islet and a buoy mark the coast.
- **Layout by job.** `layoutPosts` places each worker role by what it does: ledges for scouts and
  engineers, the ship for analysts, the plain for the rest. Unknown roles fall back to free land
  slots. Strategist HQ, the audit checkpoint, the depot and the delivery harbour are fixed.
- **Light.** One warm key light with soft shadows and a cool fill, like a museum case at night.

## 6. The squad

- **Figures.** Plastic soldiers on round bases. Role colour on the helmet band and armband only.
  Each theatre has its own kit: snow smocks, skis and an ice axe on the mountain, navy blue and a
  sailor collar at sea, field uniform on the plain. Workers carry tools of their trade (binoculars,
  clipboards, a pointer, a wrench, a stamp).
- **Poses.** *stand*, *walk*, *dash* (assigned), *work*, *look* (scout), *point* (planning),
  *raise* (question), *knocked* (failed call), *fist* (subtask done), *slam* (audit verdict),
  *salute* (mission over).
- **Couriers.** Work travels between posts as a courier carrying a role-coloured pennant: a rider on
  the roads and up the switchbacks, then a launch from the pier to the ship when the destination is
  at sea. Legs chain; the boat throws a foam wake, the horse kicks up snow above the snow line.
- **Portraits.** Cards and the dossier use a toon-shaded render of the soldier in the pose of the
  moment, printed in ink and screentone.

## 7. Events and what the board does

| Event | On the board | In the HUD |
|---|---|---|
| `mission.started` | Roster takes its posts | Task in the header |
| `plan.started` / `plan.ready` | Strategist points at the map; pins in role colours | Plan drawer fills |
| `question.asked` / `answered` | Strategist raises a hand | Card; live question card |
| `subtask.assigned` | Courier from HQ; the worker dashes to a work slot | Plan row "working" |
| `subtask.tool_call` | The worker works (scouts look through binoculars) | Now line |
| `call.failed` | The worker is knocked down, then walks back to the bench | Card "Knocked out" |
| `subtask.retry` | The next member takes the slot | Plan row model changes |
| `subtask.done` | Fist up; courier carries the work to HQ, the pile grows | Card "Delivered" |
| `integrate.*` / `revise.*` | Strategist writes; courier to the checkpoint | |
| `audit.started` / `verdict` | Auditor stamps; the boom opens on a pass, a courier goes back if sent back | Card; criteria update |
| `mission.finished` | Courier to the harbour, flag up, transport sails, everyone salutes, report board fills | Card; result drawer |

Replayed history (a seek, or joining a live mission late) lands in its end state at once; only new
events animate.

## 8. Motion

- Ease-out exponential (`cubic-bezier(.23, 1, .32, 1)`) for everything the HUD moves; 140 to 260 ms.
- Camera moves are eased springs; it never flips under the table and never moves on its own except
  to frame a card, a soldier or the overview.
- Cards follow a critically damped spring toward their slot, with a slow breath on the ribbon.
- `prefers-reduced-motion`: cards snap, drawers and sheets appear without travel, the live pulse
  stops, papers and couriers deliver at once. `prefers-reduced-transparency`: glass turns solid and
  the tilt-shift goes away.

## 9. Accessibility

- Every control is a real button with a name; the timeline is a slider (`←` `→` step moments,
  `Home` / `End`). `Space` plays or pauses, `Esc` closes the dossier, then unpins, then closes the
  drawer.
- Key moments are announced through a polite live region, at most one line every 1.4 s.
- Focus rings are brass and always visible on keyboard focus. Bar buttons are at least 26 px
  with a mouse, 44 px on touch screens.
- Without WebGL the board is replaced by a short notice; timeline, plan, result, squad and the
  dossier still work.
- Contrast: text on glass is checked against the darkest and lightest board areas behind it; sheets
  carry dark ink on near-white.
