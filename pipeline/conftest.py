# Makes `import fxpipe` work when pytest runs from the repository root (python -m pytest pipeline).
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent))
