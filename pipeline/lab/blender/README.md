# Blender lab scripts (reference)

`fx_bake_stylized.py` (stylized 3D bake) and `fx_flipbook.py` (packer) as the forge lab used them, unchanged. The app
runs their port, `python -m fxpipe bake3d` (`pipeline/fxpipe/bake3d.py` and `_bake3d_worker.py`); the parity test
(`pipeline/tests/test_bake3d.py`) compares it with sheets these scripts made (`tests/fixtures/bake3d/`, made with
`fx_bake_stylized.py --kind <kind> --seed 1 --res 512` and `fx_flipbook.py <dir> <out> --direct --cell 128`).

They need the pip module `bpy` (`pip install -r pipeline/requirements-3d.txt`). The Mantaflow smoke simulation of the
lab is not ported: it lost two test rounds to the stylized bake and needs a GPU.
