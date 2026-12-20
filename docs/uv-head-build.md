# KinoCam · UV head (Nichia NVSU233B, cartridge + clamp frame)

The app's Lighting Lab, Thermal and Design tabs and the Explode menu all show this head.
Every size can be changed in the **Design** tab; the optics and heat are recalculated in
about a second (loading bar with time left).

## Holder: sealed cartridge + clamp frame (no holes in the heatsink)

GPT's first version screwed the board to the heatsink with six M2.5 threads tapped in the
sink. Changing the heatsink then meant unscrewing the LED board. The new holder separates
the two:

| Part | What it is |
| --- | --- |
| **LED cartridge** | 72 × 24 × 1.6 mm MCPCB with the 8 NVSU233B, the ZWB2 window and the optic (rod, lens or mirrors) in one sealed carrier (80 × 26 × 8.2 mm). Snap-on end caps with a gasket, keyed connector at one end. |
| **End plates** (2 per bar) | 6 mm Al 6082, an O-frame around the heatsink. A lip holds the cartridge on the flour side; two Ø2.4 dowel pins locate it. The frame stops 3.5 mm above the mean flour. |
| **Heatsink** | Plain cut extrusion (default 200 × 50, 21 fins). **No holes, no machining.** It slides through both O-frames. |
| **Thermal pad** | Graphite sheet 0.2 mm (≈ 10 W/m·K in plane), reusable, between board and sink. |
| **Clamp** | One captive M5 thumbscrew per end plate with a Belleville disc-spring stack, pushing a pressure shoe on the fin tips. The springs keep the contact pressure constant as the parts warm. |

**Change the heatsink:** back off the two thumbscrews, slide the sink out sideways, slide the
new one in, tighten the thumbscrews until the springs are flat. The LED board is not touched.

**Change LEDs or optic:** heatsink out, the cartridge drops off the dowel pins (away from the
flour), fit another cartridge, heatsink back in.

The Explode menu (header, next to Report) plays this sequence step by step.

## Optics kept

Ø8 fused-silica rod (new, default), ellipse sheet (rig), 8 flat strips, LJ4918 cylinder lens,
Ø4 quartz rod and bare LEDs. All six are traced with the same LED, carrier aperture and ZWB2
window as GPT's Ø8 rod study (`js/uv_optics.js` reproduces `js/rod_trace.js` exactly for the
rod, checked by `node tests/uv-head.mjs`). Tilt, aim and gap were searched for each optic with
the camera cone clear, metal ≥ 3.5 mm and glass ≥ 7.5 mm above the mean flour plane.

## Model scope (from GPT's study, unchanged)

* Rays go through the finite stop, the two glass surfaces and the optic with vector refraction,
  unpolarized Fresnel losses and bulk attenuation, sampled on both bars by symmetry and
  normalized to all emitted UV. The 50 × 4 and 40 × 4 mm lines are evaluated. Mirrors use a
  single reflectance (0.88 at 365 nm by default). No scattered light, wavelength tail or flour
  fluorescence model is included. Verify the 0.83 per mm ZWB2 internal transmission.
* Heat uses GPT's `js/rod_heat.js` network (board, carrier rails, glass, rod, sink base and
  fins), implicit time integration and a steady fixed point. Per package: electrical input
  I × (3.35 + 0.5 I − 0.002 ΔT), optical output 1.45 I^0.96 × (1 − 0.0025 ΔT). Junction =
  solder + 5.7 K/W × input by default.
* The sink-to-air resistance R comes from GPT's profiles. When fin dimensions are edited in the
  Design tab, R is scaled by the wetted fin area ("Auto R", can be switched off and typed in).
  Replace it with measured data.
* The model cannot establish a safe drive current. Use a current regulator per string, a
  thermal cutout, UV containment and dust controls; validate on a guarded bench first.

Drawings: [PCB 72 × 24 DXF](PCB_72x24.dxf) · [heatsink 200 × 50 face DXF (no holes)](SK47_cut_200x50.dxf)
