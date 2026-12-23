# UV head with heatsinks, 365 nm (option)

Two mirror-image light bars around a camera that looks straight down. Each bar has 4 to 8 Nichia NVSU233B LEDs, a quartz rod, a ZWB2 filter 50 × 12 × 2 mm and a cylinder lens. No fan. It goes together by hand with screws.

- [Build and service guide](UV_line_head_build_and_service_guide.pdf): how to put it together, clean it, and change LEDs, filter or rod
- [Drawings](UV_line_head_drawings.pdf): 13 sheets
- [3D model](UV_line_head.step): the whole head in STEP

**Everything here is calculated or checked in CAD. Nothing has been built or measured yet.** Have someone qualified check the design before it is used or sold.

## Numbers at the standard setting

8 LEDs per bar, 1.1 A per string, 25 °C room, filter 75 %.

| | |
|---|---|
| Light on 50 × 4 mm | 5.9 W for the head, 2.9 W/cm² on average |
| Share of the LED light on that line | 26.9 % (B01 bar with Ø8 rod, same calculation: 11 %) |
| Light angle | 31° from vertical |
| Drive | one T-Light per bar, 2 channels of 18 W, 16.4 V with 5 m of cable |
| LED chip | 77 °C typical, 82 °C hottest, limit 130 °C |
| Filter, lens, fins | 93 °C, 86 °C, 55 °C |
| Size | 200 mm along the line, 154 mm along the belt, 182 mm high |
| Weight | 4.25 kg without the bracket |
| Lowest metal, lowest glass above mean flour | 4.0 mm, 13.5 mm |

## Before it is switched on

- UV light harms eyes and skin and is almost invisible.
- Flour, paper or cloth that lies still in the light line can catch fire: more than 250 °C after about a minute at full current (calculated). Pins 7 and 8 of both plugs are the safety chain. Put a contact in series that closes only while the belt really moves.
- A magnetic contact opens the same chain when a drawer is pulled. It is not a certified safety switch.

## The files of the web page

`source/` holds the CAD and heat scripts behind `bar/assets/uvhead`. They need Python 3.12 with cadquery 2.8, numpy, scipy and shapely.

    cd docs/uv-head/source/web
    python export_model.py ../../../../bar/assets/uvhead
    python export_heat.py ../../../../bar/assets/uvhead
    cd ../../../..
    node bar/precompute.mjs head
    node bar/test.mjs

Every dimension is in `source/cad/geom.py`. `board_prints.py` draws the LED boards from the KiCad files, which are kept with the design and not here. The price list is not here either.
