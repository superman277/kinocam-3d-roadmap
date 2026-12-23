# KinoCam | UV and NIR illumination

Interactive 3D viewer for the KinoCam flour inspection line, with the light heads of both stations.

**Live page: https://superman277.github.io/kinocam-3d-roadmap/**

| Station | Light head | Files |
|---|---|---|
| UV 365 nm, standard | UV head without fan: its housing is the cooler, small and smooth. 1.5 W/cm² for hours, 2.0 for 10 minutes | [Simulation report](docs/uv-head-no-fan/UV_head_without_fan_simulation_report.pdf) · [Build guide](docs/uv-head-no-fan/UV_line_head_build_and_service_guide.pdf) · [Drawings](docs/uv-head-no-fan/UV_line_head_drawings.pdf) · [STEP](docs/uv-head-no-fan/UV_line_head_without_fan.step) · [Numbers and sources](docs/uv-head-no-fan/README.md) |
| NIR 980 nm, standard | NIR head without fan: the same housing with 980 nm LEDs and without the filter | No drawings of its own yet, see the UV version. The LED is a placeholder |
| UV 365 nm, option | UV head with heatsinks: the same kind of light path, two large heatsinks, more light | [Build guide](docs/uv-head/UV_line_head_build_and_service_guide.pdf) · [Drawings](docs/uv-head/UV_line_head_drawings.pdf) · [STEP](docs/uv-head/UV_line_head.step) · [Numbers and sources](docs/uv-head/README.md) |
| UV 365 nm, option | UV head with fans: same light parts, two closed cooling tubes with fans, half as high | [Simulation report](docs/uv-head-fan/UV_head_with_fans_simulation_report.pdf) · [Build guide](docs/uv-head-fan/UV_line_head_build_and_service_guide.pdf) · [Drawings](docs/uv-head-fan/UV_line_head_drawings.pdf) · [STEP](docs/uv-head-fan/UV_line_head_with_fans.step) · [Numbers and sources](docs/uv-head-fan/README.md) |
| UV 365 nm, option for 1.5 W/cm² | UV head, water-cooled, with a small cooling unit that can also carry the NIR lamp | [Simulation report](docs/uv-head-water/UV_head_water_cooled_simulation_report.pdf) · [Build guide](docs/uv-head-water/UV_line_head_build_and_service_guide.pdf) · [Drawings](docs/uv-head-water/UV_line_head_drawings.pdf) · [STEP](docs/uv-head-water/UV_line_head_water_cooled.step) · [Numbers and sources](docs/uv-head-water/README.md) |
| Comparison, both stations | Earlier B01 bar | [Drawings and results](docs/B01.pdf) · [STEP](docs/B01.step) · [Numerical results](docs/B01-source/results.json) |

The UV heads put 27 % of the LED light on the 50 × 4 mm line, the B01 bar with its Ø8 rod 11 % in the same calculation. The standard head and the water-cooled one are made for 1.5 W/cm² in the middle of the line. The heads with heatsinks or fans reach up to 4. All values in the viewer are calculated. None of the heads has been measured.

## Run the viewer

Serve this directory over HTTP on loopback. A static server is sufficient.

    py -m http.server 8100 --bind 127.0.0.1

Open http://127.0.0.1:8100/ in a WebGL2 browser. The original viewer can probe /api/health for the optional local renderer. A 404 there is expected on a static server.

**Do not run the old static-site generator (`build_standalone.py --site`) on this repository.** It would replace the light heads with the first version of the viewer.

Every file is asked for with a version ending (`?v=box1`), so nobody gets a mix of old and new files. After an edit, replace the ending everywhere: most of them sit in the import maps at the top of `index.html` and `bar/index.html`, the rest in the few scripts that load data, models and workers. Searching the folder for the old ending finds them all.

## What the tabs show

**Instrument.** Both stations 160 mm apart with cameras, frame, cables and drivers. Both heads have one T-Light per bar. The B01 bar has one driver box for both bars.

- Rig: belt width, camera height, example mounting frame. Motion: belt speed, exposure and the line scan window. Data: what the line covers. Target: flour or a test card on the belt. Dims: every size of the machine, drawn in the 3D view.
- Line close-up takes the near head out of sight and shows the scanned lines on the flour. The picture on the PC screen is made from the same lines.
- Keys: space stops the belt, 0 to 8 choose a view (they are listed in the View menu), Escape closes what is open.
- **Rendering** in the top bar opens the menu for picture and simulations, see below. It works for all 3D views at once. Its files are loaded when they are needed and everything is given back when Standard is chosen again.
- Report > This machine writes a report and a list of dimensions, as PDF or Excel. Both describe the heads that are mounted at that moment, with the numbers of the Lighting Lab. The earlier 24-LED study is only listed in Advanced and loaded when its report is asked for.

**Lighting Lab.** Choose UV 365 or NIR 980. Each keeps its own settings while the page is open, and the Instrument tab follows.

- Close-Up opens the head just past the glass, so the light can be followed from the LEDs through rod, filter and lens to the flour. Full Head shows it closed on its rail.
- Explode bar takes one bar apart. Pull drawer slides out the drawer with rod, filter and lens. The light goes off, as it does with the drawer contact of the real head.
- Optical design is the menu for the head: the head without fan (standard at both stations), for UV also the heads with heatsinks, with fans and with water cooling, and the four inserts of the B01 bar. The Instrument and Thermal tabs follow the choice. A head made for another light level brings its own current.
- It also compares them. Every row uses its own standard current and its own warm LEDs.
- Point at a part to read its name. Section cuts the model at any face you click.
- No open window hides the buttons at the top right: they glide to its left and come back when it closes. On a low screen the light map gives up its curves, or folds, while the fluorescence window is open.

**Thermal.** Temperatures in the 3D view, in a section and over time. Heat colours match the scale beside the picture. The big numbers at the left follow the time slider. Split moves the parts of a bar apart. Rail mount shows the bracket. The streaks explain the way of the air. Their speed is not to scale. For the water-cooled head they show the way of the water through the metal. The settings of the cooler are in Advanced, under Cooler in the Heat panel: simulated or pessimistic case, air per bar for the head with fans, water flow and the NIR lamp on the same unit for the water-cooled head, the rear heatsinks and the blower of the B01 bar.

The client view has the choice of LED count and head, and says things in plain words ("Light on the line", "A line every 0.32 mm"). Advanced adds drive, flour height, room, power and cooler, and for the B01 bar the sample count and the solver, and uses the terms of the engineers ("Line power", "Δy"). In the markup, `adv-only` and `expert` belong to Advanced, `simple-only` and `plain-only` to the client view. The presentation PIN is a UI convenience. It provides no data security.

## Rendering and simulation

The menu has two tabs. The choice is kept on the computer. If a choice brings the page down, the next start uses Standard.

**Rendering.** Four ready sets, and below them every setting with a preview that is path traced on the spot.

| Set | For | What it does |
|---|---|---|
| Standard | any computer | the picture described under "How it stays smooth" |
| High | graphics card | light in full range, mirroring bench, light between parts, glass that bends, surfaces with real grain |
| Ultra | fast graphics card | the same with 256 pictures at rest, 2K surfaces, 8x edges and steady edges in motion |
| Max | RTX class | path tracing: every bounce of the light is followed, up to 8,192 samples per point, 4K surfaces (0.9 GB), also while the camera moves |

- Light: six set-ups of the studio, with brightness, direction, warmth and hardness of the shadows. Surfaces: housings, metal, belt, flour and bench. Quality, effects and camera (exposure, tones, depth of field that focuses on the middle of the view, grain).
- Photo saves a path traced picture of the view, up to 8K wide.
- Colour scales of temperature and light always stay exact, whatever is chosen.
- So far browsers give no access to the ray tracing units of a graphics card. The tracing runs on its general units. Where it is too slow while the camera moves, the drawn picture takes over.

**Simulation.** Three solvers for the four UV line heads. They run on the graphics chip, tell beforehand how long they will take on this computer, show the result in the 3D view while they work, and say how it compares with the design. The NIR station is not covered: its LED is a placeholder.

| Solver | What is solved | Checked against |
|---|---|---|
| Heat | Warm-up or final state of carrier, cooler and glass drawer in cells of 2 to 0.5 mm (glass 0.5 to 0.13 mm), with real fins, gaps and contacts | The design calculation of all four heads, see below |
| Light | The ray trace of the design with 10 million to 10 billion rays | Head with heatsinks 26.87 % on the line, the others 26.7 %: the same within the error of 0.01 points |
| Air | Warm air rising from fins or hood, or the jets of the fans, as smoke, warmth or speed | Head with heatsinks: 48.6 W into the air, the formula of the design gives 48.4 W |

Final state in °C, 2 mm cells / design calculation:

| Head | LED | Cooler | UV filter |
|---|---|---|---|
| With heatsinks | 72.6 / 77.3 | fins 51.8 / 55.0 | 91.1 / 93.0 |
| With fans | 56.2 / 57.8 | tube 35.4 / 36.1 | 82.3 / 78.7 |
| Without fan | 56.9 / 60.9 | hood 47.6 / 50.6 | 62.6 / 67.0 |
| Water-cooled | 35.9 / 36.4 | water 26.7 / 26.7 | 47.2 / 45.6 |

- Heat: finite volumes, implicit steps in time, conjugate gradients with 32 bit numbers (`js/studio/heat3d.js`, grids in `heat_grid.js`, coolers in `bar/js/head_films.js`). The LEDs end up 0.5 to 5 °C cooler than in the design calculation, because 0.5 to 2.5 W per bar leave through rails and lens. The design leaves that out to be on the safe side, and the numbers of the Lighting Lab stay with it. How well the cooler gives its heat to air or water is taken from the design: the formula for the fins, the calculated resistance of the tube, heat to air and radiation of the hood, the film in the water channel. With water, the 0.75 l in the circuit warm up too.
- The first run on a computer is estimated from a short speed test. Every run corrects the estimate for the next one.
- Light: `js/studio/light3d.js`, one ray per point of a picture. A run replaces the light map on screen until the head is changed.
- Air: incompressible flow with buoyancy on a staggered grid (`js/studio/air3d.js`). Heat and smoke move through the faces of the cells, so none is made or lost. Fins are finer than the cells and count as an open share, laminar friction and heat from both walls. On the smooth hood of the head without fan the warm layer is thinner than any cell. There the heat is given by the design, and only the way of the air is solved. The water-cooled head hardly warms the air, so there is nothing to show. There is no turbulence model, and cameras and frame do not stand in the way.
- Nothing of this has been measured.

## How the numbers are made

**Light.** The standard view loads one of 55 saved ray traces, each with one million rays and a separate 8,192-ray sample for display. The heads with fans, without fan and with water have the same light parts and share their traces (`sameLight` in `bar/js/uvhead_optics.js`). The line heads use their own tracer (`bar/js/uvhead_optics.js`): chip and glow of the LED, quartz rod, 2 mm ZWB2 at 75 %, lens, true rail edges and the two end mirrors. It gives the same share as the design calculations. At the NIR station it leaves out the filter, bends the light like quartz and N-BK7 at 980 nm and starts from a plain 1 mm chip: 41 % reach the line. Light power is given for warm LEDs at the temperature the heat model finds, in both tabs.

**Heat, UV head with heatsinks.** The fields come from the 3D heat calculation of the design at 8 LEDs, 1.1 A and 25 °C. The viewer scales them to LED count, current and room temperature: everything above the mean fin temperature grows with the heat, the fins follow still-air convection plus radiation. Warm-up uses seven masses per bar. The big heatsinks need about an hour. A run of the heat solver takes its place in the Thermal tab until the setting changes; **On screen** in the menu switches between the two.

**Heat, UV head with fans.** Same method. The tube follows the thermal resistance that was calculated for seven air flows, from 7 m³/h (filter mat full) to 25 (no mat); new mats give 16. "Data sheet" uses the poorer value of the tube's maker and poor contacts. The truth should lie between the two. The flow simulations behind it are in the [simulation report](docs/uv-head-fan/UV_head_with_fans_simulation_report.pdf).

**Heat, UV head without fan.** The hood gives the heat to rising air (temperature difference to the power 1.25) and as radiation, each with the value of the 3D calculation of the design. "Pessimistic" counts poor joints, a layer of flour on the hood and weaker radiation. One mass per bar is set so that the warm-up is that of the full calculation. Details are in the [simulation report](docs/uv-head-no-fan/UV_head_without_fan_simulation_report.pdf).

**Heat, NIR head without fan.** The fields and the hood of the UV version, with the heat of the 980 nm LEDs. 43 % of their light stays in the head (ray trace). No filter takes up light, so the lens is as warm as its rails. This version was never simulated on its own.

**Heat, water-cooled UV head.** The water is warmer than the room by the heat of both bars, the pump (14 W) and, if switched on, the NIR lamp (80 W), divided by the 20 W/°C estimated for the small unit. What lies between water and LED follows the flow, calculated for seven flows. "Pessimistic" counts half the water, 8 W/°C and poor contacts. Details are in the [simulation report](docs/uv-head-water/UV_head_water_cooled_simulation_report.pdf).

**Heat, B01 bar.** Thermal starts with a 1 mm cross section. Cells of each material at the same transverse position and depth share a row-average temperature. This smooths out single LEDs and filter hot spots. For local temperatures, enter Advanced, choose a mesh and click **Solve in 3D**.

## How it stays smooth

- The side panel slides over the 3D view and the picture glides aside (`js/drawer_follow.js`). Nothing is rebuilt while something moves.
- Camera moves are damped springs that can change their goal on the way (`js/flight.js`). The mouse wheel sets a distance and the camera glides there.
- Changing the tab blends the old view into the new one, which is drawn before it is shown. The light heads load quietly behind the machine on computers with enough memory.
- Both 3D views share one stage (`js/stage.js`). While something moves it draws one picture per frame, as sharp as the graphics chip can manage smoothly. As soon as the view rests it adds up 44 slightly different pictures and 72 directions of the sky. That gives smooth edges, soft shadows and dark corners. From then on only what moves by itself is drawn on top: belt, light, screen.
- All parts use one lean shader for a photo studio with soft boxes (`js/look.js`). The light of the studio is worked out when the page starts, so no picture of a room has to be loaded. `js/finishes.js` turns the names of materials into finishes, `js/bench.js` draws the bench.
- Parts that always move together are merged into one mesh (`js/weld.js`). How much sky each point sees is measured once on the graphics chip (`js/corners.js`), so moving pictures keep their dark corners.
- Cuts use the clip planes of the graphics chip. Parts, heat colours, light and rays are cut by the same plane, and every part gets its own hatching.
- Light in the air is one volume, drawn in 40 slices that always face the camera (`bar/js/density.js`). While the view rests it is worked out at half the size and laid over the picture with a filter that respects the edges of parts. That is a quarter of the work and looks the same. The light map on the flour is drawn last, so its colours are those of the scale.
- The heat model of the B01 bar is kept while only room temperature or air change.
- The 3D models hold only shapes that are shown. `tools/strip_models.py` removes the others after an export and checks that nothing else changed.
- After a restart of the graphics driver the views build themselves up again.
- The two camera images on the PC screen are ring buffers on the graphics card, one row per line (`js/pc_screen.js`). Painted textures use no sRGB format: browsers need some 50 ms to copy a big canvas into one, and 3 ms into a plain one.
- Everything also works with the system setting for less movement.

**High Rendering** (`js/high.js`, surfaces in `js/studio/textures.js`) adds to the same stage: light in full range up to a last pass with bloom, tone curve and sharp enlargement, a bench that mirrors the machine (sharp where a part touches it, soft further away), light that bounces from flour, light line, LEDs and screen onto the parts, glass that bends what lies behind it, more than twice as many samples, finer flour and dust in the light (`bar/js/dust.js`). Bloom is off while colours stand for temperatures.

**Path tracing** (`js/studio/tracer.js`): the parts on screen are collected into one list of triangles, a worker builds a ray tree, and shaders follow the rays in short steps. What moves by itself, belt and screen, stays drawn. A noise filter that respects edges covers the first seconds and fades out. While the camera moves every point takes over what was known about its place before, also from the finished still picture, and when the camera stops the still picture grows out of the last moving ones.

## Flour fluorescence

Open **Flour fluorescence** under UV 365. The graph shows 8-bit camera counts. The exposure slider covers 0.05 to 500 ms on a logarithmic scale. Enter an exact time in the box. Advanced starts with the 25 ms of the reference and shows counts, the client view starts just below the exposure at which the camera would clip and shows shares of what the camera can take. This control only simulates fluorescence exposure. The Instrument tab keeps its own motion and timing settings.

**Calibration, 23 December 2026: 1 count at 450 nm (mean of 440 to 460 nm) takes 4.83 mW/cm² of 365 nm UV on the flour, at 25 ms and 0 dB.** The likely error is ±15 %, nearly all of it the unknown strength of the single lab LED. Advanced can override the number, for example after a measurement with a UV power meter. It counts the UV that reaches the flour, so the filter of the head is already included.

How it was measured: a Thorlabs M365L3 at 1.2 A lit flour levelled in a small bowl. The positions of LED, flour and camera line were solved from photographs, the UV on the flour was ray traced, and the result was checked against the glow of the flour in photographs with only the UV on. Divided by that UV, six zones that received 22 to 107 mW/cm² agree within 6 %. The first estimate assumed a distance of 20 mm and gave 5.0 mW/cm² per count.

The dashed curve is the measured spectrum behind the 1 mm lab filter: mean of the six zones that lay fully on the flour, corrected by their median above 700 nm, resampled from 400 to 680 nm in 2 nm steps and smoothed with a 1:2:1 kernel. It peaks at 11.67 counts near 456 nm. For each wavelength the prediction is that curve times the ratio of simulated to reference UV times the ratio of exposure to 25 ms. The line mean uses the mean irradiance in the 50 × 4 mm line. The brightest spot uses the maximum of the light map of the head.

The marker shows when the brightest spot reaches 255. Shaded bands indicate clipping and the mean is hidden there. Individual pixels may saturate earlier. The model assumes linear response, unchanged gain and the camera optics of the measurement (0.198 mm per row). The standard head gives about 16 times the UV of the calibration, so bleaching or heating of the flour could lower the signal. Measure the counts again with the final lens. These are sensor signal estimates that can include scattered excitation. No NIR signal is inferred.

## Limits

NIR head without fan:

- The 980 nm LED is not chosen yet. The estimate uses 0.70 A, 1.55 V, 42 % efficiency at 25 °C, 6 K/W to solder and a provisional 100 °C warning. Replace these with measured data before using absolute NIR values.
- Housing, boards and drawings exist for the UV version only.

UV head with heatsinks:

- At 1.1 A the driver gives its full 18 W per channel with 5 m of cable. Check with the real T-Light that each channel drives four LEDs in series at 16.4 V.
- Still flour or paper in the light line can pass 250 °C within about a minute at full current (calculated). The belt contact described in the guide has to switch the light off.
- Glass temperatures are estimates within about 15 °C. The contact between rail and carrier is the main unknown. Measure one filter: the 75 % come from the seller's curve.
- The glass is open 13.5 mm above the flour. The guide describes an optional film under the lenses.

UV head with fans:

- The fans are sealed against dust (IP68) but have no approval for explosive dust zones. Whether the place is one has to be decided before anything is switched on.
- Fine dust that floats close to the head is drawn in: about 30 % of the grains up to 10 µm. The filter mats have to stop it. They are not chosen yet, all numbers assume 50 Pa at 1 m/s.
- Nothing has been built or measured.

UV head without fan:

- It needs more than an hour to get warm, and the light drops by 9 to 11 % in that time. Its outside gets 50 to 65 °C hot.
- 2.0 W/cm² for ten minutes at most. The viewer limits the current to 0.65 A.
- The least certain number is the joint between carrier and hood. Nothing has been built or measured.

UV head, water-cooled:

- The maker of the small unit gives no cooling power. 20 W/°C is an estimate and has to be measured before the NIR lamp is connected.
- The unit is a PC part without an alarm. Thermostats in the head switch the LEDs off when the water stops.
- Glycol beside food has to be agreed with the quality person. Nothing has been built or measured.

B01 bar, for comparison:

- A 50 W driver budget applies to the pair. For a nominal cold demand over 50 W use the 80 W class. Use separate regulated channels or engineer a suitable series connection. The wattage rating alone does not establish compatibility.
- With NIR LEDs the design reserves a 3.5 mm square package with 1.23 mm height.
- Tracing uses a finite 1 mm Lambertian emitter, finite stops, Fresnel transmission and simplified absorption. The filter transmission and mirror reflectivity are assumptions.
- The half-bar heat model uses symmetry, simplified packages and contacts. It omits conduction into the frame, hot-air recirculation, room flow and heat exchange with the flour. The Effilux geometry is a photo-based comparison.
- The duct solver computes the developed velocity field on a 2D section and balances channel and hose losses against an approximate fan curve. External powder motion and leakage are not solved. Review [combustible dust risks](https://www.osha.gov/combustible-dust) and UV protection with qualified personnel.
- Rail mount and seals of the B01 bar: see the [installation drawing](docs/B01.pdf#page=8). The [rod drawing](docs/B01.pdf#page=9) calls for a plain Ø8 × 61 mm UV-grade fused silica rod.

## Check and rebuild

Use Node 22 or newer. The tests cover all heads: light, energy balance, drive, heat and warm-up against the numbers of the design. `studio.mjs` solves the heat grids of all four heads once more on the processor, in double precision. It needs about half a minute.

    node bar/test.mjs
    node bar/check_presets.mjs
    node tests/rod.mjs
    node tests/rod-controls.mjs
    node tests/machine.mjs
    node tests/studio.mjs

After a change of geometry or model, run `node bar/precompute.mjs` (all stations) `node bar/precompute.mjs head` (line heads only) or `node bar/precompute.mjs rodbox` (one of them, at every station that can carry it). How the 3D models and heat data of the line heads are made is in [docs/uv-head](docs/uv-head/README.md), [docs/uv-head-fan](docs/uv-head-fan/README.md), [docs/uv-head-no-fan](docs/uv-head-no-fan/README.md) and [docs/uv-head-water](docs/uv-head-water/README.md). Studies of the B01 bar:

    node bar/optimize.mjs
    node bar/validate.mjs opt
    node bar/validate.mjs 1 passive large duct eff
    node bar/validate.mjs 0.5 passive duct
    node bar/validate.mjs drive duct
    $env:BAND="nir"
    node bar/validate.mjs opt

Units in results.json are metres cubed per second for q in airflow, watts for q in thermal, pascals for pressure, °C for temperatures, and millimetres for geometry. U and eta are fractions. Camera keep-out is a geometric envelope, not a ray-traced camera lens model.
