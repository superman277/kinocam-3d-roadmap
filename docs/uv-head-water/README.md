# UV head, water-cooled, 365 nm (option for 1.5 W/cm²)

The same two light bars as the [head with fans](../uv-head-fan/README.md), made for less light: **1.5 W/cm² in the middle of the line for hours, 2.0 W/cm² without a time limit**, with the 2 mm filter in place. Water runs through a Ø6 mm channel in each carrier. A small unit with radiator, pump, tank and two fans stands up to 10 m away in a clean place. It has no compressor, so the head is never colder than the room and no dew forms. **The NIR lamp can use the same unit.**

- [Simulation report](UV_head_water_cooled_simulation_report.pdf): cooling unit, NIR, light, water, heat, air and flour, and how the calculations were checked
- [Flour film](flour_film.mp4): 9 seconds of the flour simulation in real time
- [Build and service guide](UV_line_head_build_and_service_guide.pdf), [drawings](UV_line_head_drawings.pdf) (13 sheets, sheet 9 is the water circuit), [3D model](UV_line_head_water_cooled.step) (STEP)

**Everything here is calculated or checked in CAD. Nothing has been built or measured yet.** Have someone qualified check the design before it is used or sold.

## Numbers at the standard setting

8 LEDs per bar, filter 75 %, 5 m of tube there and 5 m back. Where there are two numbers, the first is simulated. The second is the pessimistic case: half the water, a radiator that is more than half blocked, poor contacts.

| | water-cooled | without fan | with fans |
|---|---|---|---|
| Made for, middle of the line | 1.5 and 2.0 W/cm² | 1.5 W/cm², 2.0 for 10 min | 4 W/cm² |
| Height × width × length | 74 × 86 × 154 mm | 88 × 89 × 184 mm | 91 × 154 × 199 mm |
| Weight without the bracket | 1.0 kg | 1.4 kg | 1.7 kg |
| Beside the head | unit 39 × 16 × 6 cm, 2.7 kg, 12 V, 0.75 l of water with glycol | nothing | nothing |
| Current per string | 0.39 A | 0.42 A | 1.1 A |
| Light on 50 × 4 mm, warm | 2.3 W, 1.2 W/cm² | 2.3 W, 1.2 W/cm² | 6.2 W, 3.1 W/cm² |
| LED chip, typical, room 25 °C | 36 / 41 °C | 61 / 69 °C | 58 / 72 °C |
| Hottest LED, room 35 °C | 48 / 53 °C | 73 / 81 °C | 73 / 88 °C |
| the same with the NIR lamp (80 W) on the unit | 53 / 65 °C | | |
| 95 % warm after | 6 / 16 minutes | 75 / 88 minutes | 8 / 17 minutes |
| Water through the head | 1.5 l/min, with NIR 0.84 each | | |

## What to know before choosing it

- **The unit is a PC part** (Alphacool Eisbaer Extreme Core 280). Clean, dry place, not colder than the place of the head. The maker gives no cooling power: 20 W per °C is an estimate, with only 8 the LEDs still stay below 65 °C.
- **It has no alarm.** If the water stops, two thermostats per bar switch the LEDs off after 6 to 39 minutes.
- **Water beside food.** 0.75 l with propylene glycol. No joint lies over the flour. No food certificate for the coolant was found: ask the seller and your quality person.
- The small unit even carries the old 1.1 A: hottest LED 73 / 83 °C in a room at 35 °C.
- **Dust zone.** No motor at the head, but no ATEX approval either. The fans of the unit have to stay outside a zone.
- UV light harms eyes and skin and is almost invisible. Flour, paper or cloth that lies still in the light line gets 110 to 195 °C hot within ten minutes (calculated). The safety chain of the guide has to switch the light off when the belt stops.

## The files of the web page

`source/` holds the scripts behind `bar/assets/uvhead-water` and the simulations. Python 3.12 with cadquery 2.8, numpy, scipy and shapely; the flow simulations also need warp-lang and an NVIDIA card. The light traces are those of the head with fans, because all light parts are the same.

    python docs/uv-head-water/source/web/export_model.py bar/assets/uvhead-water
    python docs/uv-head-water/source/web/export_heat.py bar/assets/uvhead-water
    node bar/precompute.mjs rodwater
    node bar/test.mjs

Every dimension of the head is in `source/cad/geom.py`, the water circuit in `source/sim/circuit.py`. Prices and manufacturing files are not here.
