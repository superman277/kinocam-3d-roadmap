# KinoCam B01 | UV and NIR illumination review

[Design drawings, sourcing and simulation results](docs/B01.pdf) · [Both heads in STEP](docs/B01.step) · [Numerical results](docs/B01-source/results.json)

The B01 review version keeps two instrument stations 160 mm apart. Both use a common serviceable light bar with a removable front insert, a replaceable aluminium-core board and an independent rear heatsink. Each head has two bars and one driver. Driver and cable geometry is illustrative. The existing NIR and UV electronics still need qualification.

## Run the review viewer

Serve this directory over HTTP on loopback. A static server is sufficient.

    py -m http.server 8100 --bind 127.0.0.1

Open http://127.0.0.1:8100/ in a WebGL2 browser. The original viewer can probe /api/health for the optional local renderer. A 404 there is expected on a static server. Use the live 3D view for this revision. Legacy exports and the old Cycles service describe the original reference instrument. The report menu labels the older 12-LED reports separately. No B01 render server is required.

Lighting Lab and Thermal share the same model. Choose UV 365 or NIR 980 to work on that station. Each retains its own settings while the page is open. The Instrument tab follows both. The client view has board count, insert and cooler choices. Advanced adds drive, aim height, surface offset, sample count and mesh controls. The presentation PIN is a UI convenience. It provides no data security.

Use Explode bar to inspect the filter keeper and the independent fasteners. The UV station retains its ZWB2 in all four optical options. On NIR the filter and both pads are omitted. Bare means no front optic. The 35° axes converge on the nominal belt line. Raising the paired bars also moves them apart. Changing flour height alone leaves the hardware fixed. These optical adjustments do not change the separate camera height.

## Inspect the assembly

In Thermal, choose Split. Drag Layer spacing from 0 to 18 mm to separate the active bar along the board normal. Hover over a part for its name. Heat on/off switches between the current field and the CAD finishes. The rendered field samples nearby cells of the same material in assembled coordinates. LED packages use the junction estimate. Unsolved hardware retains its finish. The right window always shows the assembled thermal solution. Close-Up, Full Head or Dims return to the normal view.

Rail mount shows the two bars at the nominal 34 mm aim. The adapter clamps to the fixed 18 × 16 mm gantry rail and attaches to the cable ends of the spreaders. Other aim settings require a different yoke. The common rear seal and moulded cable entry complement the UV window pads. The NIR front stays open. Prototype checks for retention, dust ingress and glass containment are outstanding. See the [installation drawing](docs/B01.pdf#page=8).

The [rod drawing](docs/B01.pdf#page=9) calls for a plain Ø8 × 61 mm UV-grade fused silica rod with a polished circumference. [Knight Optical](https://www.knightoptical.com/custom/custom-lenses/rod-and-cone-lenses/) offers custom UV rods. [Optitechno](https://optitechno.com/products/rod-lenses/) lists diameters from 2 to 100 mm and lengths from 3 to 500 mm. Request drawings, tolerances and transmission for this size before ordering.

## Lighting and heat controls

The standard view loads one of 40 saved ray traces at fixed mounting positions. Each has one million simulated rays, a separate 8,192-ray display sample, and the irradiance and filter absorption maps. The Rays drawer starts with the original track-density display. Smoothing affects the display only. Dims draws measurements on the model and exports the table. These values follow the selected parts.

Thermal starts with a 1 mm cross section. Cells of each material at the same transverse position and depth share a row-average temperature. The solver sums the conductances, thermal masses and optical loads along the row. It iterates the steady temperature and uses the resulting cooling coefficients and heat input during warm-up. This approximation smooths out individual LED and filter hot spots. For local temperatures, enter Advanced, choose a mesh and click **Solve in 3D**. Changing a dimension or cooler resets the view to the quick section. Leaving Advanced restores fixed geometry, drive and cooling settings. Selected inserts, boards and heatsinks persist.

## Flour fluorescence

Open **Flour fluorescence** under UV 365. The graph shows 8-bit camera counts. The exposure slider covers 0.05 to 500 ms on a logarithmic scale. Enter an exact time in the box or reset to the 25.723 ms reference. This control only simulates fluorescence exposure. The Instrument tab keeps its own motion and timing settings.

The filtered reference used a single Nichia at 1.2 A and zero gain. The nine zone averages were corrected by their median above 700 nm, resampled from 400 to 680 nm in 2 nm steps and smoothed with a 1:2:1 kernel. The published spectrum contains only the mean and upper envelope of those averages at each wavelength. The mean peaked at 13.49 counts near 450 nm. The brightest zone reached 19.96 counts near 454 nm.

The dashed curve shows the measured mean at the original exposure. For each wavelength the prediction is the measured count times the ratio of simulated to reference UV irradiance times the ratio of exposure to 25.723 ms. The model assumes linear response, unchanged gain and collection optics, and the same spatial variation as the reference. The simulation uses mean irradiance in the 50 × 4 mm line with the B01's 2 mm ZWB2 already included.

The reference uses the model's cold optical output times the 1 mm lab filter transmission and the incidence cosine, divided by π times distance squared. The ruler photographs suggest a 20 mm slant distance and roughly 50° from the surface normal with the emitter aimed at the sample. Advanced can override the distance. The indicated exposure at clipping is sensitive to that estimate.

The marker shows when the brightest zone average reaches 255. Shaded bands indicate clipping and the mean is hidden there because the clipped average cannot be recovered from the processed spectrum. Individual pixels may saturate earlier. These are sensor signal estimates that can include scattered excitation. No NIR signal is inferred.

## Engineering limits

- A 50 W driver budget applies to the pair. For a nominal cold demand over 50 W the UI suggests the 80 W class. Use separate regulated channels or engineer a suitable series connection. Check compliance voltage, current, fault protection and headroom. The wattage rating alone does not establish compatibility.
- UV uses the manufacturer's 1 A reference point for the 365 nm package with estimated drive and temperature fits. The default 0.80 A is a study point. Verify the ZWB2 surface and junction temperatures before committing to this drive level.
- The 980 nm package is unconfirmed. The design reserves a 3.5 mm square package with 1.23 mm height. The estimate uses 0.70 A, 1.55 V, 42% efficiency at 25 °C, 6 K/W to solder and a provisional 100 °C warning. These are assumptions. Replace them with measured photometry, drive and thermal data before using absolute NIR values. No UV filter loss or filter heat is applied to NIR.
- Tracing uses a finite 1 mm Lambertian emitter, finite stops, Fresnel transmission and simplified absorption. The four inserts have fixed dimensions. The UV-filter internal transmission and mirror reflectivity are assumptions. A warm comparison uses the active insert's estimated junction temperature for all candidates. Solve each separately for its own temperature. 32 mm axial distance in the sweep is an intentional clearance stress case outside the UI.
- The half-bar finite-volume model uses symmetry, simplified packages and contacts. It includes local absorbed flux, LED droop and a transient solve. The Effilux geometry is a photo-based comparison. The model omits conductive coupling to the frame, hot-air recirculation, room flow and heat exchange with the flour. Moving the head changes the beam and clearance. It has no direct cooling effect under fixed ambient conditions.
- The duct solver computes the fully developed velocity field on a 2D no-slip section, then balances channel and hose losses against an approximate fan curve. Speed scales free flow linearly and shutoff pressure quadratically. The smooth-hose transition interpolates over Re 2300–4000. An effective heat-transfer coefficient accounts for finite air capacity. Neither external powder motion nor leakage is solved. Commission a sealed duct on a clean test bench with a downstream blower, remote inlet and remote exhaust. Check for leakage, stalled flow and temperature faults before considering a flour trial. Review [combustible dust risks](https://www.osha.gov/combustible-dust) and UV protection with qualified personnel.

## Reproduce the study

Use Node 24 or another current Node version with ES module support. The test checks the two stacks, all counts and inserts, energy closure and 12 airflow cases. The full sweeps and mesh runs take longer.

    node bar/test.mjs
    node bar/precompute.mjs
    node bar/check_presets.mjs
    node bar/optimize.mjs
    node bar/validate.mjs opt
    node bar/validate.mjs 1 passive large duct eff
    node bar/validate.mjs 0.5 passive duct
    node bar/validate.mjs drive duct
    $env:BAND="nir"
    node bar/validate.mjs opt
    node bar/validate.mjs 0.5 passive duct

The 0.5 mm mesh is the comparison reference. The 1 mm mesh is intended for quick changes. Thermal values are steady estimates, with warm-up available in the viewer. Units in results.json are metres cubed per second for q in airflow, watts for q in thermal, pascals for pressure, °C for temperatures, and millimetres for geometry. U and eta are fractions. Camera keep-out is a geometric envelope, not a ray-traced camera lens model.

The CAD generator and studio script are included in docs/B01-source. Follow the build layout in its README. Never regenerate this review from the old static-site generator without reapplying the B01 changes.
