# DESIGN.md files

Generated from `packages/design-tokens` (`pnpm --filter @davrabox/design-tokens build`). Do not edit by hand: change
`tokens.ts` or `style-defs.ts` and rebuild; a test fails when these files drift from the tokens.

Format: [DESIGN.md specification](https://stitch.withgoogle.com/docs/design-md/specification/) (YAML tokens + prose), so a
design agent such as Stitch, or any coding agent, generates screens that match the product. One file is one design system:
one style in one mode. The product brief behind them is [docs/DESIGN.md](../DESIGN.md).

The product has 7 styles x 2 modes = 14 looks; density
(compact, comfortable, spacious) is a third, independent choice described in each file's Layout section. Dark is the default mode
and `dashboard` the default style.

| Style | Character | Dark | Light |
|---|---|---|---|
| Dashboard (`dashboard`) | The base look the whole product was built on: soft cards on a deep night-indigo canvas, calm and corporate. | [dark](dashboard-dark.md) | [light](dashboard-light.md) |
| Swiss (`swiss`) | Lines and typography carry the layout: no radius, no shadows, strong rules, white paper in light mode. | [dark](swiss-dark.md) | [light](swiss-light.md) |
| Flat (`flat`) | Clean fills and quiet borders, no shadows. The most neutral look. | [dark](flat-dark.md) | [light](flat-light.md) |
| Material (`material`) | Elevation over lines: layered shadows, hairlines disappear into the surface, rounded corners. | [dark](material-dark.md) | [light](material-light.md) |
| Editorial (`editorial`) | Serif headings, hairline rules and warm paper tones: a printed-report feel. | [dark](editorial-dark.md) | [light](editorial-light.md) |
| Aurora (`aurora`) | A turquoise-indigo-violet gradient field behind frosted, translucent panels. | [dark](aurora-dark.md) | [light](aurora-light.md) |
| Liquid Glass (`liquid-glass`) | Translucent material that bends the light of what is behind it (an SVG displacement map in the backdrop filter), continuous large corners, capsules, a floating control bar and spring motion. Behind the glass is a deep colour field or live video. | [dark](liquid-glass-dark.md) | [light](liquid-glass-light.md) |
