# B01 review files

Open B01.pdf first. In the complete package, CAD/B01_both_heads.step contains both heads at their nominal locations. B01_twin.step is the UV assembly and NIR_twin.step is the open-seat version. The single-bar studies use six packages. CAD/PCB_*_reference.dxf provides placement centres and a rectangular outline for each board count. Confirm radii and countersinking against STEP. The meshes preserve millimetre coordinates. In software assuming glTF metres use scale 0.001. The supplied viewer handles this internally.

The glass, window pads and board population distinguish the two service kits. The common shell has a rear gasket and a moulded lead insert. NIR is open at the front. The fixed keeper stays on both. Use the separate CAD parts as RFQ references. Thread geometry, compliant end liners, connector crimping and strain relief, PCB traces, mount strength and secondary retention, hose routing, plenum attachment and sealing, and production tolerances require engineering release. The mechanical check tests nominal pairwise intersections across the 60 UV configurations. NIR omits parts from that set. Both pairs and the combined assembly were reimported into OpenCascade. This does not certify fit, hygiene, manufacturability, electrical safety or UV containment.

## Installation

The fixed gantry rail in the instrument mesh measures 18 × 16 mm at X = −100 and Z = 20 mm. Confirm this on the actual machine. CAD/B01_rail_mount.step contains a fork, jaw and six nominal screws per station. The twin assemblies and combined STEP include the adapter. The rail itself is existing frame hardware and appears in the viewer only. The fork contacts the spreader end at X = −40 mm, with M2 axes at local U = ±9.50 and Z = 4.93 mm. The power tails pass below the fork. The Ø5 eye on the web reserves space for independent restraint. Review access, cable strain relief and hose sweep with the chosen cooler. The photo-based Effilux profile has no checked STEP.

The gasket and overmould geometry represents installed volumes. Specify free thickness, tolerances, material compatibility with UV and heat, sealing of fasteners, preload, and leak tests on first articles. The UV glass is captive. The exposed insert and ZWB2 still need a validated breakage and dust-control plan before use above product. The mount requires proof testing and fit checks on the actual rail. The thermal solver omits the bracket and does not resolve seals or screws as separate solids.

## Rebuilding

For a fresh build create an empty parent folder. From that folder run source/build.py with Python 3.12 and cadquery-ocp-novtk 8.0.1.1, numpy, trimesh and ezdxf. It writes outputs/KinoCam-B01 and work/KinoRevB/bar/assets relative to the working directory. It also creates scratch meshes in work/meshes. Review regenerated assets before copying them into the web viewer.

Run Blender 5.3.1 in background mode with source/studio.py from the same directory. To regenerate the PDF copy source/guide.py into outputs/KinoCam-B01/source and run it using reportlab on Windows with Segoe UI and Consolas fonts. The script expects all three PNG renders one directory above it.

The simulation scripts in the review repository run in Node. The separate design archive includes a Simulation directory with a copy of the numerical engine. From that directory run node bar/test.mjs or node bar/validate.mjs opt. Set BAND=nir for the NIR validation cases. Source geometry and external thermal boundaries are approximations, as documented in the guide.
