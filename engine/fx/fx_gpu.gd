extends RefCounted
## GPU particles switch (spec 92d). Dense layers can run on the GPU: the sparks layer with `gpu` on (or auto from
## GPU_AUTO_MIN pieces), and the spark field and embers layers always. Where GPU particles are not wanted (a browser
## whose WebGL draws them wrong, a comparison run) they fall back to the CPU: sparks keep their CPU path, spark fields
## and embers simulate a capped number of their sparks on the CPU (fx_spark_field.gd, CPU_CAP).
## FX_GPU_PARTICLES=0 turns GPU particles off for a run; the web player's fxPlayer.setGpuParticles(false) does the
## same for the effects loaded after it.

## The sparks layer's `gpu: auto` uses the GPU from this many pieces (below it the CPU path costs next to nothing).
const GPU_AUTO_MIN := 48
## -1: decided by the environment; 0: off; 1: on.
static var forced := -1


static func supported() -> bool:
	if forced >= 0:
		return forced == 1
	return OS.get_environment("FX_GPU_PARTICLES") != "0"
