Small test files for the API tests and the Playwright checks, made with ffmpeg (`testsrc2`) and sharp. Free to use.

## characters/

Test characters for the character upload (spec 30). Used by the tests only; never shipped in the player.

| File | Bone names | Source and licence |
| --- | --- | --- |
| `test_profile.glb` | humanoid profile (`Hips`, `LeftHand`, ...) | made here by `engine/tools/make_test_character.gd`; free to use |
| `test_slow.glb` | humanoid profile, animations `idle` and `attack_overhead` (a slower overhead swing that stops at 0.62 s, no events in the file) | made here by `engine/tools/make_test_character.gd -- <out> profile slow`; free to use |
| `test_engine.glb` | lower-case engine style (`pelvis`, `spine_02`, `hand_r`, ...) | made here by the same tool; free to use |
| `Fox.glb` | prefixed and numbered (`b_Hip_01`, `b_LeftHand_011`) | Khronos glTF Sample Assets, "Fox": model CC0 1.0 (PixelMannen), rigging and animation CC BY 4.0 (tomkranis, Khronos). Downloaded 2026-11-15. |
| `RiggedFigure.glb` | numbered joints (`torso_joint_1`, `arm_joint_L_3`): needs the mapping screen | Khronos glTF Sample Assets, "Rigged Figure": © 2017 Cesium, CC BY 4.0. Downloaded 2026-11-15. |
