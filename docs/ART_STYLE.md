# MintForge art style: loading screens and key art

The locked recipe for the game's painted art (loading screens, key art,
event splashes), arrived at in November 2026. Everything made this way
should look like one set. Art is made by Dante in Midjourney and is his
own; no third-party or reference images are ever fed in (see "Never").

## The look

2D, hand-painted, high-detail pixel art ("HD pixel art"): small pixels,
fine detail, painterly depth. Not chunky 16-bit, not a 3D render.

- Palette: deep indigo and blue shadows; one warm light (molten gold,
  lantern, firelight) as the only warm colour. Green only for his eyes.
- Scale: vast architecture or caverns, one tiny cloaked figure.
- Depth: layered fog and cloud, paler with distance; glowing clouds lit
  from below by the warm light.
- Composition: tall portrait 9:16; the top and bottom stay darker and
  calmer, since the logo sits at the top and the loading bar at the foot.

## Midjourney settings

- Version 8.2, Standard (HD only to redo a keeper). Personalize off.
- Raw: Standard. Weirdness 0.
- Style reference: the door-through-the-arch image (Dante's own, the
  first keeper). Style References on, Edit OFF.

## The prompt

Swap only the `[SCENE]`. Everything else stays word for word.

```
2D hand-painted pixel art illustration, [SCENE], deep indigo and blue shadows with [WARM LIGHT], strong atmospheric depth, high detail pixel art --ar 9:16 --s 150 --sw 200 --no 3d render, voxel, cgi, octane, unreal engine, photorealistic, text, border
```

`[WARM LIGHT]` names the scene's one warm source: "molten gold light",
"warm gold lantern light", "warm gold firelight".

If results copy the reference's arch or door, lower `--sw` to 100.
If they drift to 3D or photoreal, raise it to 300.

## Scenes

| Screen | `[SCENE]` |
|---|---|
| The door | a tiny cloaked figure holding a glowing coin before a heavy wooden door cracked open in an ancient wall, two green eyes in the gap, a colossal city of towers and bridges above a sea of glowing clouds |
| The Mint Below | a vast underground cavern holding an ancient forge city carved into the rock, rivers of molten gold running through channels like streets, chains and giant bellows, a tiny cloaked figure crossing a stone bridge over the brightest channel |
| The Observatory | a colossal stone observatory on a lone spire above a sea of clouds, dome open to a star-filled sky and huge pale moon, giant brass orrery rings with zodiac symbols circling the spire, one warm gold window, a tiny figure on a balcony |
| The Vault | an immense cathedral-like underground treasury, stone pillars vanishing into darkness, mountains of coins and chests, one great pile lit by a shaft of light from far above, a tiny figure with a lantern at its foot |
| The Long Night | a snow-buried mountain town of tall narrow stone houses under heavy falling snow at night, every window dark except one tavern pouring light onto the snow, a wreath on its door, a tiny cloaked figure walking up the path |

## Scenes in the game (not loading screens)

Same prompt and settings. These sit behind the game's own pixel art, so
they leave room for it.

| Screen | `[SCENE]` | `[WARM LIGHT]` |
|---|---|---|
| The lectern | the inside of a ruined moonlit temple seen straight down its nave, broken stone arches one inside the next receding to a far arch open to a starry night sky, mossy cracked flagstone floor, crumbling columns on both sides, a single weathered white marble plinth standing empty in the middle of the lower third, nothing on top of the plinth, open dark space above it, symmetrical composition, no figures | a faint warm gold glow falling on the empty plinth top |

The lectern's plinth should land in the middle, its top a little below
halfway down: the game floats the tome just above it and writes the
tome's name in the space above that.

## Tome covers

One object, flat on to the camera, on black, so it can be cut out and
brought down to the game's cover size (public/tomes/<id>.png, 96 × 120).
Settings as above but `--sw 100` (the reference is a scene; a cover only
wants its brushwork) and `--ar 4:5`. The book's build is fixed in the
prompt so every cover is the same object; only `[COVER]` changes.

```
2D hand-painted pixel art illustration, the front cover of a single closed ancient tome seen perfectly straight on, flat and centered, a thick rounded spine on the left edge, the page block showing along the bottom edge, a raised inset border panel, four metal corner caps, a metal clasp on the right edge, [COVER], isolated on a pure black background, high detail pixel art --ar 4:5 --s 150 --sw 100 --no 3d render, voxel, cgi, photorealistic, perspective, angled, tilted, hands, table, scenery, open book, pages, text, letters, border
```

| Tome | `[COVER]` | Done |
|---|---|---|
| The Primer | worn brown leather, simple brass corner caps and a brass clasp, a single brass eye emblem in the centre | yes |
| The Hedge Book | moss green leather with tooled vines, pale green bronze corners, a leaf emblem in the centre, a sprig of dried herbs tucked under the clasp | yes |
| The Star Chart | deep midnight blue leather scattered with tiny silver stars, silver corners, a silver eight-pointed star emblem in the centre | yes |
| The Ember Codex | scorched dark red leather with glowing orange cracks, blackened iron corners, a flame emblem glowing orange in the centre | yes |
| The Celestial Testament | deep midnight violet leather inlaid with fine gold constellation lines, ornate gold corners, a radiant gold sunburst halo emblem in the centre with long thin rays, a small pair of gold feathered wings forming the clasp, a soft holy glow | |
| The Winter Almanac (event) | deep crimson leather dusted with frost and a ridge of snow along the top edge, gold corners, small icicles hanging from a silver clasp, a gold pine tree emblem topped with a tiny star, a sprig of holly with red berries tucked under the clasp | redo |
| The Book of Lanterns (event) | lacquer red leather with a gold cloud scrollwork border, gold corners shaped like curling clouds, a red silk tassel with a gold coin hanging from the gold clasp, a glowing gold paper lantern emblem in the centre | redo |

The event covers in the game now are placeholders until the more
themed ones above are made. Keep each tome's colours as listed: the
game's glow, aura and spine colours follow them (shared/tomes.js `look`).

## Into the game

1. Upscale the keeper in Midjourney and download it.
2. It goes through the art tool (planned: one shared palette and pixel
   grid for the whole set, warm lights and eyes protected).
3. It is added to the loading screens in `src/components/Boot.jsx`
   (`ARTS`), with its warm lights marked so they flicker.

## Never

- No images from Pinterest, Behance or anywhere else, as style
  references, moodboards or image prompts. A reference image carries its
  content into the result, and the repo is public.
- No artists' names in prompts.
