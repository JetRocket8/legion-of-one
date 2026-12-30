# Legion of One: Design

The visual and interaction spec for the web view in `legion/web/`. Read it before changing anything there.

**The idea.** A night museum. In a dark, felt-green room stands a lit diorama: a sand table where
small soldiers do the work of an AI squad. Smoked glass floats over the case, brass picks out what
matters, and moments worth keeping turn into frosted cards that remember which soldier they are about.

**Two modes.** The board is *Experience*: the scene leads, the interface recedes. Drawers, the
dossier and the sheets are *Operate*: precise, scannable, quiet.

## 1. Principles

1. **Every motion comes from a real event.** Figures move because the mission did something. Soldiers
   with nothing to do only breathe and make small, slow gestures; none under reduced motion. Ambient motion (water, flags, a radar) is
   the room breathing, not the squad.
2. **One card is about one soldier.** A moment card, the soldier it names, the ring under that
   soldier and the tether between them always agree.
3. **Let the layout explain.** No eyebrows, helper captions or decorative labels. A word appears only
   where a number or an icon would otherwise be ambiguous, in sentence case.
4. **Two languages.** Everything the page says exists in Chinese and English (`i18n.js`) and reads as if written in
   that language. Mission content (the task, model output) stays as it came. The language is the reader's: a switch in
   Missions, else the browser's, never the language of the mission on screen.
5. **Original only.** Procedural geometry, authored SVG, our own shaders. No borrowed characters,
   logos, screenshots, game assets or brand look. No religious, occult or political symbols: no
   pentagrams, hexagrams, crosses, radial "sun ray" flags. Marks are rings, ticks and chevrons.
6. **Honest numbers.** A value that was not measured shows as "–", never as a guess.

## 2. Colour

Tokens live in `tokens.css` (roles, shared) and at the top of `hud.css` (the room). No literal colour
appears outside those blocks, except inside the 3D materials in `craft.js` and `table3d.js` (§5).

| Token | Value | Use |
|---|---|---|
| `--env` / `--env-lift` / `--env-deep` | `#27302a` / `#3a443b` / `#141916` | The room: a radial felt-green vignette |
| `--glass-fill` | `rgba(16,20,18,.62)` | Smoked glass over a 22 px blur that also darkens what is behind it |
| `--glass-edge` / `--glass-edge-hi` | white 11% / 24% | Glass rim and top highlight |
| `--fg` / `--fg-2` / `--fg-3` | `#f3f1ea`, 84%, 70% | Text on glass; never below 4.5:1 over sand or snow |
| `--brass` / `--brass-hi` / `--brass-deep` | `#e7bb63` / `#fff0c4` / `#9c7128` | The one accent: primary action, progress, focus, the tether |
| `--sheet-hi` / `--sheet-lo` | `#fdfcf9` / `#efece4` | Solid sheets: cards and the dossier |
| `--sheet-ink` / `--sheet-muted` | `#1d211f` / `#5b605c` | Text on sheets |
| `--sheet-heat` | `#b0412d` | Bad news on a sheet ("Sent back", "Failed") |
| `--live` | `#e2735a` | The live dot |
| `--good` / `--bad` | `#8fc27e` / `#e98a73` | Criteria met / not met |

**Roles.** Used on helmet bands, armbands, card edges, the dot before the current line and the radar. No violet or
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
│ Legion of One │ task …                              [Fit  1×] │
│ ┌──┐                                               ┌────────┐ │
│ │≡ │  ┌───────panel────────┐                       │headline│ │
│ │▱ │  │                    │      the board        │headline│ │
│ │▤ │  │                    │                       │  newest│ │
│ │☺ │  └────────────────────┘                       └────────┘ │
│ └──┘  ┌ ▶ ↺  ● the current line …………………………………… 03:52 ┐          │
│       └ ━━━━━━━━━━━━━━━━━━━●────────────────────────────┘    │
└──────────────────────────────────────────────────────────────┘
```

**What lies over what**, bottom to top: board, dusk, tether, name tag, cards, bars, panel, dossier, question card,
toast. An open panel is never covered by cards, tether or tag.

- **Dusk.** The room darkens toward its edges and behind the header, so the title reads over snow and sand.
- **Rail** (left, glass pill): Missions, Plan (when there is one), Result, Squad. The current line opens the
  Timeline. Result gets a brass dot when a mission finishes while it is closed.
- **Panel.** One at a time, beside the rail. It remembers where it was scrolled. With room to spare the board
  glides aside for it.
- **Timeline bar** (bottom): play, restart, the current line, the clock, and a plain track. No tick marks. Hover or
  hold the track for the sentence at that moment; drag to scrub, during which the replay waits. In a live mission
  the track fills and seeking is off. When the connection drops, the line says so, the clock stands still and the live
  dot turns grey until the page is connected again.
- **The current line** is a queue: a key moment stays at least 1.1 s, others 0.45 s, so nothing flashes past.
- **Speed** (top right). *Fit* plays any mission in about a minute; the other speeds run the replay clock. Replays
  shorten silences longer than 20 s; the clock still shows true time.
- **The deck** (right). A key moment rises out of its soldier as a card, shows itself, then joins the deck: the
  newest in full at the bottom, up to five older ones above it with their headline showing. Pointing at one opens
  a gap around it. Cards stand nearly upright; text is never squashed. The last card says "Read the result" and
  opens it; after a failure it says "See why".
- **The card and its soldier.** Hovering, focusing or pinning a card draws a dotted brass tether to its soldier,
  puts a light ring under them and a name tag above. Clicking pins the card and moves the camera there. Clicking
  that soldier again opens the dossier.
- **Dossier.** Portrait, role, model and provider, a radar of six measured axes, live counts and what the soldier is
  doing now. It is updated in place, never rebuilt. Unmeasured axes are faint; with fewer than three axes or three
  samples it says so in words instead of giving a score. In narrow panels it is a sheet from below, and the soldier
  stands in the space above it.
- **Question card.** The one moment the user must act: the question and its number, the options, a free answer when
  allowed, and the countdown to the default. One question at a time. It stands beside an open panel, is still there
  after a reload, and the tab title says that the squad is asking. Inside another app it never takes the keyboard.
- **Missions.** Live ones first, then the user's own, then those reported by agents under their own heading, then demos
  and the language switch. A demo carries the label "Recorded demo" wherever its task is shown.
- **Result.** The verdict, the deliverable as written, and a Copy button that takes it without the battle log.
- **Following other apps.** A new mission replaces a finished one at once. If the one on screen still reports, or its
  result is being read, the new one waits behind a single button; 8 s after the first ends the page moves on.
- **Sheets.** New mission (opened from the Missions panel, not shown inside another app) and Access token are modal
  glass dialogs. Without a server the New mission sheet says how to run one. A token is kept only once the server has
  accepted it; after Cancel the page says what is missing and asks again only when the user wants to.
- **Tips.** On the first visit one toast says how to send a mission of one's own and a later one how to turn the board;
  the name tag says once that a second click opens the profile. Each is remembered in `localStorage` and never shown again.
- **Phones and narrow panels.** The rail becomes a top bar of the same width as the timeline, panels fill the space
  between the bars, one card shows at a time, and the board turns its long side upright.
- **Tall, thin panels.** The ground stretches to the free height, up to a limit: terrain, water, roads and the
  frame's rails draw out, while figures, trees, vehicles and buildings keep their shape and only move apart.
  Around each post distances stay true. Never stretch the picture itself. Posts and soldiers turn with the board,
  so they still face the viewer.
- **Turning.** Crossing from wide to tall is one timed quarter turn, with the whole board kept in view on every
  frame. A resize never shows an empty canvas.
- **The board in the hand.** Drag turns it all the way round and tilts it, like a model on a stand; it coasts a
  little when let go. Right drag or Shift moves it, and the ground stays under the pointer. The wheel zooms toward
  the pointer, in proportion to how far it is turned. Touch: one finger turns, two pinch, move and twist. Zoomed
  all the way out it settles back into the overview. A small button, a double click beside the figures or `0`
  brings the front back. The view set by hand is kept: letting go of a soldier returns to it.
- **Slim bars.** The rail and the timeline take as little room as they can; the board gets the rest. The current
  line shows up to three lines in narrow panels and opens in full under the pointer.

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
- **Light.** One warm lamp up and to the left, a pool that falls off toward the corners, even soft shadows and a
  weak cool fill, like a museum case at night. Reflections come from a small painted room and only touch what is
  polished: varnish, enamel, brass, painted steel, water.
- **Surfaces** (`craft.js`). Sand grain, worn roads, rock strata, snow line, turf, walnut grain and water are
  shaders over one shared 256 px noise texture, measured in the room, so no pattern stretches with the board. Roads are part of the
  ground, not strips laid on it. Everything that stands on the ground has a soft contact shadow.
- **The case.** Oiled walnut rails, a brass plaque on the edge nearest the viewer, a dark plinth and its shadow on the
  floor.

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
- **Portraits.** Cards and the dossier use a render of the soldier in the pose of the moment, printed in ink and
  screentone on the graphics card, the whole figure on its base.
- **Reserves** stand in two staggered rows beside their post, so nobody hides behind another. Large squads share
  posts before any soldier is left out.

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
| `mission.finished` | Courier to the harbour, flag up, transport sails, everyone salutes, report board fills. After a failure only the report board fills and everyone stands | Card; Result gets its dot |

Replayed history (a seek, or joining a live mission late) lands in its end state at once; only new
events animate.

## 8. Motion

- Ease-out exponential (`cubic-bezier(.23, 1, .32, 1)`) for everything the HUD moves; 140 to 260 ms.
- The camera and the cards move on critically damped springs: they start softly and never overshoot. The camera
  never flips under the table and never moves on its own except to frame a card, a soldier or the overview.
- Cards, tether, tag and clock are drawn in the same frame as the board, after the camera, so labels never swim.
- Changing mission, and the demo starting over, dims the board for a moment instead of cutting.
- The demo plays at most three times, waits while anyone is using the page, then rests at its end.
- `prefers-reduced-motion`: cards snap, panels and sheets appear without travel, water and flags stand still, papers
  and couriers deliver at once. `prefers-reduced-transparency`: glass turns solid.

## 9. What it costs to leave open

The page may stand in a side panel all day.

- Paused and untouched for 20 s, the water settles and after 24 s nothing is drawn. The pointer, a key or a new
  event wakes it at once. A live board rests too when nothing has been reported for 60 s. A hidden page draws nothing.
- Things that never move are drawn together (`Batch`); a frame takes about 850 draw calls and 4 ms of graphics time at
  1440 × 900 on a Retina screen. If frames run late, the picture gets a little coarser, and only while that helps.
- One graphics context is kept and reused for every mission; switching missions frees the old board completely.
- If the graphics context is lost the board is built again. If that fails, the panels keep working without it.

## 10. Accessibility

- Every control is a real button with a name; the timeline is a slider (`←` `→` step moments, `Home` / `End`).
  `Space` plays or pauses, `Shift` with the arrows turns the board, `+` `−` zoom, `0` shows the front. `Esc` closes
  the dossier, then lets go of the card, then closes the panel, then returns to the overview.
- The deck is one stop for `Tab`; the arrows walk through its cards.
- Key moments are announced through a polite live region, at most one line every 1.4 s.
- Focus rings are brass and always visible on keyboard focus. Bar buttons are at least 26 px with a mouse, 44 px on
  phones and narrow touch panels.
- Without WebGL the board is replaced by a short notice; timeline, plan, result, squad and the dossier still work.
- Contrast: text on glass is measured against the real pixels behind it in every panel, wide and narrow, and stays
  above 4.5:1. Sheets carry dark ink on near-white.
