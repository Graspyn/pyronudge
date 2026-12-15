extends RefCounted
## Keeps the materials whose shader Godot generates (StandardMaterial3D, ParticleProcessMaterial) alive for a while.
## Godot shares one generated shader between the materials with the same features and frees it with the last of them.
## The player frees a loop's layers before it builds the next loop's, so without this every loop generated and
## compiled those shaders again: in the web player a stall of about a second at the start of every loop of an effect
## with debris, a hit flash or a spark field (the realistic exemplars). The last KEEP materials made stay referenced
## here, so the next loop's materials find their shaders compiled. Only in the web player: captures and native runs make
## and free their materials as before, so their pictures stay exactly as they were.

const KEEP := 64
static var _kept: Array = []


static func keep(m: Material) -> Material:
	if not OS.has_feature("web"):
		return m
	_kept.append(m)
	if _kept.size() > KEEP:
		_kept.pop_front()
	return m
