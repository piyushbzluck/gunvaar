# GUNVAAR

Browser 3D shooter. Play alone against bots, or create a room, share the link and fight up to 7 friends. Most kills in 5 minutes wins.

## How it plays

- Home screen: single player (you against 1 to 7 bots: easy, medium or hard) or multiplayer (create a room or join with a code). Rooms can have bots too.
- Seven maps: Dust Town, Green Valley, Frost Base, Iron Port, Lost Temple, Night City and Palm Island. You pick one before the first match and again after every match. In a room, the owner picks.
- Everyone has the same kit every life: rifle, shotgun, sniper, 2 rockets, 3 grenades and 2 smoke grenades. Nothing to pick up.
- Soldiers run, jump, crouch, lie down, lean out from cover and climb ladders. There is no flying: houses have stairs, and the towers, hangar catwalks and container stacks on Green Valley and Frost Base have ladders.
- Aiming while you stand at the edge of a wall leans out by itself, so only your head and gun show.
- Hold the grenade or smoke button to see where it will land, let go to throw. Nobody sees through smoke: names, map dots and bots are cut off too.
- The sniper scope has two powers, 4x and 8x. The mouse wheel switches between them while you aim.
- First person by default. `V`, or the View button on phones, switches to third person, and the choice is remembered.

## Controls

| Key | Action |
| --- | --- |
| `W A S D`, `Shift` | Move, sprint |
| `Space` | Jump, or stand up |
| `C` | Crouch |
| `Z` or `X` | Lie down |
| `Q` / `E` | Lean left / right |
| Left / right mouse | Fire / aim |
| `1`-`4`, wheel | Change weapon |
| `R`, `V`, `Tab` | Reload, view, scores |
| `G`, `F` | Grenade, smoke (hold to aim, let go to throw) |

Phones get on-screen buttons for the same actions. They have no lean buttons: lean happens when you aim beside a wall.

## Slow computers

Graphics are set in the pause menu: Auto, Very low, Low or High. A change needs a page refresh.

- Auto picks Very low for old computers (integrated graphics with up to 4 processor threads or 4 GB of memory, or no graphics acceleration), Low for phones and other integrated graphics, High for the rest.
- The game lowers the resolution and then the grass when the frame rate drops. It does so early in a match or while you wait to come back, because every change is a short hang, and it remembers the result. All effects are drawn once, unseen, when a match starts, so nothing has to be prepared in a fight. If a match stays below 30 fps anyway, Auto starts one step lighter for three days.
- Soldiers far away use simpler models and fewer animation updates, and those outside the picture are not animated. Low and Very low keep only one arena in memory.

## Run

    npm install
    npm run dev        # http://localhost:3004, also prints the address for phones on the same Wi-Fi
    npm test

## Production

    npm run build
    npm start          # needs one Node 20.11+ process that stays running and accepts WebSockets

`PORT` sets the port and `MATCH_SECONDS` the match length. Rooms live in memory, so run a single instance. Serve it over HTTPS.

## Code

- `shared/map.ts`: the seven arenas as data, and collision. To add one, extend `MAPS` and `BUILD` here, `LOOKS` in `client/src/world.ts`, and add `client/public/assets/maps/<id>.jpg`. `shared/sim.ts`: movement, stances, ladders, weapon stats. Used by both sides.
- `server/`: rooms, hit detection, damage, scores, bots (`SKILL` in `bot.ts` sets their levels, `nav.ts` finds their way over stairs and ladders). The server decides every result.
- `client/src/`: rendering, controls, HUD, sound.

## Asset credits

- Textures, skies and props: Poly Haven, CC0.
- Rifle base model: OpenGameArt, CC0. Its sight, rails and grip, and the shotgun, sniper rifle, rocket launcher, grenades, palm and fern were made for this game.
- `soldier_a.glb`, `soldier_b.glb`: Microsoft Rocketbox avatars and animations, MIT licence, with flags and badges removed. Keep `client/public/assets/soldier_LICENSE.txt` with them.
- Fonts: Saira Stencil One and Saira Semi Condensed, SIL Open Font License. Sounds are generated in code.
