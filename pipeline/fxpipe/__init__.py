"""fxpipe: generated pictures -> engine textures and flipbooks (the forge lab's tools as one package).

Library code never reads keys or generates pictures: pictures come in as files or PIL images. Command line:
python -m fxpipe texture|flipbook|unwrap|calibrate|prompt|kinds|compare ...
"""
from .common import FxPipeError
from .flipbook import FlipbookOptions, make_flipbook
from .texture import KINDS as TEXTURE_KINDS, to_texture

__all__ = ["FxPipeError", "FlipbookOptions", "make_flipbook", "TEXTURE_KINDS", "to_texture"]
