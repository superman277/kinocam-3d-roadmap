# UV head with fans, 365 nm (option)

The same two light bars as the [standard UV head](../uv-head/README.md): 4 to 8 Nichia NVSU233B LEDs each, a quartz rod, a ZWB2 filter 50 × 12 × 2 mm and a cylinder lens. Two small closed tubes with 24 V fans take the place of the big heatsinks. The camera gets 1 mm more room on each side.

- [Simulation report](UV_head_with_fans_simulation_report.pdf): light, heat, air and flour, and how the calculations were checked
- [Flour film](flour_film.mp4): 9 seconds of the flour simulation in real time
- [Build and service guide](UV_line_head_build_and_service_guide.pdf), [drawings](UV_line_head_drawings.pdf) (14 sheets), [3D model](UV_line_head_with_fans.step) (STEP)

**Everything here is calculated or checked in CAD. Nothing has been built or measured yet.** Have someone qualified check the design before it is used or sold.

## Numbers at the standard setting

8 LEDs per bar, 1.1 A per string, 25 °C room, filter 75 %, new filter mats, 16 m³/h of air per bar. Where there are two numbers, the first is simulated, the second assumes that the cooler is only as good as the data sheet of its maker and that the contacts are poor.

| | with fans | with heatsinks |
|---|---|---|
| Height | 91 mm | 178 mm |
| Weight without the bracket | 1.7 kg | 4.25 kg |
| Free gap for the camera | 8.1 mm | 6.0 mm |
| Light angle | 32.5° | 31° |
| Light on 50 × 4 mm, warm | 6.2 W, 3.1 W/cm² | 5.9 W, 2.9 W/cm² |
| Share of the LED light on that line | 26.7 % | 26.9 % |
| LED chip, typical | 58 / 72 °C | 77 °C |
| Hottest LED | 63 / 77 °C | 82 °C |
| Filter | 79 / 89 °C | 93 °C |
| 95 % warm after | 8 / 17 minutes | about an hour |
| Lowest metal, lowest glass above mean flour | 4.0 mm, 13.2 mm | 4.0 mm, 13.5 mm |

## Flour

- The air of the head pulls on the flour of the belt with 2 % of the force that would lift it.
- Of grains that already float close to the head, none from 80 µm on reach an air intake, and less than 0.5 % of those of 40 µm.
- Of the finest dust, up to 10 µm, about 30 % is drawn in. The filter mats have to stop it. Where the air is dusty, hoses can bring the cooling air from a clean place.

## Before it is switched on

- **Dust zone.** The fans are sealed against dust and water (IP68) but have no approval for explosive dust zones (ATEX). Whether the place is one has to be decided first.
- The filter mats are not chosen yet. All numbers assume 50 Pa at 1 m/s at the intake and 20 Pa at the outlet.
- UV light harms eyes and skin and is almost invisible. Flour, paper or cloth that lies still in the light line can catch fire within a minute (calculated). The safety chain of the guide has to switch the light off when the belt stops.

## The files of the web page

`source/` holds the scripts behind `bar/assets/uvhead-fan` and the simulations. Python 3.12 with cadquery 2.8, numpy, scipy and shapely; the flow simulations also need warp-lang and an NVIDIA card.

    cd docs/uv-head-fan/source/web
    python export_model.py ../../../../bar/assets/uvhead-fan
    python export_heat.py ../../../../bar/assets/uvhead-fan
    cd ../../../..
    node bar/precompute.mjs head
    node bar/test.mjs

Every dimension is in `source/cad/geom.py`. Prices and manufacturing files are not here.
