# B01 review files

Open B01.pdf first. In the complete package, CAD/B01_both_heads.step contains both heads at their nominal locations. B01_twin.step is the UV assembly and NIR_twin.step is the open-seat version. The single-bar studies use six packages. CAD/PCB_*_reference.dxf provides placement centres and a rectangular outline for each board count. Confirm radii and countersinking against STEP. The meshes preserve millimetre coordinates. In software assuming glTF metres use scale 0.001. The supplied viewer handles this internally.

Only the glass, seals and board population distinguish the two service kits. The fixed keeper stays on both. Use the separate CAD parts as RFQ references. Thread geometry, compliant end liners, connector crimping and strain relief, PCB traces, structural support, hose routing, plenum attachment and sealing, and production tolerances require engineering release. The mechanical check tests nominal pairwise intersections across the 60 UV configurations. NIR omits parts from that set. Both pairs and the combined assembly were reimported into OpenCascade. This does not certify fit, hygiene, manufacturability, electrical safety or UV containment.

## Rebuilding

For a fresh build create an empty parent folder. From that folder run source/build.py with Python 3.12 and cadquery-ocp-novtk 8.0.1.1, numpy, trimesh and ezdxf. It writes outputs/KinoCam-B01 and work/KinoRevB/bar/assets relative to the working directory. It also creates scratch meshes in work/meshes. Review regenerated assets before copying them into the web viewer.

Run Blender 5.3.1 in background mode with source/studio.py from the same directory. To regenerate the PDF copy source/guide.py into outputs/KinoCam-B01/source and run it using reportlab on Windows with Segoe UI and Consolas fonts. The script expects both PNG renders one directory above it.

The simulation scripts in the review repository run in Node. The separate design archive includes a Simulation directory with a copy of the numerical engine. From that directory run node bar/test.mjs or node bar/validate.mjs opt. Set BAND=nir for the NIR validation cases. Source geometry and external thermal boundaries are approximations, as documented in the guide.
