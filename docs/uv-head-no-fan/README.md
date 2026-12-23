# UV head without fan, 365 nm (standard)

Since 23 December 2026 the viewer starts with this head at both stations. The NIR version exists only in the viewer: the same housing with 980 nm LEDs, whose type is still open, and without the filter. Everything below is about the UV version.

The same two light bars as the [head with fans](../uv-head-fan/README.md), made for less light: **1.5 W/cm² in the middle of the line for hours, 2.0 W/cm² for up to 10 minutes**, with the 2 mm filter in place. At this level the head makes only 21 W of heat. One folded sheet of aluminium is roof, side walls, light skirt and cover over the plugs, and it is the cooler. No fan, no fins, no filter mat, no water. Smooth outside, easy to wipe.

- [Simulation report](UV_head_without_fan_simulation_report.pdf): light, heat, air and flour, and how the calculations were checked
- [Flour film](flour_film.mp4): 9 seconds of the flour simulation in real time
- [Build and service guide](UV_line_head_build_and_service_guide.pdf), [drawings](UV_line_head_drawings.pdf) (13 sheets), [3D model](UV_line_head_without_fan.step) (STEP)

**Everything here is calculated or checked in CAD. Nothing has been built or measured yet.** Have someone qualified check the design before it is used or sold.

## Numbers at the standard setting

8 LEDs per bar, filter 75 %. Where there are two numbers, the first is simulated. The second is the pessimistic case: poor joints, 20 % less heat to the air because of a layer of flour, weaker heat radiation.

| | without fan | with fans | with heatsinks |
|---|---|---|---|
| Made for, middle of the line | 1.5 W/cm², 2.0 for 10 min | 4 W/cm² | 3.8 W/cm² |
| Height × width × length | 88 × 89 × 184 mm | 91 × 154 × 199 mm | 178 × 154 × 200 mm |
| Weight without the bracket | 1.4 kg | 1.7 kg | 4.25 kg |
| Free gap for the camera | 8.1 mm | 8.1 mm | 6.0 mm |
| Current per string | 0.42 A | 1.1 A | 1.1 A |
| Light on 50 × 4 mm, warm | 2.3 W, 1.2 W/cm² | 6.2 W, 3.1 W/cm² | 5.9 W, 2.9 W/cm² |
| LED chip, typical, room 25 °C | 61 / 69 °C | 58 / 72 °C | 77 °C |
| Hottest LED, room 35 °C | 73 / 81 °C | 73 / 88 °C | 92 °C |
| the same after 10 minutes at 2.0 W/cm² | 80 / 89 °C | | |
| Outside of the housing, room 25 / 35 °C | 50 to 55 / 60 to 65 °C | | |
| 95 % warm after | 75 / 88 minutes | 8 / 17 minutes | about an hour |
| Lowest metal, lowest glass above mean flour | 4.0 mm, 13.2 mm | 4.0 mm, 13.2 mm | 4.0 mm, 13.5 mm |

## What to know before choosing it

- **It warms up slowly.** At constant current the light drops by 9 to 11 % in the first 80 minutes. Leave it on, switch it on an hour earlier, or let the controller raise the current by 0.28 % per °C.
- **Its outside gets hot.** Label it, keep 50 mm of air free on both sides, never cover it.
- **The hood has to be EN AW-5005, 3 mm, black.** Steel would not work.
- It has no air intake, so it draws in no flour. A little fine dust settles on it, as on everything in the room.
- **Dust zone.** No motor and no air intake, but no ATEX approval either. Whether the place is a zone has to be decided first.
- UV light harms eyes and skin and is almost invisible. Flour, paper or cloth that lies still in the light line gets 110 to 195 °C hot within ten minutes (calculated). The safety chain of the guide has to switch the light off when the belt stops.

## The files of the web page

`source/` holds the scripts behind `bar/assets/uvhead-box` and the simulations. Python 3.12 with cadquery 2.8, numpy, scipy and shapely; the flow simulations also need warp-lang and an NVIDIA card. The light traces are those of the head with fans, because all light parts are the same.

    python docs/uv-head-no-fan/source/web/export_model.py bar/assets/uvhead-box
    python docs/uv-head-no-fan/source/web/export_heat.py bar/assets/uvhead-box
    node bar/precompute.mjs rodbox
    node bar/test.mjs

Every dimension is in `source/cad/geom.py`. Prices and manufacturing files are not here.
